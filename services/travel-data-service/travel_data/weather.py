"""Integración con Open-Meteo. Nunca completa ni estima datos que la API no entrega."""

import asyncio
import time
from datetime import UTC, date, datetime, timedelta
from typing import Literal

import httpx
from pydantic import BaseModel

FORECAST_DAYS = 16  # incluye hoy; la API rechaza 17
CACHE_SECONDS = 1800
CURRENT = "temperature_2m,relative_humidity_2m,precipitation,weather_code,wind_speed_10m"
DAILY = "weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max"

WMO = {
    0: "Despejado", 1: "Mayormente despejado", 2: "Parcialmente nublado", 3: "Nublado",
    45: "Niebla", 48: "Niebla con escarcha", 51: "Llovizna ligera", 53: "Llovizna", 55: "Llovizna intensa",
    56: "Llovizna helada", 57: "Llovizna helada intensa", 61: "Lluvia ligera", 63: "Lluvia", 65: "Lluvia intensa",
    66: "Lluvia helada", 67: "Lluvia helada intensa", 71: "Nevada ligera", 73: "Nevada", 75: "Nevada intensa",
    77: "Granos de nieve", 80: "Chubascos ligeros", 81: "Chubascos", 82: "Chubascos fuertes",
    85: "Chubascos de nieve", 86: "Chubascos de nieve fuertes", 95: "Tormenta",
    96: "Tormenta con granizo", 99: "Tormenta con granizo fuerte",
}  # fmt: skip


class CurrentWeather(BaseModel):
    time: str
    temperature_c: float
    humidity_pct: float
    precipitation_mm: float
    wind_kmh: float
    description: str


class DayForecast(BaseModel):
    date: date
    description: str
    temp_max_c: float | None
    temp_min_c: float | None
    precipitation_mm: float | None
    rain_probability_pct: float | None


class WeatherReport(BaseModel):
    source: Literal["Open-Meteo"] = "Open-Meteo"
    coverage: Literal["COMPLETA", "PARCIAL", "SIN_PRONOSTICO"]
    fetched_at: datetime
    current: CurrentWeather
    days: list[DayForecast]
    missing_dates: list[date]


class WeatherUnavailable(Exception):
    pass


def describe(code: int | None) -> str:
    return WMO.get(code, "Condición no identificada")


def parse(data: dict) -> tuple[CurrentWeather, dict[date, DayForecast]]:
    now, daily = data["current"], data["daily"]
    current = CurrentWeather(
        time=now["time"],
        temperature_c=now["temperature_2m"],
        humidity_pct=now["relative_humidity_2m"],
        precipitation_mm=now["precipitation"],
        wind_kmh=now["wind_speed_10m"],
        description=describe(now["weather_code"]),
    )
    days = {}
    for i, iso in enumerate(daily["time"]):
        if daily["weather_code"][i] is None:
            continue
        days[date.fromisoformat(iso)] = DayForecast(
            date=iso,
            description=describe(daily["weather_code"][i]),
            temp_max_c=daily["temperature_2m_max"][i],
            temp_min_c=daily["temperature_2m_min"][i],
            precipitation_mm=daily["precipitation_sum"][i],
            rain_probability_pct=daily["precipitation_probability_max"][i],
        )
    return current, days


class OpenMeteo:
    def __init__(self, client: httpx.AsyncClient, base_url: str):
        self.client, self.base_url = client, base_url
        self._cache: dict[tuple, tuple[float, tuple, datetime]] = {}
        self._locks: dict[tuple, asyncio.Lock] = {}

    async def _fetch(self, lat: float, lon: float) -> tuple[tuple, datetime]:
        key = (lat, lon)
        async with self._locks.setdefault(key, asyncio.Lock()):
            hit = self._cache.get(key)
            if hit and time.monotonic() - hit[0] < CACHE_SECONDS:
                return hit[1], hit[2]
            params = {
                "latitude": lat, "longitude": lon, "timezone": "America/Lima",
                "current": CURRENT, "daily": DAILY, "forecast_days": FORECAST_DAYS,
            }  # fmt: skip
            try:
                response = await self.client.get(f"{self.base_url}/v1/forecast", params=params, timeout=8)
                response.raise_for_status()
                parsed = parse(response.json())
            except (httpx.HTTPError, ValueError, KeyError, TypeError, IndexError) as exc:
                raise WeatherUnavailable(type(exc).__name__) from exc
            fetched = datetime.now(UTC)
            self._cache[key] = (time.monotonic(), parsed, fetched)
            return parsed, fetched

    async def report(self, lat: float, lon: float, start: date, end: date) -> WeatherReport:
        (current, available), fetched = await self._fetch(lat, lon)
        wanted = [start + timedelta(days=i) for i in range((end - start).days + 1)]
        days = [available[d] for d in wanted if d in available]
        missing = [d for d in wanted if d not in available]
        return WeatherReport(
            coverage="COMPLETA" if not missing else "PARCIAL" if days else "SIN_PRONOSTICO",
            fetched_at=fetched,
            current=current,
            days=days,
            missing_dates=missing,
        )
