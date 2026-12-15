import logging
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, Depends, FastAPI
from pydantic import BaseModel, ConfigDict
from pydantic_settings import BaseSettings
from sqlalchemy.ext.asyncio import create_async_engine
from tm_common.clock import LIMA
from tm_common.web import ApiError, create_app, internal_auth, problems, trace_id_var

from agent_service.adapters.claude import ClaudeClient
from agent_service.adapters.simulated import SimulatedLLM
from agent_service.adapters.travel_data import TravelDataClient
from agent_service.agents.definitions import AGENTS
from agent_service.agents.schemas import TripInput
from agent_service.agents.tools import build_tools
from agent_service.graph.workflow import PlanWorkflow
from agent_service.harness.core import ExecutionContext, HarnessError, Limits, LLMClient, Registry
from agent_service.harness.runner import AgentRunner, LLMGateway, ToolExecutor
from agent_service.store import ExecutionStore

log = logging.getLogger("agent-service")


class Settings(BaseSettings):
    internal_api_token: str
    database_url: str
    travel_data_url: str
    llm_provider: Literal["simulado", "anthropic"] = "simulado"
    llm_model: str = "claude-opus-5-5"
    llm_effort: Literal["low", "medium", "high"] = "medium"
    llm_api_key: str = ""
    llm_daily_token_limit: int = 1_000_000
    execution_token_limit: int = 80_000


class ExecutionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    execution_id: UUID
    trip: TripInput


class ExecutionResult(BaseModel):
    execution_id: UUID
    result: dict


class StepOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    agent: str
    kind: str
    name: str
    status: str
    error_code: str | None
    input_tokens: int
    output_tokens: int
    duration_ms: int
    started_at: datetime


class ExecutionOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    trace_id: str
    status: str
    provider: str
    model: str
    input_tokens: int
    output_tokens: int
    error_code: str | None
    started_at: datetime
    finished_at: datetime | None
    steps: list[StepOut]


def make_llm(settings: Settings) -> LLMClient:
    if settings.llm_provider == "anthropic":
        return ClaudeClient(settings.llm_api_key, settings.llm_model, settings.llm_effort)
    return SimulatedLLM()


def make_workflow(llm: LLMClient, travel_data) -> PlanWorkflow:
    tools = ToolExecutor(Registry(build_tools(travel_data)))
    return PlanWorkflow(AgentRunner(Registry(AGENTS), tools, LLMGateway(llm)), travel_data)


def to_api_error(code: str) -> ApiError:
    status = 504 if code in ("EXECUTION_TIMEOUT", "LLM_TIMEOUT") else 502
    return ApiError(status, code, "No fue posible generar el plan.")


def build_app(
    settings: Settings | None = None,
    llm: LLMClient | None = None,
    transport: httpx.AsyncBaseTransport | None = None,
) -> FastAPI:
    settings = settings or Settings()
    llm = llm or make_llm(settings)
    limits = Limits(tokens=settings.execution_token_limit)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = create_async_engine(settings.database_url, pool_pre_ping=True)
        async with httpx.AsyncClient(transport=transport) as client:
            travel_data = TravelDataClient(client, settings.travel_data_url, settings.internal_api_token)
            app.state.store = ExecutionStore(engine)
            app.state.workflow = make_workflow(llm, travel_data)
            if llm.simulated:
                log.warning("LLM SIMULADO activo: los planes se marcarán como simulados")
            yield
        await engine.dispose()

    app = create_app("agent-service", "TravelMind · Agent Service", lifespan=lifespan)
    api = APIRouter(
        prefix="/internal/v1",
        dependencies=[Depends(internal_auth(settings.internal_api_token))],
        responses=problems(401, 422),
    )

    @app.get("/health/ready", include_in_schema=False)
    async def ready():
        try:
            await app.state.store.ping()
        except Exception as exc:
            raise ApiError(503, "DATABASE_UNAVAILABLE", "Base de datos no disponible.") from exc
        return {"status": "ok"}

    @api.post("/executions", responses=problems(409, 429, 502, 504))
    async def execute(body: ExecutionRequest) -> ExecutionResult:
        store: ExecutionStore = app.state.store
        midnight = datetime.now(LIMA).replace(hour=0, minute=0, second=0, microsecond=0)
        if await store.tokens_today(midnight) >= settings.llm_daily_token_limit:
            raise ApiError(429, "LLM_DAILY_LIMIT", "Se alcanzó el límite diario de generación.")
        previous = await store.begin(body.execution_id, trace_id_var.get(), llm.provider, llm.model)
        if previous:
            if previous.status == "COMPLETADO":
                return ExecutionResult(execution_id=previous.id, result=previous.result)
            if previous.status == "FALLIDO":
                raise to_api_error(previous.error_code)
            raise ApiError(409, "EXECUTION_IN_PROGRESS", "La ejecución sigue en curso.")

        ctx = ExecutionContext(str(body.execution_id), body.trip, limits)
        result, error = None, "INTERNAL_ERROR"
        try:
            result = await app.state.workflow.run(ctx)
            error = None
        except HarnessError as exc:
            error = exc.code
        finally:
            await store.finish(ctx, result, error)
            fields = {"execution_id": ctx.execution_id, "error": error, "llm_calls": ctx.tracker.calls}
            log.info("ejecucion terminada", extra={"fields": fields})
        if error:
            raise to_api_error(error)
        return ExecutionResult(execution_id=body.execution_id, result=result)

    @api.get("/executions/{execution_id}", responses=problems(404))
    async def get_execution(execution_id: UUID) -> ExecutionOut:
        found = await app.state.store.get(execution_id)
        if not found:
            raise ApiError(404, "EXECUTION_NOT_FOUND", "La ejecución no existe.")
        row, steps = found
        fields = {k: getattr(row, k) for k in ExecutionOut.model_fields if k != "steps"}
        return ExecutionOut(**fields, steps=[StepOut.model_validate(s) for s in steps])

    app.include_router(api)
    return app
