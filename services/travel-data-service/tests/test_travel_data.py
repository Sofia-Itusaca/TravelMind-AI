import json
from datetime import date, timedelta
from decimal import Decimal

import httpx
import pytest
from fastapi.testclient import TestClient
from travel_data.domain import BudgetRequest, Catalog, budget_status, estimate
from travel_data.main import Settings, build_app

TODAY = date(2026, 12, 15)
AUTH = {"Authorization": "Bearer prueba"}


def open_meteo(request: httpx.Request) -> httpx.Response:
    assert request.url.params["forecast_days"] == "16"
    days = [(TODAY + timedelta(days=i)).isoformat() for i in range(16)]
    return httpx.Response(200, json={
        "current": {"time": "2026-12-15T13:30", "temperature_2m": 21.6, "relative_humidity_2m": 37,
                    "precipitation": 0.03, "weather_code": 51, "wind_speed_10m": 8.9},
        "daily": {"time": days, "weather_code": [51] * 16, "temperature_2m_max": [22.0] * 16,
                  "temperature_2m_min": [8.4] * 16, "precipitation_sum": [0.9] * 16,
                  "precipitation_probability_max": [47] * 16},
    })  # fmt: skip


@pytest.fixture
def make_client():
    clients = []

    def make(handler=open_meteo):
        client = TestClient(build_app(Settings(internal_api_token="prueba"), httpx.MockTransport(handler)))
        client.__enter__()
        client.headers.update(AUTH)
        clients.append(client)
        return client

    yield make
    for c in clients:
        c.__exit__(None, None, None)


def req(**kw):
    base = dict(origin="lima", destination="cusco", style="estandar", days=4, travelers=2, available_pen="2500")
    return BudgetRequest(**(base | kw))


def test_catalogo_consistente():
    c = Catalog()
    destinos = [p for p in c.places.values() if p.is_destination]
    assert len(destinos) == 12
    categorias = {"historia", "naturaleza", "aventura", "gastronomia", "cultura", "relajacion"}
    for d in destinos:
        acts = c.activities[d.slug]
        assert len(acts) >= 8, d.slug
        assert len({a.name for a in acts}) == len(acts)
        assert {a.category for a in acts} <= categorias
        assert -18.4 < d.latitude < 0 and -81.4 < d.longitude < -68.6
        assert all(0 < a.hours <= 10 and a.cost_pen >= 0 for a in acts)


def test_total_es_la_suma_y_es_repetible():  # CA-04.1, CA-04.2
    c = Catalog()
    a, b = estimate(c, req()), estimate(c, req())
    assert a == b
    assert a.total == sum(a.categories.model_dump().values())
    one_way = Decimal(20) + Decimal("0.14") * a.distance_km
    assert 560 < a.distance_km < 590
    assert a.categories.transport == one_way * 4 + 23 * 8
    assert a.categories.lodging == Decimal("172.50") * 3
    assert a.categories.food == Decimal("74.75") * 8


@pytest.mark.parametrize(
    "total,esperado", [("90", "DENTRO"), ("90.01", "AJUSTADO"), ("100", "AJUSTADO"), ("100.01", "EXCEDIDO")]
)
def test_umbrales(total, esperado):  # CA-04.3
    assert budget_status(Decimal(total), Decimal(100)) == esperado


def test_un_dia_sin_alojamiento_y_habitaciones_impares():
    c = Catalog()
    assert estimate(c, req(days=1)).categories.lodging == 0
    tres, cuatro = estimate(c, req(travelers=3)), estimate(c, req(travelers=4))
    assert tres.categories.lodging == cuatro.categories.lodging


def test_iquitos_siempre_es_aereo():
    c = Catalog()
    assert estimate(c, req(destination="iquitos", style="economico")).transport_mode == "aereo"
    assert estimate(c, req(style="economico")).transport_mode == "terrestre"


@pytest.mark.parametrize(
    "desde,hasta,cobertura,con,sin",
    [
        (0, 3, "COMPLETA", 4, 0),
        (15, 15, "COMPLETA", 1, 0),
        (13, 18, "PARCIAL", 3, 3),
        (60, 63, "SIN_PRONOSTICO", 0, 4),
    ],
)
def test_cobertura(make_client, desde, hasta, cobertura, con, sin):  # CA-03.1 a CA-03.3
    params = {
        "destination": "cusco",
        "start": TODAY + timedelta(days=desde),
        "end": TODAY + timedelta(days=hasta),
    }
    body = make_client().get("/internal/v1/weather", params=params).json()
    assert (body["coverage"], len(body["days"]), len(body["missing_dates"])) == (cobertura, con, sin)
    assert body["source"] == "Open-Meteo"


@pytest.mark.parametrize("caso", ["500", "error", "texto"])
def test_open_meteo_caido(make_client, caso):
    respuesta = {
        "500": httpx.Response(500),
        "error": httpx.Response(200, json={"error": True}),
        "texto": httpx.Response(200, text="no es json"),
    }[caso]
    params = {"destination": "cusco", "start": "2026-12-15", "end": "2026-12-16"}
    r = make_client(lambda _: respuesta).get("/internal/v1/weather", params=params)
    assert r.status_code == 502 and r.json()["code"] == "WEATHER_UNAVAILABLE"


def test_cache_evita_llamadas(make_client):
    llamadas = []

    def handler(request):
        llamadas.append(1)
        return open_meteo(request)

    c = make_client(handler)
    for _ in range(3):
        c.get(
            "/internal/v1/weather",
            params={"destination": "cusco", "start": "2026-12-15", "end": "2026-12-16"},
        )
    assert len(llamadas) == 1


def test_exige_token_y_valida(make_client):
    c = make_client()
    assert c.get("/internal/v1/destinations", headers={"Authorization": "Bearer otro"}).status_code == 401
    assert c.get("/internal/v1/destinations/paris").status_code == 404
    assert c.get("/internal/v1/destinations/lima").status_code == 404
    body = json.loads(req().model_dump_json())
    assert c.post("/internal/v1/budget/estimate", json=body).status_code == 200
    assert c.post("/internal/v1/budget/estimate", json=body | {"days": 15}).status_code == 422
    assert c.post("/internal/v1/budget/estimate", json=body | {"extra": 1}).status_code == 422
    assert c.post("/internal/v1/budget/estimate", json=body | {"origin": "cusco"}).status_code == 422


@pytest.mark.live
def test_open_meteo_real():
    with TestClient(build_app(Settings(internal_api_token="prueba"))) as c:
        hoy = date.today()
        params = {"destination": "cusco", "start": hoy, "end": hoy + timedelta(days=2)}
        r = c.get("/internal/v1/weather", headers=AUTH, params=params)
        assert r.status_code == 200, r.text
        assert len(r.json()["days"]) >= 2


def test_cuerpo_con_bytes_invalidos_es_error_de_validacion(make_client):
    """Regresión: devolvía un 400 en inglés que el contrato no documenta (hallado con Schemathesis)."""
    r = make_client().post(
        "/internal/v1/budget/estimate", content=b"\xff", headers={"Content-Type": "application/json"}
    )
    assert (r.status_code, r.json()["code"]) == (422, "VALIDATION_ERROR")
