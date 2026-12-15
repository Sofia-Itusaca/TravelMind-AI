from contextlib import asynccontextmanager
from datetime import date
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, FastAPI, Query
from pydantic_settings import BaseSettings
from tm_common.web import ApiError, create_app, internal_auth, problems

from travel_data.domain import BudgetEstimate, BudgetRequest, Catalog, DestinationDetail, Place, estimate
from travel_data.weather import OpenMeteo, WeatherReport, WeatherUnavailable


class Settings(BaseSettings):
    internal_api_token: str
    open_meteo_url: str = "https://api.open-meteo.com"


def build_app(settings: Settings | None = None, transport: httpx.AsyncBaseTransport | None = None) -> FastAPI:
    settings = settings or Settings()
    catalog = Catalog()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        async with httpx.AsyncClient(transport=transport) as client:
            app.state.weather = OpenMeteo(client, settings.open_meteo_url)
            yield

    app = create_app("travel-data-service", "TravelMind · Travel Data Service", lifespan=lifespan)
    api = APIRouter(
        prefix="/internal/v1",
        dependencies=[Depends(internal_auth(settings.internal_api_token))],
        responses=problems(401, 422),
    )

    def find(slug: str) -> Place:
        place = catalog.destination(slug)
        if not place:
            raise ApiError(404, "DESTINATION_NOT_FOUND", "El destino no está en el catálogo.")
        return place

    @app.get("/health/ready", include_in_schema=False)
    async def ready():
        return {"status": "ok"}

    @api.get("/destinations")
    async def destinations() -> list[Place]:
        return list(catalog.places.values())

    @api.get("/destinations/{slug}", responses=problems(404))
    async def destination(slug: str) -> DestinationDetail:
        place = find(slug)
        return DestinationDetail(**place.model_dump(), activities=catalog.activities[slug])

    @api.get("/weather", responses=problems(404, 502))
    async def weather(destination: Annotated[str, Query(max_length=40)], start: date, end: date) -> WeatherReport:
        place = find(destination)
        if not 0 <= (end - start).days < 14:
            raise ApiError(422, "INVALID_RANGE", "El rango debe ser de 1 a 14 días.")
        try:
            return await app.state.weather.report(place.latitude, place.longitude, start, end)
        except WeatherUnavailable as exc:
            raise ApiError(502, "WEATHER_UNAVAILABLE", "Open-Meteo no está disponible.") from exc

    @api.post("/budget/estimate", responses=problems(404))
    async def budget(body: BudgetRequest) -> BudgetEstimate:
        find(body.destination)
        if body.origin not in catalog.places:
            raise ApiError(404, "ORIGIN_NOT_FOUND", "El origen no está en el catálogo.")
        if body.origin == body.destination:
            raise ApiError(422, "SAME_PLACE", "El origen y el destino deben ser distintos.")
        return estimate(catalog, body)

    app.include_router(api)
    return app
