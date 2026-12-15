"""Integración de los tres servicios con PostgreSQL real. Solo Open-Meteo se reemplaza."""

import asyncio
import os
import subprocess
import sys
import uuid
from datetime import date, timedelta
from pathlib import Path

import httpx
import psycopg
import pytest
from agent_service.main import Settings as AgentSettings
from agent_service.main import build_app as build_agent
from travel_data.main import Settings as DataSettings
from travel_data.main import build_app as build_data
from trip_service.main import Settings, build_app
from trip_service.security import RateLimiter

pytestmark = pytest.mark.integration
ROOT = Path(__file__).parents[2]
TODAY = date(2026, 12, 15)
ADMIN = os.environ.get("TEST_ADMIN_URL", "")
TOKEN = "token-de-prueba"
PASSWORD = "una-clave-larga-1"


def url(role):
    return ADMIN.replace("postgres:admin@", f"{role}:{role}@").replace("postgresql://", "postgresql+psycopg://")


@pytest.fixture(scope="session", autouse=True)
def database():
    if not ADMIN:
        pytest.skip("Define TEST_ADMIN_URL")
    with psycopg.connect(ADMIN, autocommit=True) as c:
        for role in ("trip", "agent"):
            c.execute(f"DROP SCHEMA IF EXISTS {role} CASCADE")
            if not c.execute("SELECT 1 FROM pg_roles WHERE rolname=%s", (role,)).fetchone():
                c.execute(f"CREATE ROLE {role} LOGIN PASSWORD '{role}'")
            c.execute(f"CREATE SCHEMA {role} AUTHORIZATION {role}")
    for role in ("trip", "agent"):
        env = os.environ | {"DATABASE_URL": url(role)}
        command = [sys.executable, "-m", "alembic", "upgrade", "head"]
        subprocess.run(command, cwd=ROOT / f"{role}-service", env=env, check=True)


def open_meteo(_):
    days = [(TODAY + timedelta(days=i)).isoformat() for i in range(16)]
    current = {"time": "2026-12-15T13:30", "temperature_2m": 21.6, "relative_humidity_2m": 37,
               "precipitation": 0.0, "weather_code": 1, "wind_speed_10m": 8.9}  # fmt: skip
    daily = {"time": days, "weather_code": [61] * 16, "temperature_2m_max": [20.0] * 16,
             "temperature_2m_min": [7.0] * 16, "precipitation_sum": [3.0] * 16,
             "precipitation_probability_max": [70] * 16}  # fmt: skip
    return httpx.Response(200, json={"current": current, "daily": daily})


class Router(httpx.AsyncBaseTransport):
    """Conecta los servicios en memoria. `agent_down` simula la caída del Agent Service."""

    def __init__(self):
        self.apps, self.agent_down, self.agent_calls = {}, False, []

    async def handle_async_request(self, request):
        host = request.url.host
        if host == "agent":
            self.agent_calls.append(request.content.decode())
            if self.agent_down:
                raise httpx.ConnectError("caído")
        return await self.apps[host].handle_async_request(request)


class World:
    def __init__(self, app, router):
        self.app, self.router = app, router

    def client(self, **headers):
        transport = httpx.ASGITransport(app=self.app)
        return httpx.AsyncClient(transport=transport, base_url="http://test", headers=headers)

    async def user(self):
        c = self.client()
        email = f"{uuid.uuid4().hex}@example.com"
        r = await c.post("/api/v1/auth/register", json={"name": "Ana", "email": email, "password": PASSWORD})
        assert r.status_code == 201, r.text
        c.email = email
        return c


@pytest.fixture
async def world(monkeypatch):
    monkeypatch.setenv("TM_FAKE_TODAY", TODAY.isoformat())
    router = Router()
    data = build_data(DataSettings(internal_api_token=TOKEN), httpx.MockTransport(open_meteo))
    agent = build_agent(
        AgentSettings(internal_api_token=TOKEN, database_url=url("agent"), travel_data_url="http://data"),
        transport=router,
    )
    trip = build_app(
        Settings(
            internal_api_token=TOKEN, database_url=url("trip"), agent_service_url="http://agent",
            travel_data_url="http://data", cookie_secure=False, daily_plan_limit=3, sweep_seconds=3600,
            registrations_per_hour=1000,
        ),
        transport=router,
    )  # fmt: skip
    router.apps = {"agent": httpx.ASGITransport(app=agent), "data": httpx.ASGITransport(app=data)}
    async with data.router.lifespan_context(data), agent.router.lifespan_context(agent):
        async with trip.router.lifespan_context(trip):
            yield World(trip, router)


def body(**kw):
    base = dict(
        origin="lima", destination="cusco", start_date="2026-12-20", end_date="2026-12-23", budget_pen="2500.00",
        travelers=2, style="estandar", interests=["historia"], note="Sin caminatas largas",
    )  # fmt: skip
    return base | kw


