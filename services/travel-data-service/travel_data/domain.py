"""Catálogo y cálculo determinista del presupuesto (RN-05 a RN-10)."""

import csv
import json
import math
from dataclasses import dataclass
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from tm_common.text import NBSP, plural

DATA = Path(__file__).parent / "data"
CENT = Decimal("0.01")
Style = Literal["economico", "estandar", "confort"]


class Place(BaseModel):
    slug: str
    name: str
    region: str
    latitude: float
    longitude: float
    altitude_m: int
    is_destination: bool
    summary: str


class Activity(BaseModel):
    id: str
    name: str
    category: str
    hours: int
    cost_pen: Decimal
    setting: Literal["exterior", "interior", "mixto"]
    effort: Literal["bajo", "medio", "alto"]


class DestinationDetail(Place):
    activities: list[Activity]


@dataclass(frozen=True)
class PlacePricing:
    index: Decimal
    air_only: bool


class Catalog:
    def __init__(self) -> None:
        self.places: dict[str, Place] = {}
        self.pricing: dict[str, PlacePricing] = {}
        self.activities: dict[str, list[Activity]] = {}
        with (DATA / "destinations.csv").open(encoding="utf-8") as f:
            for row in csv.DictReader(f):
                index, air = Decimal(row.pop("price_index")), row.pop("air_only") == "1"
                place = Place.model_validate(row)
                self.places[place.slug] = place
                self.pricing[place.slug] = PlacePricing(index, air)
                self.activities[place.slug] = []
        with (DATA / "activities.csv").open(encoding="utf-8") as f:
            for row in csv.DictReader(f):
                slug = row.pop("destination")
                items = self.activities[slug]
                items.append(Activity(id=f"{slug}-{len(items) + 1:02d}", **row))
        self.rates = json.loads((DATA / "rates.json").read_text(encoding="utf-8"))

    def destination(self, slug: str) -> Place | None:
        place = self.places.get(slug)
        return place if place and place.is_destination else None


class BudgetRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    origin: str = Field(max_length=40)
    destination: str = Field(max_length=40)
    style: Style
    days: int = Field(ge=1, le=14)
    travelers: int = Field(ge=1, le=10)
    available_pen: Decimal = Field(ge=50, le=200_000, decimal_places=2)


class Categories(BaseModel):
    transport: Decimal
    lodging: Decimal
    food: Decimal
    activities: Decimal


class BudgetEstimate(BaseModel):
    is_estimate: Literal[True] = True
    style: Style
    days: int
    nights: int
    travelers: int
    distance_km: int
    transport_mode: Literal["terrestre", "aereo"]
    categories: Categories
    total: Decimal
    available: Decimal
    difference: Decimal
    status: Literal["DENTRO", "AJUSTADO", "EXCEDIDO"]
    rates_as_of: str
    rates_notice: str
    formula: dict[str, str]


def money(value: Decimal) -> Decimal:
    return value.quantize(CENT, ROUND_HALF_UP)


def distance_km(a: Place, b: Place) -> int:
    """Distancia en línea recta (haversine)."""
    p1, p2 = math.radians(a.latitude), math.radians(b.latitude)
    dp, dl = p2 - p1, math.radians(b.longitude - a.longitude)
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return round(2 * 6371 * math.asin(math.sqrt(h)))


def budget_status(total: Decimal, available: Decimal) -> str:
    if total > available:
        return "EXCEDIDO"
    return "AJUSTADO" if total > available * Decimal("0.9") else "DENTRO"


def estimate(catalog: Catalog, req: BudgetRequest) -> BudgetEstimate:
    origin, dest = catalog.places[req.origin], catalog.places[req.destination]
    rate = {k: Decimal(v) for k, v in catalog.rates["styles"][req.style].items()}
    air = {k: Decimal(v) for k, v in catalog.rates["air"].items()}
    index = catalog.pricing[dest.slug].index
    km, nights = distance_km(origin, dest), req.days - 1
    rooms = math.ceil(req.travelers / 2)
    by_air = catalog.pricing[dest.slug].air_only or catalog.pricing[origin.slug].air_only
    by_air = by_air or (req.style == "confort" and km > 300)
    fare_base, per_km = rate["fare_base"], rate["fare_per_km"]
    if by_air:  # nunca por debajo de la tarifa aérea de referencia
        fare_base, per_km = max(fare_base, air["fare_base"]), max(per_km, air["fare_per_km"])

    one_way = money(fare_base + per_km * km)
    local, room = money(rate["local_daily"] * index), money(rate["room_night"] * index)
    food, fun = money(rate["food_daily"] * index), money(rate["activities_daily"] * index)
    person_days = req.days * req.travelers
    cats = Categories(
        transport=money(one_way * 2 * req.travelers + local * person_days),
        lodging=money(room * rooms * nights),
        food=money(food * person_days),
        activities=money(fun * person_days),
    )
    total = cats.transport + cats.lodging + cats.food + cats.activities
    available = money(req.available_pen)
    travelers, days = plural(req.travelers, "viajero", "viajeros"), plural(req.days, "día", "días")
    return BudgetEstimate(
        style=req.style,
        days=req.days,
        nights=nights,
        travelers=req.travelers,
        distance_km=km,
        transport_mode="aereo" if by_air else "terrestre",
        categories=cats,
        total=total,
        available=available,
        difference=available - total,
        status=budget_status(total, available),
        rates_as_of=catalog.rates["as_of"],
        rates_notice=catalog.rates["notice"],
        formula={
            "transport": f"S/{NBSP}{one_way} por tramo × 2 × {travelers} "
            f"+ S/{NBSP}{local} de movilidad × {days} × {travelers}",
            "lodging": f"S/{NBSP}{room} por habitación doble "
            f"× {plural(rooms, 'habitación', 'habitaciones')} × {plural(nights, 'noche', 'noches')}",
            "food": f"S/{NBSP}{food} × {days} × {travelers}",
            "activities": f"S/{NBSP}{fun} × {days} × {travelers}",
        },
    )
