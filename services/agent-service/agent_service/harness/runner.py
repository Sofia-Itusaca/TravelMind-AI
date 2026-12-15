"""Ejecución controlada de agentes: puerta al LLM, herramientas y ciclo modelo → herramienta → modelo."""

import asyncio
import json
import logging

from pydantic import BaseModel, ValidationError

from agent_service.harness.core import (
    AgentSpec,
    ExecutionContext,
    HarnessError,
    LimitExceeded,
    LLMClient,
    LLMError,
    LLMRequest,
    LLMResponse,
    Message,
    Registry,
    Tool,
    ToolCall,
    ToolError,
    ToolResult,
)

log = logging.getLogger("harness")


def wrap_data(data: dict) -> str:
    """Delimita los datos para distinguirlos de las instrucciones."""
    payload = json.dumps(data, ensure_ascii=False, default=str).replace("<", "\\u003c")
    return f"<datos>\n{payload}\n</datos>"


class LLMGateway:
    """Único punto de acceso al modelo: límites, plazo, reintentos y trazas."""

    def __init__(self, client: LLMClient):
        self.client = client

    async def complete(self, ctx: ExecutionContext, request: LLMRequest) -> LLMResponse:
        attempt = 0
        while True:
            ctx.tracker.reserve_call()
            request.timeout = min(ctx.limits.llm_seconds, ctx.remaining())
            try:
                with ctx.tracer.span(request.agent, "LLM", request.step) as span:
                    try:
                        async with asyncio.timeout(request.timeout):
                            response = await self.client.complete(request)
                    except TimeoutError:
                        raise LLMError("LLM_TIMEOUT") from None
                    span.tokens = (response.input_tokens, response.output_tokens)
                    ctx.tracker.add(response.input_tokens, response.output_tokens)
                    return response
            except LLMError as exc:
                if not exc.retryable or attempt >= ctx.limits.llm_retries:
                    raise
                wait = ctx.limits.retry_wait * 2**attempt
                if ctx.remaining() <= wait:
                    raise
                attempt += 1
                await asyncio.sleep(wait)


class ToolExecutor:
    def __init__(self, registry: Registry[Tool]):
        self.registry = registry

    async def run(self, ctx: ExecutionContext, agent: str, name: str, args: dict) -> dict:
        """Valida los argumentos y ejecuta con plazo y reintentos limitados."""
        tool = self.registry.get(name)
        with ctx.tracer.span(agent, "TOOL", name):
            try:
                parsed = tool.args.model_validate(args)
            except ValidationError as exc:
                detail = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors())
                raise ToolError("TOOL_INVALID_ARGS", detail) from exc
            attempt = 0
            while True:
                try:
                    async with asyncio.timeout(min(ctx.limits.tool_seconds, ctx.remaining())):
                        return await tool.handler(ctx, parsed)
                except TimeoutError:
                    error = ToolError("TOOL_TIMEOUT", name, retryable=True)
                except ToolError as exc:
                    error = exc
                if not error.retryable or attempt >= ctx.limits.tool_retries:
                    raise error
                attempt += 1
                await asyncio.sleep(ctx.limits.retry_wait)


class AgentRunner:
    def __init__(self, agents: Registry[AgentSpec], tools: ToolExecutor, gateway: LLMGateway):
        self.agents, self.tools, self.gateway = agents, tools, gateway

    async def run(self, ctx: ExecutionContext, agent_name: str, step_name: str, data: dict) -> BaseModel:
        agent = self.agents.get(agent_name)
        step = agent.steps[step_name]
        allowed = [self.tools.registry.get(t) for t in step.tools]
        messages = [Message("user", wrap_data(data))]
        used_tools, corrected = 0, False
        while True:
            request = LLMRequest(
                agent=agent.name,
                step=step_name,
                system=f"{agent.role}\n\n{step.instructions}",
                messages=messages,
                tools=allowed,
                output=step.output,
                max_tokens=ctx.limits.max_output_tokens,
                timeout=0,
            )
            response = await self.gateway.complete(ctx, request)
            messages.append(Message("assistant", response.text, raw=response))
            if response.tool_calls:
                results = []
                for call in response.tool_calls:
                    used_tools += 1
                    over = used_tools > ctx.limits.tool_calls_per_agent
                    results.append(await self._call_tool(ctx, agent.name, step.tools, call, over))
                messages.append(Message("tool", results=results))
                continue
            try:
                with ctx.tracer.span(agent.name, "VALIDATION", step.output.__name__):
                    try:
                        return step.output.model_validate_json(response.text)
                    except ValidationError as exc:
                        issues = "; ".join(f"{'.'.join(map(str, e['loc']))}: {e['msg']}" for e in exc.errors()[:8])
                        raise HarnessError("AGENT_INVALID_OUTPUT", issues) from exc
            except HarnessError as exc:
                if corrected:
                    raise
                corrected = True
                note = f"La respuesta no cumple el formato. Corrige y responde de nuevo: {exc.detail}"
                messages.append(Message("user", note))

    async def _call_tool(
        self, ctx: ExecutionContext, agent: str, allowed: tuple[str, ...], call: ToolCall, over_limit: bool
    ) -> ToolResult:
        """Las fallas se devuelven al modelo como error; solo el plazo total detiene al agente."""
        try:
            if call.name not in allowed:
                with ctx.tracer.span(agent, "TOOL", "no_permitida"):
                    raise ToolError("TOOL_NOT_ALLOWED")
            if over_limit:
                raise ToolError("TOOL_CALL_LIMIT")
            result = await self.tools.run(ctx, agent, call.name, call.args)
            return ToolResult(call.id, call.name, json.dumps(result, ensure_ascii=False, default=str))
        except LimitExceeded:
            raise
        except HarnessError as exc:
            log.warning("herramienta fallida", extra={"fields": {"agent": agent, "code": exc.code}})
            content = json.dumps({"error": exc.code, "detail": exc.detail}, ensure_ascii=False)
            return ToolResult(call.id, call.name, content, is_error=True)