async def finished(c, trip_id):
    for _ in range(200):
        r = await c.get(f"/api/v1/trips/{trip_id}")
        if r.json()["status"] != "EN_PROCESO":
            return r.json()
        await asyncio.sleep(0.05)
    raise AssertionError("no terminó")


async def test_recorrido_completo(world):  # CA-01.1, CA-05.3, CA-05.5, RNF-06
    c = await world.user()
    r = await c.post("/api/v1/trips", json=body())
    assert r.status_code == 202 and r.json()["status"] == "EN_PROCESO"
    trip = await finished(c, r.json()["id"])
    assert trip["status"] == "COMPLETADO" and trip["days"] == 4
    assert len(trip["plan"]["itinerary"]) == 4 and trip["simulated"] is True
    assert trip["estimated_total_pen"] == trip["plan"]["budget"]["total"]
    calls = len(world.router.agent_calls)
    again = (await c.get(f"/api/v1/trips/{trip['id']}")).json()
    assert again == trip and len(world.router.agent_calls) == calls
    assert c.email not in world.router.agent_calls[0] and "user" not in world.router.agent_calls[0]

    page = (await c.get("/api/v1/trips")).json()
    assert page["total"] == 1 and page["items"][0]["id"] == trip["id"]


@pytest.mark.parametrize(
    "cambio,campo",
    [
        ({"end_date": "2026-12-19"}, "end_date"),
        ({"end_date": "2027-01-03"}, "end_date"),
        ({"start_date": "2026-12-14"}, "start_date"),
        ({"start_date": "2027-12-20", "end_date": "2027-12-21"}, "start_date"),
        ({"travelers": 11}, "travelers"),
        ({"travelers": 0}, "travelers"),
        ({"budget_pen": "49.99"}, "budget_pen"),
        ({"destination": "paris"}, "destination"),
        ({"destination": "lima", "origin": "cusco"}, "destination"),
        ({"origin": "atlantida"}, "origin"),
        ({"note": "x" * 501}, "note"),
        ({"interests": ["casinos"]}, "interests.0"),
        ({"precio": 1}, "precio"),
    ],
)
async def test_validaciones(world, cambio, campo):  # CA-01.2 a CA-01.4
    c = await world.user()
    r = await c.post("/api/v1/trips", json=body(**cambio))
    assert r.status_code == 422, r.text
    assert campo in [e["field"] for e in r.json()["errors"]]
    assert (await c.get("/api/v1/trips")).json()["total"] == 0


async def test_limites_aceptados(world):  # CA-01.3
    c = await world.user()
    r = await c.post("/api/v1/trips", json=body(end_date="2027-01-02", travelers=10, budget_pen="50"))
    trip = await finished(c, r.json()["id"])
    assert trip["days"] == 14 and trip["budget_status"] == "EXCEDIDO"


async def test_privacidad(world):  # CA-06.1, CA-06.2
    ana, luis = await world.user(), await world.user()
    trip_id = (await ana.post("/api/v1/trips", json=body())).json()["id"]
    await finished(ana, trip_id)
    ajeno, inexistente = await luis.get(f"/api/v1/trips/{trip_id}"), await luis.get(f"/api/v1/trips/{uuid.uuid4()}")
    assert ajeno.status_code == inexistente.status_code == 404
    assert ajeno.json()["code"] == inexistente.json()["code"]
    assert (await luis.post(f"/api/v1/trips/{trip_id}/retry")).status_code == 404
    assert (await luis.get("/api/v1/trips")).json()["items"] == []
    anon = world.client()
    for method, path in [("GET", "/trips"), ("POST", "/trips"), ("GET", f"/trips/{trip_id}"), ("GET", "/auth/me")]:
        r = await anon.request(method, "/api/v1" + path, json=body() if method == "POST" else None)
        assert r.status_code == 401, path


async def test_sesion(world):  # CA-06.3
    c = await world.user()
    cookie = c.cookies["tm_session"]
    with psycopg.connect(ADMIN) as db:
        stored = db.execute("SELECT password_hash FROM trip.users WHERE email=%s", (c.email,)).fetchone()[0]
        assert stored.startswith("$argon2id$")
        assert not db.execute("SELECT 1 FROM trip.sessions WHERE token_hash=%s", (cookie.encode(),)).fetchone()
    assert (await c.get("/api/v1/auth/me")).json()["email"] == c.email
    assert (await c.post("/api/v1/auth/logout")).status_code == 204
    old = world.client(cookie=f"tm_session={cookie}")
    assert (await old.get("/api/v1/auth/me")).status_code == 401

    login = {"email": c.email.upper(), "password": PASSWORD}
    r = await c.post("/api/v1/auth/login", json=login)
    assert r.status_code == 200
    assert "HttpOnly" in r.headers["set-cookie"] and "SameSite=lax" in r.headers["set-cookie"]


