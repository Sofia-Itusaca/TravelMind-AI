"""Clientes de los servicios internos."""

import time

import httpx
from tm_common.web import ApiError, trace_id_var


class AgentFailed(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class InternalClient:
    def __init__(self, client: httpx.AsyncClient, agent_url: str, travel_data_url: str, token: str):
        self.client, self.agent_url, self.data_url, self.token = client, agent_url, travel_data_url, token
        self._places: tuple[float, list[dict]] = (0, [])

    def _headers(self) -> dict:
        return {"Authorization": f"Bearer {self.token}", "X-Trace-Id": trace_id_var.get()}

    async def places(self) -> list[dict]:
        """Lugares del catálogo, en memoria durante 5 minutos."""
        loaded, places = self._places
        if places and time.monotonic() - loaded < 300:
            return places
        try:
            r = await self.client.get(
                f"{self.data_url}/internal/v1/destinations", headers=self._headers(), timeout=5
            )  # fmt: skip
            r.raise_for_status()
        except httpx.HTTPError as exc:
            raise ApiError(503, "CATALOG_UNAVAILABLE", "El catálogo no está disponible. Intenta de nuevo.") from exc
        self._places = (time.monotonic(), r.json())
        return self._places[1]

    async def generate(self, execution_id: str, trip: dict) -> dict:
        """Ejecuta los agentes y espera el plan."""
        body = {"execution_id": execution_id, "trip": trip}
        timeout = httpx.Timeout(200, connect=5)
        url = f"{self.agent_url}/internal/v1/executions"
        try:
            r = await self.client.post(url, json=body, headers=self._headers(), timeout=timeout)
        except httpx.HTTPError as exc:
            raise AgentFailed("AGENT_UNREACHABLE") from exc
        if r.status_code != 200:
            try:
                code = r.json()["code"]
            except (ValueError, KeyError, TypeError):
                code = "AGENT_ERROR"
            raise AgentFailed(code)
        return r.json()["result"]
