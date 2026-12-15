import re
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, field_validator, model_validator
from tm_common.clock import today_lima

_EMAIL = re.compile(r"^[^@\s]{1,64}@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$")
Interest = Literal["historia", "naturaleza", "aventura", "gastronomia", "cultura", "relajacion"]


def _email(value: str) -> str:
    value = value.strip().lower()
    if not _EMAIL.match(value):
        raise ValueError("Escribe un correo válido.")
    return value


def _clean(value: str) -> str:
    if "\x00" in value:
        raise ValueError("Contiene caracteres no permitidos.")
    return value.strip()


Email = Annotated[str, Field(max_length=254), AfterValidator(_clean), AfterValidator(_email)]


class Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RegisterIn(Body):
    name: Annotated[str, Field(min_length=1, max_length=80), AfterValidator(_clean)]
    email: Email
    password: str = Field(min_length=12, max_length=128)

    @field_validator("name")
    @classmethod
    def _name(cls, value: str) -> str:
        if not value:
            raise ValueError("Escribe tu nombre.")
        return value


class LoginIn(Body):
    email: Email
    password: str = Field(min_length=1, max_length=128)


class UserOut(BaseModel):
    id: UUID
    name: str
    email: str


class TripIn(Body):
    origin: str = Field(max_length=40)
    destination: str = Field(max_length=40)
    start_date: date
    end_date: date
    budget_pen: Decimal = Field(ge=50, le=200_000, decimal_places=2)
    travelers: int = Field(ge=1, le=10)
    style: Literal["economico", "estandar", "confort"]
    interests: list[Interest] = Field(default_factory=list, max_length=6)
    note: Annotated[str, Field(max_length=500), AfterValidator(_clean)] = ""

    @field_validator("start_date")
    @classmethod
    def _start(cls, value: date) -> date:
        today = today_lima()
        if not today <= value <= today + timedelta(days=365):
            raise ValueError("El viaje debe empezar entre hoy y los próximos 365 días.")
        return value

    @field_validator("end_date")
    @classmethod
    def _end(cls, value: date, info) -> date:
        start = info.data.get("start_date")
        if start and value < start:
            raise ValueError("La fecha de fin no puede ser anterior a la de inicio.")
        if start and (value - start).days > 13:
            raise ValueError("El viaje puede durar hasta 14 días.")
        return value

    @field_validator("interests")
    @classmethod
    def _unique(cls, value: list[str]) -> list[str]:
        return list(dict.fromkeys(value))

    @model_validator(mode="after")
    def _places(self) -> "TripIn":
        if self.origin == self.destination:
            raise ValueError("El origen y el destino deben ser distintos.")
        return self


class PlaceOut(BaseModel):
    slug: str
    name: str
    region: str
    altitude_m: int
    is_destination: bool
    summary: str


class TripSummary(BaseModel):
    id: UUID
    origin_name: str
    destination_name: str
    start_date: date
    end_date: date
    days: int
    travelers: int
    budget_pen: Decimal
    style: str
    status: Literal["EN_PROCESO", "COMPLETADO", "COMPLETADO_CON_ADVERTENCIAS", "FALLIDO"]
    error_code: str | None
    estimated_total_pen: Decimal | None
    budget_status: str | None
    simulated: bool | None
    created_at: datetime


class TripDetail(TripSummary):
    interests: list[str]
    note: str
    attempts: int
    plan: dict | None


class TripPage(BaseModel):
    items: list[TripSummary]
    page: int
    size: int
    total: int


class Accepted(BaseModel):
    id: UUID
    status: Literal["EN_PROCESO"] = "EN_PROCESO"
