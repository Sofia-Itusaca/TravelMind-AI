"""Adaptador real: Claude API mediante el SDK oficial. Se activa con LLM_PROVIDER=anthropic."""

import anthropic

from agent_service.harness.core import LLMError, LLMRequest, LLMResponse, Message, ToolCall


class ClaudeClient:
    provider = "anthropic"
    simulated = False

    def __init__(self, api_key: str, model: str, effort: str = "medium", client=None):
        if not api_key and client is None:
            raise ValueError("LLM_PROVIDER=anthropic requiere LLM_API_KEY")
        self.model, self.effort = model, effort
        # El Harness controla los reintentos; los del SDK se multiplicarían con los suyos.
        self.client = client or anthropic.AsyncAnthropic(api_key=api_key, max_retries=0)

    @staticmethod
    def _message(message: Message) -> dict:
        if message.role == "assistant":
            # Se reenvía el contenido original, incluidos los bloques de razonamiento.
            return {"role": "assistant", "content": message.raw.raw}
        if message.role == "tool":
            return {
                "role": "user",
                "content": [
                    {
                        "type": "tool_result",
                        "tool_use_id": r.call_id,
                        "content": r.content,
                        "is_error": r.is_error,
                    }
                    for r in message.results
                ],
            }
        return {"role": "user", "content": message.text}

    async def complete(self, request: LLMRequest) -> LLMResponse:
        kwargs = {}
        if request.tools:
            kwargs["tools"] = [
                {
                    "name": t.name,
                    "description": t.description,
                    "input_schema": anthropic.transform_schema(t.args),
                    "strict": True,
                }
                for t in request.tools
            ]
        try:
            response = await self.client.messages.create(
                model=self.model,
                max_tokens=request.max_tokens,
                system=request.system,
                messages=[self._message(m) for m in request.messages],
                output_config={
                    "effort": self.effort,
                    "format": {"type": "json_schema", "schema": anthropic.transform_schema(request.output)},
                },
                timeout=request.timeout,
                **kwargs,
            )
        except anthropic.APITimeoutError as exc:
            raise LLMError("LLM_TIMEOUT") from exc
        except anthropic.APIConnectionError as exc:
            raise LLMError("LLM_UNREACHABLE", retryable=True) from exc
        except (anthropic.AuthenticationError, anthropic.PermissionDeniedError) as exc:
            raise LLMError("LLM_AUTH", f"HTTP {exc.status_code}") from exc
        except anthropic.RateLimitError as exc:
            raise LLMError("LLM_RATE_LIMIT", retryable=True) from exc
        except anthropic.APIStatusError as exc:
            retryable = exc.status_code >= 500
            raise LLMError("LLM_HTTP_ERROR", f"HTTP {exc.status_code}", retryable=retryable) from exc

        if response.stop_reason == "refusal":
            raise LLMError("LLM_REFUSED")
        if response.stop_reason == "max_tokens":
            raise LLMError("LLM_TRUNCATED")
        usage = response.usage
        cached = (usage.cache_read_input_tokens or 0) + (usage.cache_creation_input_tokens or 0)
        return LLMResponse(
            text="".join(b.text for b in response.content if b.type == "text"),
            tool_calls=[ToolCall(b.id, b.name, dict(b.input)) for b in response.content if b.type == "tool_use"],
            input_tokens=usage.input_tokens + cached,
            output_tokens=usage.output_tokens,
            raw=response.content,
        )
