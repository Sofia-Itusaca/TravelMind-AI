"""Orquestación con LangGraph. Cada nodo trabaja a través del Harness."""

import asyncio
import logging
from decimal import Decimal
from operator import add
from typing import Annotated, Any, TypedDict

from langgraph.graph import END, START, StateGraph
from langgraph.runtime import Runtime

from agent_service.agents.schemas import BudgetAdvice, ItineraryDraft, TravelBrief, TripInput, WeatherAdvice
from agent_service.harness.core import ExecutionContext, HarnessError, LimitExceeded
from agent_service.harness.runner import AgentRunner

log = logging.getLogger("workflow")
MAX_REPAIRS = 1
MAX_HOURS = 10


class State(TypedDict, total=False):
    brief: TravelBrief
    weather_advice: WeatherAdvice | None
    budget_advice: BudgetAdvice | None
    itinerary: ItineraryDraft | None
    violations: list[str]
    repairs: int
    warnings: Annotated[list[dict], add]
    errors: Annotated[list[str], add]
    result: dict


def warning(code: str, message: str) -> dict:
    return {"code": code, "message": message}


def activity_limit(ctx: ExecutionContext) -> Decimal:
    return Decimal(ctx.artifacts["estimates"]["est_1"]["categories"]["activities"])


def find_violations(ctx: ExecutionContext, draft: ItineraryDraft) -> list[str]:
    """Reglas RN-08 y RN-13. Es código: el modelo no se evalúa a sí mismo."""
    trip: TripInput = ctx.trip
    catalog = {a["id"]: a for a in ctx.artifacts["destination"]["activities"]}
    issues = []
    if [d.day for d in draft.days] != list(range(1, trip.days + 1)):
        issues.append(f"Debe haber exactamente {trip.days} días, numerados desde 1.")
    ids = [a.activity_id for d in draft.days for a in d.activities]
    if unknown := sorted({i for i in ids if i not in catalog}):
        issues.append(f"Actividades inexistentes en el catálogo: {', '.join(unknown)[:200]}.")
    if repeated := sorted({i for i in ids if ids.count(i) > 1}):
        issues.append(f"Actividades repetidas: {', '.join(repeated)[:200]}.")
    if not ids:
        issues.append("El itinerario no tiene ninguna actividad.")
    cost = sum((Decimal(catalog[i]["cost_pen"]) for i in ids if i in catalog), Decimal(0)) * trip.travelers
    if cost > activity_limit(ctx):
        issues.append("El costo de las actividades supera el importe estimado para esa categoría.")
    for d in draft.days:
        if sum(catalog[a.activity_id]["hours"] for a in d.activities if a.activity_id in catalog) > MAX_HOURS:
            issues.append(f"El día {d.day} supera {MAX_HOURS} horas de actividades.")
    return issues


