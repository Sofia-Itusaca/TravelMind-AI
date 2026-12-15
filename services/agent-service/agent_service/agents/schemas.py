"""Entrada del viaje y salidas estructuradas de los agentes."""

import re
from datetime import date, timedelta
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, model_validator

Interest = Literal["historia", "naturaleza", "aventura", "gastronomia", "cultura", "relajacion"]
Style = Literal["economico", "estandar", "confort"]
Effort = Literal["bajo", "medio", "alto"]
EFFORT_ORDER = {"bajo": 0, "medio": 1, "alto": 2}

_MONEY = re.compile(r"(s/\.?\s*\d|\d[\d.,]*\s*(soles|pen\b)|[$€]\s*\d)", re.IGNORECASE)
_MARKUP = re.compile(r"(<[a-z/!]|https?://|www\.)", re.IGNORECASE)


def _safe(text: str) -> str:
    """RN-14: el modelo no escribe importes. Tampoco enlaces ni HTML."""
    if _MONEY.search(text):
        raise ValueError("no incluyas importes; el sistema los añade")
    if _MARKUP.search(text):
        raise ValueError("no incluyas enlaces ni HTML")
    return text.strip()


Text = Annotated[str, Field(min_length=1, max_length=700), AfterValidator(_safe)]


class TripInput(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    origin: str = Field(max_length=40)
    destination: str = Field(max_length=40)
    start_date: date
    end_date: date
    budget_pen: Decimal = Field(ge=50, le=200_000, decimal_places=2)
    travelers: int = Field(ge=1, le=10)
    style: Style
    interests: list[Interest] = Field(default_factory=list, max_length=6)
    note: str = Field(default="", max_length=500)

    @model_validator(mode="after")
    def _check(self) -> "TripInput":
        if not 1 <= self.days <= 14:
            raise ValueError("el viaje debe durar de 1 a 14 días")
        if self.origin == self.destination:
            raise ValueError("el origen y el destino deben ser distintos")
        return self

    @property
    def days(self) -> int:
        return (self.end_date - self.start_date).days + 1

    @property
    def dates(self) -> list[date]:
        return [self.start_date + timedelta(days=i) for i in range(self.days)]


class Output(BaseModel):
    model_config = ConfigDict(extra="forbid")


class TravelBrief(Output):
    priorities: list[Interest] = Field(min_length=1, max_length=6)
    pace: Literal["tranquilo", "moderado", "intenso"]
    max_effort: Effort
    constraints: list[Text] = Field(max_length=5)
    destination_notes: list[Text] = Field(max_length=4)


class WeatherTip(Output):
    text: Text
    reason: Text
    dates: list[date] = Field(max_length=14)


class WeatherAdvice(Output):
    summary: Text
    recommendations: list[WeatherTip] = Field(max_length=6)


class Tip(Output):
    text: Text
    reason: Text


class Alternative(Output):
    estimate_id: str
    reason: Text


class BudgetAdvice(Output):
    summary: Text
    recommendations: list[Tip] = Field(max_length=6)
    alternatives: list[Alternative] = Field(max_length=2)


class PlannedActivity(Output):
    activity_id: str
    slot: Literal["MANANA", "TARDE", "NOCHE", "DIA_COMPLETO"]
    reason: Text


class PlannedDay(Output):
    day: int
    theme: Text
    activities: list[PlannedActivity] = Field(max_length=4)
    tip: Text


class ItineraryDraft(Output):
    overview: Text
    days: list[PlannedDay] = Field(min_length=1, max_length=14)
