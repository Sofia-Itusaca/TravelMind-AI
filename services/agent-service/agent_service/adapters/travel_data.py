import httpx
from tm_common.web import trace_id_var

from agent_service.harness.core import ToolError


class TravelDataClient:
    def __init__(self, client: httpx.AsyncClient, base_url: str, token: str):
        self.client, self.base, self.token = client, f"{base_url}/internal/v1", token

    async def _send(self, method: str, path: str, **kwargs) -> dict:
        headers = {"Authorization": f"Bearer {self.token}", "X-Trace-Id": trace_id_var.get()}
        try:
            r = await self.client.request(method, self.base + path, headers=headers, timeout=9, **kwargs)
        except httpx.HTTPError as exc:
            raise ToolError("TRAVEL_DATA_UNREACHABLE", type(exc).__name__, retryable=True) from exc
        if r.status_code >= 500:
            raise ToolError("TRAVEL_DATA_ERROR", f"HTTP {r.status_code}", retryable=True)
        if r.status_code >= 400:
            raise ToolError("TRAVEL_DATA_REJECTED", f"HTTP {r.status_code}")
        return r.json()

    async def destination(self, slug: str) -> dict:
        return await self._send("GET", f"/destinations/{slug}")

    async def weather(self, slug: str, start: str, end: str) -> dict:
        return await self._send("GET", "/weather", params={"destination": slug, "start": start, "end": end})

    async def budget(self, body: dict) -> dict:
        return await self._send("POST", "/budget/estimate", json=body)
