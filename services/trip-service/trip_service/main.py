import asyncio
import logging
import secrets
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Annotated
from uuid import UUID

import httpx
from fastapi import APIRouter, Cookie, Depends, FastAPI, Query, Request, Response
from pydantic_settings import BaseSettings
from sqlalchemy.ext.asyncio import create_async_engine
from tm_common.clock import today_lima
from tm_common.web import ApiError, create_app, problems

from trip_service.clients import AgentFailed, InternalClient
from trip_service.models import Trip, TripPlan, User
from trip_service.repository import Repository, now
from trip_service.schemas import (
    Accepted,
    LoginIn,
    PlaceOut,
    RegisterIn,
    TripDetail,
    TripIn,
    TripPage,
    TripSummary,
    UserOut,
)
from trip_service.security import RateLimiter, hash_password, hash_token, verify_password, verify_same_origin

log = logging.getLogger("trip-service")
COOKIE = "tm_session"


class Settings(BaseSettings):
    internal_api_token: str
    database_url: str
    agent_service_url: str
    travel_data_url: str
    cookie_secure: bool = True
    session_days: int = 7
    daily_plan_limit: int = 10
    login_attempts: int = 10
    registrations_per_hour: int = 60
    stale_seconds: int = 300
    sweep_seconds: int = 60


def summary(trip: Trip, total, budget_status, simulated) -> dict:
    fields = (
        "id", "origin_name", "destination_name", "start_date", "end_date", "travelers", "budget_pen",
        "style", "status", "error_code", "created_at",
    )  # fmt: skip
    return {k: getattr(trip, k) for k in fields} | {
        "days": (trip.end_date - trip.start_date).days + 1,
        "estimated_total_pen": total,
        "budget_status": budget_status,
        "simulated": simulated,
    }


def detail(trip: Trip, plan: TripPlan | None) -> TripDetail:
    base = summary(
        trip, plan and plan.estimated_total_pen, plan and plan.budget_status, plan.simulated if plan else None
    )  # fmt: skip
    return TripDetail(
        **base, interests=trip.interests, note=trip.note, attempts=trip.attempts, plan=plan and plan.content
    )  # fmt: skip


def agent_payload(trip: Trip) -> dict:
    """Sin correo, nombre ni identificador de usuario (RNF-06)."""
    return {
        "origin": trip.origin_slug,
        "destination": trip.destination_slug,
        "start_date": trip.start_date.isoformat(),
        "end_date": trip.end_date.isoformat(),
        "budget_pen": str(trip.budget_pen),
        "travelers": trip.travelers,
        "style": trip.style,
        "interests": trip.interests,
        "note": trip.note,
    }