class PlanWorkflow:
    def __init__(self, runner: AgentRunner, travel_data: Any):
        self.runner, self.travel_data = runner, travel_data
        g = StateGraph(State, context_schema=ExecutionContext)
        g.add_node("validate_request", self.validate_request)
        g.add_node("planner_analyze", self.planner_analyze)
        g.add_node("weather_agent", self.weather_agent)
        g.add_node("budget_agent", self.budget_agent)
        g.add_node("planner_itinerary", self.planner_itinerary)
        g.add_node("validate_result", self.validate_result)
        g.add_node("consolidate", self.consolidate)
        g.add_edge(START, "validate_request")
        g.add_conditional_edges("validate_request", self._stop_or("planner_analyze"))
        g.add_conditional_edges("planner_analyze", self._stop_or("weather_agent", "budget_agent"))
        g.add_edge(["weather_agent", "budget_agent"], "planner_itinerary")
        g.add_conditional_edges("planner_itinerary", self._stop_or("validate_result"))
        g.add_conditional_edges("validate_result", self._after_validation)
        g.add_edge("consolidate", END)
        self.graph = g.compile()

    @staticmethod
    def _stop_or(*nodes: str):
        def route(state: State) -> list[str]:
            return [END] if state.get("errors") else list(nodes)

        route.__annotations__.pop("return")
        return route

    @staticmethod
    def _after_validation(state: State):
        if state.get("errors"):
            return END
        return "planner_itinerary" if state["violations"] else "consolidate"

    async def run(self, ctx: ExecutionContext) -> dict:
        """Devuelve el plan consolidado o lanza HarnessError."""
        try:
            async with asyncio.timeout(ctx.limits.total_seconds):
                state = await self.graph.ainvoke({"warnings": [], "errors": [], "repairs": 0}, context=ctx)
        except TimeoutError:
            raise LimitExceeded("EXECUTION_TIMEOUT") from None
        if state["errors"]:
            raise HarnessError(state["errors"][0])
        return state["result"]

    # --- Nodos ---

    async def validate_request(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        try:
            with ctx.tracer.span("workflow", "TOOL", "load_destination"):
                ctx.artifacts["destination"] = await self.travel_data.destination(ctx.trip.destination)
        except HarnessError as exc:
            return {"errors": [exc.code]}
        return {}

    def _trip(self, ctx: ExecutionContext) -> dict:
        place = ctx.artifacts["destination"]
        return {
            "trip": ctx.trip.model_dump(mode="json", exclude={"budget_pen"}),
            "destination": {k: place[k] for k in ("name", "region", "altitude_m", "summary")},
        }

    async def planner_analyze(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        try:
            return {"brief": await self.runner.run(ctx, "travel_planner", "analyze", self._trip(ctx))}
        except HarnessError as exc:
            return {"errors": [exc.code]}

    async def weather_agent(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        advice, notes = None, []
        try:
            advice = await self.runner.run(
                ctx, "weather", "advise", {"destination": ctx.trip.destination, "dates": ctx.trip.dates}
            )
        except HarnessError as exc:
            log.warning("weather sin interpretación", extra={"fields": {"code": exc.code}})
            notes.append(warning("WEATHER_ADVICE_MISSING", "No se pudieron generar recomendaciones de clima."))
        asked = any(s.agent == "weather" and s.kind == "TOOL" for s in ctx.tracer.steps)
        if "weather" not in ctx.artifacts and not asked:
            # El modelo no llegó a consultar: se obtiene el dato sin él.
            try:
                await self.runner.tools.run(ctx, "weather", "get_weather", {})
            except HarnessError:
                pass
        if "weather" not in ctx.artifacts:
            message = "Open-Meteo no respondió. El plan no incluye información del clima."
            return {"weather_advice": None, "warnings": [warning("WEATHER_UNAVAILABLE", message)]}
        return {"weather_advice": advice, "warnings": notes}

    async def budget_agent(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        try:  # El escenario solicitado siempre lo calcula el código.
            base = await self.runner.tools.run(
                ctx, "budget", "estimate_budget", {"style": ctx.trip.style, "days": ctx.trip.days}
            )
        except HarnessError as exc:
            return {"errors": [exc.code]}
        try:
            advice = await self.runner.run(ctx, "budget", "advise", {"estimate": base})
            return {"budget_advice": advice}
        except HarnessError as exc:
            log.warning("presupuesto sin recomendaciones", extra={"fields": {"code": exc.code}})
            message = "No se pudieron generar recomendaciones de presupuesto."
            return {"budget_advice": None, "warnings": [warning("BUDGET_ADVICE_MISSING", message)]}

    async def planner_itinerary(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        if state.get("errors"):
            return {}
        data = self._trip(ctx) | {
            "brief": state["brief"].model_dump(),
            "days": [d.isoformat() for d in ctx.trip.dates],
            "forecast": ctx.artifacts.get("weather", {}).get("days", []),
            "activities_limit_per_person": str(activity_limit(ctx) / ctx.trip.travelers),
        }
        if state.get("violations"):
            data |= {"violations": state["violations"], "previous": state["itinerary"].model_dump()}
        try:
            return {"itinerary": await self.runner.run(ctx, "travel_planner", "itinerary", data)}
        except HarnessError as exc:
            return {"errors": [exc.code]}

    async def validate_result(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        try:
            with ctx.tracer.span("workflow", "VALIDATION", "itinerary_rules"):
                if issues := find_violations(ctx, state["itinerary"]):
                    raise HarnessError("ITINERARY_INVALID", " ".join(issues))
            return {"violations": []}
        except HarnessError:
            if state["repairs"] >= MAX_REPAIRS:
                return {"violations": issues, "errors": ["ITINERARY_INVALID"]}
            return {"violations": issues, "repairs": state["repairs"] + 1}

    async def consolidate(self, state: State, runtime: Runtime[ExecutionContext]) -> dict:
        ctx = runtime.context
        client = self.runner.gateway.client
        trip: TripInput = ctx.trip
        place = ctx.artifacts["destination"]
        catalog = {a["id"]: a for a in place["activities"]}
        estimates = ctx.artifacts["estimates"]
        base, weather = estimates["est_1"], ctx.artifacts.get("weather")
        tips = [{"text": n, "reason": "Características del destino.", "source": "catalogo"}
                for n in state["brief"].destination_notes]  # fmt: skip
        tips += [{"text": c, "reason": "Lo indicaste en tu solicitud.", "source": "preferencias"}
                 for c in state["brief"].constraints]  # fmt: skip

        weather_section = None
        if weather:
            advice = state.get("weather_advice")
            known = {d["date"] for d in weather["days"]}
            for tip in advice.recommendations if advice else []:
                dates = [d.isoformat() for d in tip.dates if d.isoformat() in known]
                tips.append({"text": tip.text, "reason": tip.reason, "source": "clima", "dates": dates})
            weather_section = weather | {"summary": advice.summary if advice else None}

        advice, alternatives = state.get("budget_advice"), []
        for alt in advice.alternatives if advice else []:
            option = estimates.get(alt.estimate_id)
            if option and Decimal(option["total"]) < Decimal(base["total"]):
                fields = ("style", "days", "total", "difference", "status")
                alternatives.append({k: option[k] for k in fields} | {"reason": alt.reason})
        for tip in advice.recommendations if advice else []:
            tips.append({"text": tip.text, "reason": tip.reason, "source": "presupuesto"})

        itinerary = []
        for day, when in zip(state["itinerary"].days, trip.dates, strict=True):
            items = []
            for a in day.activities:
                info = catalog[a.activity_id]
                fields = ("id", "name", "category", "hours", "cost_pen", "setting", "effort")
                items.append({k: info[k] for k in fields} | {"slot": a.slot, "reason": a.reason})
            itinerary.append({"day": day.day, "date": when.isoformat(), "theme": day.theme,
                              "activities": items, "tip": day.tip})  # fmt: skip
        result = {
            "schema_version": 1,
            "ai": {"simulated": client.simulated, "provider": client.provider, "model": client.model},
            "overview": state["itinerary"].overview,
            "destination": {k: place[k] for k in ("slug", "name", "region", "altitude_m", "summary")},
            "weather": weather_section,
            "budget": base | {"summary": advice.summary if advice else None, "alternatives": alternatives},
            "recommendations": tips,
            "itinerary": itinerary,
            "warnings": state["warnings"],
        }
        return {"result": result}