async def test_credenciales(world):
    c = await world.user()
    dup = {"name": "Otra", "email": c.email, "password": PASSWORD}
    assert (await c.post("/api/v1/auth/register", json=dup)).status_code == 409
    assert (await c.post("/api/v1/auth/register", json=dup | {"password": "corta"})).status_code == 422
    malo = await c.post("/api/v1/auth/login", json={"email": c.email, "password": "incorrecta"})
    nadie = await c.post("/api/v1/auth/login", json={"email": "nadie@example.com", "password": "incorrecta"})
    assert malo.status_code == nadie.status_code == 401
    assert malo.json()["title"] == nadie.json()["title"]
    codes = [
        (await c.post("/api/v1/auth/login", json={"email": c.email, "password": "x"})).status_code for _ in range(11)
    ]
    assert codes[-1] == 429


async def test_cuota_concurrente(world):  # CA-06.4
    c = await world.user()
    rs = await asyncio.gather(*[c.post("/api/v1/trips", json=body()) for _ in range(8)])
    assert sorted(r.status_code for r in rs) == [202] * 3 + [429] * 5
    for r in rs:
        if r.status_code == 202:
            await finished(c, r.json()["id"])


async def test_falla_y_reintento(world):  # CA-02.5
    c = await world.user()
    world.router.agent_down = True
    trip_id = (await c.post("/api/v1/trips", json=body())).json()["id"]
    trip = await finished(c, trip_id)
    assert (trip["status"], trip["error_code"], trip["plan"]) == ("FALLIDO", "AGENT_UNREACHABLE", None)
    world.router.agent_down = False
    assert (await c.post(f"/api/v1/trips/{trip_id}/retry")).status_code == 202
    trip = await finished(c, trip_id)
    assert trip["status"] == "COMPLETADO" and trip["attempts"] == 2
    assert (await c.post(f"/api/v1/trips/{trip_id}/retry")).status_code == 409


async def test_viajes_abandonados_y_resultado_atrasado(world):  # RNF-04
    c = await world.user()
    world.router.agent_down = True
    trip_id = (await c.post("/api/v1/trips", json=body())).json()["id"]
    await finished(c, trip_id)
    with psycopg.connect(ADMIN, autocommit=True) as db:
        db.execute(
            "UPDATE trip.trips SET status='EN_PROCESO', updated_at = now() - interval '6 minutes' WHERE id=%s",
            (trip_id,),
        )
    repo = world.app.state.repo
    assert await repo.fail_stale(timedelta(minutes=5)) == 1
    trip = (await c.get(f"/api/v1/trips/{trip_id}")).json()
    assert trip["error_code"] == "INTERRUPTED"
    assert await repo.complete(uuid.UUID(trip_id), uuid.uuid4(), {"warnings": []}) is False


async def test_csrf(world):
    c = await world.user()
    for headers in ({"sec-fetch-site": "cross-site"}, {"origin": "https://malo.example"}):
        assert (await c.post("/api/v1/trips", json=body(), headers=headers)).status_code == 403
    ok = await c.post("/api/v1/auth/logout", headers={"origin": "http://test"})
    assert ok.status_code == 204


async def test_ejecucion_idempotente_y_trazada(world):  # CA-02.1
    c = await world.user()
    trip_id = (await c.post("/api/v1/trips", json=body())).json()["id"]
    await finished(c, trip_id)
    with psycopg.connect(ADMIN) as db:
        execution = str(db.execute("SELECT execution_id FROM trip.trips WHERE id=%s", (trip_id,)).fetchone()[0])
    async with httpx.AsyncClient(
        transport=world.router.apps["agent"], base_url="http://agent", headers={"Authorization": f"Bearer {TOKEN}"}
    ) as agent:
        trace = (await agent.get(f"/internal/v1/executions/{execution}")).json()
        assert {s["agent"] for s in trace["steps"]} >= {"travel_planner", "weather", "budget"}
        request = world.router.agent_calls[0]
        again = await agent.post(
            "/internal/v1/executions", content=request, headers={"content-type": "application/json"}
        )
        assert again.status_code == 200
        assert len((await agent.get(f"/internal/v1/executions/{execution}")).json()["steps"]) == len(trace["steps"])
        bad = await agent.get(f"/internal/v1/executions/{execution}", headers={"Authorization": "Bearer x"})
        assert bad.status_code == 401


def test_roles_de_base_de_datos_aislados():
    with psycopg.connect(url("agent").replace("+psycopg", "")) as db:
        with pytest.raises(psycopg.errors.InsufficientPrivilege):
            db.execute("SELECT * FROM trip.users")


def test_limitador_se_recupera():
    limiter = RateLimiter(1, 0)
    limiter.hit("a")
    limiter.check("a")
