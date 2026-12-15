from datetime import date, timedelta

from agent_service.agents.schemas import TripInput
from agent_service.harness.core import ExecutionContext, Limits, ToolError
from travel_data.domain import BudgetRequest, Catalog, estimate

START = date(2026, 12, 20)
CATALOG = Catalog()


class FakeTravelData:
    """Catálogo y presupuesto reales; solo el clima es fijo."""

    def __init__(self, rain=70, weather_fails=False, budget_fails=False, coverage=None):
        self.rain, self.weather_fails, self.budget_fails = rain, weather_fails, budget_fails
        self.coverage = coverage
        self.budget_calls = []

    async def destination(self, slug):
        place = CATALOG.destination(slug)
        if not place:
            raise ToolError("TRAVEL_DATA_REJECTED", "HTTP 404")
        activities = [a.model_dump(mode="json") for a in CATALOG.activities[slug]]
        return place.model_dump(mode="json") | {"activities": activities}

    async def weather(self, slug, start, end):
        if self.weather_fails:
            raise ToolError("TRAVEL_DATA_ERROR", "HTTP 502", retryable=True)
        s, e = date.fromisoformat(start), date.fromisoformat(end)
        dates = [(s + timedelta(days=i)).isoformat() for i in range((e - s).days + 1)]
        none = self.coverage == "SIN_PRONOSTICO"
        days = [
            {"date": d, "description": "Lluvia ligera", "temp_max_c": 20.0, "temp_min_c": 7.0,
             "precipitation_mm": 4.0, "rain_probability_pct": self.rain} for d in dates
        ]  # fmt: skip
        return {
            "source": "Open-Meteo",
            "coverage": "SIN_PRONOSTICO" if none else "COMPLETA",
            "fetched_at": "2026-12-15T18:00:00Z",
            "current": {"temperature_c": 21.6},
            "days": [] if none else days,
            "missing_dates": dates if none else [],
        }

    async def budget(self, body):
        if self.budget_fails:
            raise ToolError("TRAVEL_DATA_UNREACHABLE", retryable=True)
        self.budget_calls.append(body)
        return estimate(CATALOG, BudgetRequest(**body)).model_dump(mode="json")


def make_trip(days=4, **kw):
    base = dict(
        origin="lima", destination="cusco", start_date=START, end_date=START + timedelta(days=days - 1),
        budget_pen="3500", travelers=2, style="estandar", interests=["historia", "gastronomia"], note="",
    )  # fmt: skip
    return TripInput(**(base | kw))


def make_ctx(trip=None, **limits):
    return ExecutionContext(
        "00000000-0000-0000-0000-000000000001", trip or make_trip(), Limits(**({"retry_wait": 0} | limits))
    )