def build_app(settings: Settings | None = None, transport: httpx.AsyncBaseTransport | None = None) -> FastAPI:
    settings = settings or Settings()
    login_limit = RateLimiter(settings.login_attempts, 900)
    register_limit = RateLimiter(settings.registrations_per_hour, 3600)
    running: set[asyncio.Task] = set()

    async def sweep(repo: Repository) -> None:
        """RNF-04: ningún viaje queda en proceso si se perdió su ejecución."""
        while True:
            try:
                if count := await repo.fail_stale(timedelta(seconds=settings.stale_seconds)):
                    log.warning("viajes interrumpidos", extra={"fields": {"count": count}})
            except Exception:
                log.exception("no se pudo revisar viajes interrumpidos")
            await asyncio.sleep(settings.sweep_seconds)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        engine = create_async_engine(settings.database_url, pool_pre_ping=True)
        app.state.repo = Repository(engine)
        async with httpx.AsyncClient(transport=transport) as client:
            app.state.internal = InternalClient(
                client, settings.agent_service_url, settings.travel_data_url, settings.internal_api_token
            )
            sweeper = asyncio.create_task(sweep(app.state.repo))
            yield
            sweeper.cancel()
            if running:
                await asyncio.wait(running, timeout=20)
        await engine.dispose()

    app = create_app("trip-service", "TravelMind · Trip Service", lifespan=lifespan)
    api = APIRouter(prefix="/api/v1", dependencies=[Depends(verify_same_origin)], responses=problems(403, 422))

    async def generate(trip: Trip) -> None:
        repo: Repository = app.state.repo
        code = None
        try:
            plan = await app.state.internal.generate(str(trip.execution_id), agent_payload(trip))
            await repo.complete(trip.id, trip.execution_id, plan)
        except AgentFailed as exc:
            code = exc.code
        except Exception:
            log.exception("falla al generar el plan")
            code = "INTERNAL_ERROR"
        if code:
            await repo.fail(trip.id, trip.execution_id, code)
        log.info("generacion terminada", extra={"fields": {"trip_id": str(trip.id), "error": code}})

    def launch(trip: Trip) -> None:
        task = asyncio.create_task(generate(trip))
        running.add(task)
        task.add_done_callback(running.discard)

    async def current_user(tm_session: Annotated[str | None, Cookie(include_in_schema=False)] = None) -> User:
        user = await app.state.repo.user_by_session(hash_token(tm_session)) if tm_session else None
        if not user:
            raise ApiError(401, "NOT_AUTHENTICATED", "Inicia sesión para continuar.")
        return user

    CurrentUser = Annotated[User, Depends(current_user)]

    async def start_session(response: Response, user: User) -> UserOut:
        token, age = secrets.token_urlsafe(32), timedelta(days=settings.session_days)
        await app.state.repo.add_session(hash_token(token), user.id, now() + age)
        response.set_cookie(
            COOKIE, token, max_age=int(age.total_seconds()), httponly=True,
            secure=settings.cookie_secure, samesite="lax", path="/api",
        )  # fmt: skip
        return UserOut(id=user.id, name=user.name, email=user.email)

    @app.get("/health/ready", include_in_schema=False)
    async def ready():
        try:
            await app.state.repo.ping()
        except Exception as exc:
            raise ApiError(503, "DATABASE_UNAVAILABLE", "Base de datos no disponible.") from exc
        return {"status": "ok"}

    # --- Cuentas ---

    @api.post("/auth/register", status_code=201, responses=problems(409, 429))
    async def register(body: RegisterIn, request: Request, response: Response) -> UserOut:
        ip = request.headers.get("x-real-ip") or (request.client.host if request.client else "-")
        register_limit.check(ip)
        register_limit.hit(ip)
        user = await app.state.repo.create_user(body.email, body.name, await hash_password(body.password))
        if not user:
            raise ApiError(409, "EMAIL_TAKEN", "Ese correo ya tiene una cuenta.")
        log.info("cuenta creada", extra={"fields": {"user_id": str(user.id)}})
        return await start_session(response, user)

    @api.post("/auth/login", responses=problems(401, 429))
    async def login(body: LoginIn, response: Response) -> UserOut:
        login_limit.check(body.email)
        user = await app.state.repo.user_by_email(body.email)
        if not await verify_password(user and user.password_hash, body.password):
            login_limit.hit(body.email)
            log.warning("acceso rechazado")
            raise ApiError(401, "BAD_CREDENTIALS", "Correo o contraseña incorrectos.")
        login_limit.clear(body.email)
        return await start_session(response, user)

    @api.post("/auth/logout", status_code=204)
    async def logout(
        response: Response, tm_session: Annotated[str | None, Cookie(include_in_schema=False)] = None
    ) -> None:
        if tm_session:
            await app.state.repo.drop_session(hash_token(tm_session))
        response.delete_cookie(COOKIE, path="/api")

    @api.get("/auth/me", responses=problems(401))
    async def me(user: CurrentUser) -> UserOut:
        return UserOut(id=user.id, name=user.name, email=user.email)

    # --- Viajes ---

    @api.get("/destinations", responses=problems(503))
    async def destinations() -> list[PlaceOut]:
        return [PlaceOut(**{k: p[k] for k in PlaceOut.model_fields}) for p in await app.state.internal.places()]

    @api.post("/trips", status_code=202, responses=problems(401, 429, 503))
    async def create_trip(body: TripIn, user: CurrentUser) -> Accepted:
        places = {p["slug"]: p for p in await app.state.internal.places()}
        errors = []
        if body.origin not in places:
            errors.append({"field": "origin", "message": "Elige un origen del catálogo."})
        if not places.get(body.destination, {}).get("is_destination"):
            errors.append({"field": "destination", "message": "Elige un destino del catálogo."})
        if errors:
            raise ApiError(422, "VALIDATION_ERROR", "Revisa los datos enviados.", errors)
        fields = body.model_dump(exclude={"origin", "destination"}) | {
            "origin_slug": body.origin,
            "origin_name": places[body.origin]["name"],
            "destination_slug": body.destination,
            "destination_name": places[body.destination]["name"],
        }
        trip = await app.state.repo.create_trip(user.id, fields, today_lima(), settings.daily_plan_limit)
        if not trip:
            raise quota_error()
        launch(trip)
        return Accepted(id=trip.id)

    def quota_error() -> ApiError:
        return ApiError(
            429, "DAILY_QUOTA", f"Llegaste al límite de {settings.daily_plan_limit} planes por día. Vuelve mañana."
        )

    @api.get("/trips", responses=problems(401))
    async def list_trips(
        user: CurrentUser,
        page: Annotated[int, Query(ge=1, le=10_000)] = 1,
        size: Annotated[int, Query(ge=1, le=50)] = 10,
    ) -> TripPage:
        rows, total = await app.state.repo.list_trips(user.id, page, size)
        return TripPage(items=[TripSummary(**summary(*row)) for row in rows], page=page, size=size, total=total)

    @api.get("/trips/{trip_id}", responses=problems(401, 404))
    async def get_trip(trip_id: UUID, user: CurrentUser) -> TripDetail:
        found = await app.state.repo.get_trip(user.id, trip_id)
        if not found:
            raise not_found()
        return detail(*found)

    def not_found() -> ApiError:
        return ApiError(404, "TRIP_NOT_FOUND", "No encontramos ese viaje.")

    @api.post("/trips/{trip_id}/retry", status_code=202, responses=problems(401, 404, 409, 429))
    async def retry_trip(trip_id: UUID, user: CurrentUser) -> Accepted:
        trip = await app.state.repo.restart_trip(user.id, trip_id, today_lima(), settings.daily_plan_limit)
        if trip == "NOT_FOUND":
            raise not_found()
        if trip == "NOT_FAILED":
            raise ApiError(409, "TRIP_NOT_FAILED", "Solo se puede reintentar un plan fallido.")
        if trip == "QUOTA":
            raise quota_error()
        launch(trip)
        return Accepted(id=trip.id)

    app.include_router(api)
    return app
