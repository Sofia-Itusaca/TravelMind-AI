"""Adaptador de Claude con un cliente falso: verifica la petición y la traducción. No llama a la API."""

from types import SimpleNamespace as NS

import anthropic
import httpx
import pytest
from agent_service.adapters.claude import ClaudeClient
from agent_service.agents.schemas import BudgetAdvice, ItineraryDraft, TravelBrief, WeatherAdvice
from agent_service.agents.tools import build_tools
from agent_service.harness.core import LLMError, LLMRequest, Message, ToolResult


class FakeMessages:
    def __init__(self, outcome):
        self.outcome, self.kwargs = outcome, None

    async def create(self, **kwargs):
        self.kwargs = kwargs
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


def response(content, stop="end_turn"):
    usage = NS(input_tokens=100, output_tokens=20, cache_read_input_tokens=5, cache_creation_input_tokens=None)
    return NS(content=content, stop_reason=stop, usage=usage)


def request(messages=None):
    tools = [t for t in build_tools(None) if t.name == "estimate_budget"]
    return LLMRequest(
        "budget", "advise", "sistema", messages or [Message("user", "hola")], tools, BudgetAdvice, 16000, 30
    )


def client(outcome):
    fake = FakeMessages(outcome)
    return ClaudeClient("", "claude-opus-5-5", client=NS(messages=fake)), fake


async def test_peticion_y_respuesta():
    tool_use = NS(type="tool_use", id="t1", name="estimate_budget", input={"style": "economico", "days": 2})
    c, fake = client(response([NS(type="thinking"), tool_use], "tool_use"))
    r = await c.complete(request())
    assert r.tool_calls[0].args == {"style": "economico", "days": 2}
    assert (r.input_tokens, r.output_tokens) == (105, 20)
    kw = fake.kwargs
    assert kw["model"] == "claude-opus-5-5" and kw["tools"][0]["strict"] is True
    assert kw["output_config"]["format"]["type"] == "json_schema"
    assert not {"tool_choice", "temperature", "thinking"} & set(kw)

    history = [Message("user", "hola"), Message("assistant", raw=r),
               Message("tool", results=[ToolResult("t1", "estimate_budget", "{}", False)])]  # fmt: skip
    await c.complete(request(history))
    sent = fake.kwargs["messages"]
    assert sent[1]["content"] is r.raw
    assert sent[2]["content"][0]["tool_use_id"] == "t1"


@pytest.mark.parametrize("stop,code", [("refusal", "LLM_REFUSED"), ("max_tokens", "LLM_TRUNCATED")])
async def test_respuestas_incompletas_son_error(stop, code):
    c, _ = client(response([NS(type="text", text="{")], stop))
    with pytest.raises(LLMError) as e:
        await c.complete(request())
    assert e.value.code == code


def test_exige_clave():
    with pytest.raises(ValueError):
        ClaudeClient("", "claude-opus-5-5")


@pytest.mark.parametrize("model", [TravelBrief, WeatherAdvice, BudgetAdvice, ItineraryDraft])
def test_esquemas_compatibles(model):
    """Las salidas estructuradas exigen objetos cerrados."""

    def walk(node):
        if isinstance(node, dict):
            if node.get("type") == "object":
                assert node["additionalProperties"] is False
            for v in node.values():
                walk(v)
        elif isinstance(node, list):
            for v in node:
                walk(v)

    walk(anthropic.transform_schema(model))


async def test_sdk_real_con_transporte_simulado():
    """Usa el SDK real para confirmar que acepta los parámetros y clasifica los errores HTTP."""
    seen = {}

    try:
        import httpx2 as http
    except ImportError:
        http = httpx

    def handler(req):
        import json

        seen.update(json.loads(req.content))
        return http.Response(529, json={"type": "error", "error": {"type": "overloaded_error", "message": "x"}})

    http_client = http.AsyncClient(transport=http.MockTransport(handler))
    sdk = anthropic.AsyncAnthropic(api_key="prueba", max_retries=0, http_client=http_client)
    with pytest.raises(LLMError) as e:
        await ClaudeClient("", "claude-opus-5-5", client=sdk).complete(request())
    assert e.value.retryable and e.value.code == "LLM_HTTP_ERROR"
    assert seen["output_config"]["effort"] == "medium"
