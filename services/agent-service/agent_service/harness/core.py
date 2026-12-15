"""Tipos del Harness: errores, límites, contexto de ejecución, trazas y puerto LLM."""

import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, Protocol

from pydantic import BaseModel


class HarnessError(Exception):
    """Falla controlada. `code` es estable y apto para mostrarse; el detalle queda en los registros."""

    def __init__(self, code: str, detail: str = "", retryable: bool = False):
        super().__init__(f"{code}: {detail}" if detail else code)
        self.code, self.detail, self.retryable = code, detail, retryable


class LLMError(HarnessError):
    pass


class ToolError(HarnessError):
    pass


class LimitExceeded(HarnessError):
    pass


@dataclass(frozen=True)
class Limits:
    total_seconds: float = 180
    llm_seconds: float = 90
    tool_seconds: float = 10
    llm_calls: int = 10
    tool_calls_per_agent: int = 3
    tokens: int = 80_000
    max_output_tokens: int = 16_000
    llm_retries: int = 1
    tool_retries: int = 2
    retry_wait: float = 0.5


@dataclass
class Step:
    agent: str
    kind: str  # LLM | TOOL | VALIDATION
    name: str
    status: str
    started_at: datetime
    duration_ms: int
    error_code: str | None = None
    input_tokens: int = 0
    output_tokens: int = 0


class Tracer:
    """Acumula pasos. Nunca recibe textos enviados al modelo ni secretos."""

    def __init__(self) -> None:
        self.steps: list[Step] = []

    def span(self, agent: str, kind: str, name: str) -> "Span":
        return Span(self, agent, kind, name)


class Span:
    def __init__(self, tracer: Tracer, agent: str, kind: str, name: str):
        self.tracer, self.agent, self.kind, self.name = tracer, agent, kind, name
        self.tokens = (0, 0)

    def __enter__(self) -> "Span":
        self.started_at, self._t0 = datetime.now(UTC), time.perf_counter()
        return self

    def __exit__(self, exc_type, exc, tb) -> None:
        code = None
        if exc is not None:
            code = exc.code if isinstance(exc, HarnessError) else exc_type.__name__
        self.tracer.steps.append(
            Step(
                self.agent,
                self.kind,
                self.name,
                "ERROR" if exc else "OK",
                self.started_at,
                round((time.perf_counter() - self._t0) * 1000),
                code,
                *self.tokens,
            )
        )


class BudgetTracker:
    """Consumo del LLM por ejecución."""

    def __init__(self, limits: Limits):
        self.limits = limits
        self.calls = self.input_tokens = self.output_tokens = 0

    def reserve_call(self) -> None:
        if self.calls >= self.limits.llm_calls:
            raise LimitExceeded("LLM_CALL_LIMIT")
        if self.input_tokens + self.output_tokens >= self.limits.tokens:
            raise LimitExceeded("LLM_TOKEN_LIMIT")
        self.calls += 1

    def add(self, input_tokens: int, output_tokens: int) -> None:
        self.input_tokens += input_tokens
        self.output_tokens += output_tokens


@dataclass
class ExecutionContext:
    """Contexto compartido. `trip` es inmutable; las herramientas toman de aquí destino, fechas y viajeros."""

    execution_id: str
    trip: Any
    limits: Limits
    tracer: Tracer = field(default_factory=Tracer)
    artifacts: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        self.tracker = BudgetTracker(self.limits)
        self.deadline = time.monotonic() + self.limits.total_seconds

    def remaining(self) -> float:
        left = self.deadline - time.monotonic()
        if left <= 0:
            raise LimitExceeded("EXECUTION_TIMEOUT")
        return left


# --- Puerto LLM ---------------------------------------------------------------------------------


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    args: dict


@dataclass(frozen=True)
class ToolResult:
    call_id: str
    name: str
    content: str
    is_error: bool = False


@dataclass
class Message:
    role: str  # user | assistant | tool
    text: str = ""
    raw: Any = None  # respuesta original del proveedor, para reenviarla sin cambios
    results: list[ToolResult] = field(default_factory=list)


@dataclass
class LLMRequest:
    agent: str
    step: str
    system: str
    messages: list[Message]
    tools: list["Tool"]
    output: type[BaseModel]
    max_tokens: int
    timeout: float


@dataclass
class LLMResponse:
    text: str = ""
    tool_calls: list[ToolCall] = field(default_factory=list)
    input_tokens: int = 0
    output_tokens: int = 0
    raw: Any = None


class LLMClient(Protocol):
    provider: str
    model: str
    simulated: bool

    async def complete(self, request: LLMRequest) -> LLMResponse: ...


# --- Registros ----------------------------------------------------------------------------------


@dataclass(frozen=True)
class Tool:
    name: str
    description: str
    args: type[BaseModel]
    handler: Callable[[ExecutionContext, Any], Awaitable[dict]]


@dataclass(frozen=True)
class AgentStep:
    instructions: str
    output: type[BaseModel]
    tools: tuple[str, ...] = ()


@dataclass(frozen=True)
class AgentSpec:
    name: str
    version: str
    role: str
    steps: dict[str, AgentStep]


class Registry[T: (Tool, AgentSpec)]:
    """Solo lo registrado puede ejecutarse."""

    def __init__(self, items: list[T]):
        self._items = {i.name: i for i in items}
        if len(self._items) != len(items):
            raise ValueError("Nombres duplicados en el registro")

    def get(self, name: str) -> T:
        try:
            return self._items[name]
        except KeyError:
            raise HarnessError("NOT_REGISTERED", name) from None

    def names(self) -> list[str]:
        return sorted(self._items)
