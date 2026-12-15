"""Herramientas de los agentes. Todas son de solo lectura.

Destino, fechas y viajeros salen del contexto, nunca de argumentos del modelo.
"""

from typing import Protocol

from pydantic import BaseModel, ConfigDict, Field

from agent_service.agents.schemas import Style
from agent_service.harness.core import ExecutionContext, Tool, ToolError


class TravelData(Protocol):
    async def destination(self, slug: str) -> dict: ...
    async def weather(self, slug: str, start: str, end: str) -> dict: ...
    async def budget(self, body: dict) -> dict: ...


class NoArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")


class EstimateArgs(BaseModel):
    model_config = ConfigDict(extra="forbid")
    style: Style = Field(description="Estilo de viaje que se quiere evaluar")
    days: int = Field(ge=1, le=14, description="Duración en días; no puede superar la solicitada")


def build_tools(data: TravelData) -> list[Tool]:
    async def get_activities(ctx: ExecutionContext, _: NoArgs) -> dict:
        detail = await data.destination(ctx.trip.destination)
        return {"activities": detail["activities"]}

    async def get_weather(ctx: ExecutionContext, _: NoArgs) -> dict:
        trip = ctx.trip
        report = await data.weather(trip.destination, trip.start_date.isoformat(), trip.end_date.isoformat())
        ctx.artifacts["weather"] = report
        return report

    async def estimate_budget(ctx: ExecutionContext, args: EstimateArgs) -> dict:
        trip = ctx.trip
        if args.days > trip.days:
            raise ToolError("TOOL_INVALID_ARGS", f"days no puede superar {trip.days}")
        estimate = await data.budget(
            {
                "origin": trip.origin,
                "destination": trip.destination,
                "style": args.style,
                "days": args.days,
                "travelers": trip.travelers,
                "available_pen": str(trip.budget_pen),
            }
        )
        estimates = ctx.artifacts.setdefault("estimates", {})
        estimate_id = f"est_{len(estimates) + 1}"
        estimates[estimate_id] = estimate
        return {"estimate_id": estimate_id, **estimate}

    return [
        Tool(
            "get_destination_activities",
            "Devuelve las actividades del catálogo del destino: id, categoría, horas, costo por persona, "
            "si es exterior o interior y esfuerzo. Llámala antes de armar el itinerario.",
            NoArgs,
            get_activities,
        ),
        Tool(
            "get_weather",
            "Devuelve las condiciones actuales y el pronóstico de Open-Meteo para las fechas del viaje, "
            "con su cobertura y las fechas sin datos.",
            NoArgs,
            get_weather,
        ),
        Tool(
            "estimate_budget",
            "Calcula el costo estimado del viaje con otro estilo o menos días y lo compara con el presupuesto.",
            EstimateArgs,
            estimate_budget,
        ),
    ]
