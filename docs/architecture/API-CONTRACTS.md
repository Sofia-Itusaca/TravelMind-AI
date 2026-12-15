# Contratos API

FastAPI generará el OpenAPI definitivo y se exportará a `contracts/`. Este documento fija el diseño inicial.

## 1. Trip Service (público, `/api/v1`)

| Método y ruta | Uso | Respuestas |
|---|---|---|
| `POST /auth/register` | Crear cuenta | 201, 409, 422, 429 |
| `POST /auth/login` | Iniciar sesión | 200 + cookie, 401, 429 |
| `POST /auth/logout` | Cerrar sesión | 204 |
| `GET /auth/me` | Usuario actual | 200, 401 |
| `GET /destinations` | Destinos para el formulario | 200, 503 |
| `POST /trips` | Solicitar un plan | 202, 401, 422, 429, 503 |
| `GET /trips?page=1&size=10` | Historial propio | 200, 401 |
| `GET /trips/{id}` | Estado o detalle | 200, 401, 404 |
| `POST /trips/{id}/retry` | Reintentar un plan fallido | 202, 401, 404, 409, 429 |

### Solicitud

```json
{
  "destination": "cusco",
  "start_date": "2026-12-20",
  "end_date": "2026-12-23",
  "budget_pen": "2500.00",
  "travelers": 2,
  "style": "estandar",
  "interests": ["historia", "gastronomia"],
  "note": "Preferimos evitar caminatas largas"
}
```

Intereses: `historia`, `naturaleza`, `aventura`, `gastronomia`, `cultura`, `relajacion`. Se rechazan campos
desconocidos. Los importes viajan como texto decimal para no perder precisión.

### Plan terminado (estructura abreviada)

```json
{
  "id": "uuid",
  "status": "COMPLETADO",
  "request": {},
  "plan": {
    "overview": "texto",
    "weather": {
      "coverage": "COMPLETA",
      "fetched_at": "fecha y hora",
      "current": {},
      "days": [],
      "missing_dates": [],
      "recommendations": []
    },
    "budget": {
      "is_estimate": true,
      "rates_as_of": "fecha",
      "categories": {"transport": "0.00", "lodging": "0.00", "food": "0.00", "activities": "0.00"},
      "total": "0.00",
      "available": "2500.00",
      "status": "DENTRO",
      "alternatives": [],
      "recommendations": []
    },
    "itinerary": [{"day": 1, "date": "2026-12-20", "theme": "texto", "activities": [], "tip": "texto"}]
  },
  "warnings": [{"code": "WEATHER_UNAVAILABLE", "message": "texto"}]
}
```

## 2. Agent Service (interno, `/internal/v1`)

| Método y ruta | Uso | Respuestas |
|---|---|---|
| `POST /executions` | Ejecutar el grafo; responde al terminar | 200, 409, 422, 429, 502, 504 |
| `GET /executions/{id}` | Estado, pasos y consumo | 200, 404 |

Recibe `execution_id` y los datos del viaje, sin correo ni identificador de usuario. Un `execution_id` repetido
devuelve el resultado de su estado actual y no inicia otra ejecución: 409 si continúa en curso.

## 3. Travel Data Service (interno, `/internal/v1`)

| Método y ruta | Uso | Respuestas |
|---|---|---|
| `GET /destinations` | Catálogo resumido | 200 |
| `GET /destinations/{slug}` | Detalle y actividades | 200, 404 |
| `GET /weather?destination=&start=&end=` | Condiciones, pronóstico y cobertura | 200, 404, 422, 502 |
| `POST /budget/estimate` | Cálculo determinista | 200, 404, 422 |

### Integración con Open-Meteo

`GET https://api.open-meteo.com/v1/forecast`, comprobado el 2026-12-15:

- `current`: `temperature_2m`, `relative_humidity_2m`, `precipitation`, `weather_code`, `wind_speed_10m`.
- `daily`: `weather_code`, `temperature_2m_max`, `temperature_2m_min`, `precipitation_sum`, `precipitation_probability_max`.
- `timezone=America/Lima`.
- `forecast_days=16` funciona; `17` devuelve HTTP 400. Una fecha fuera de rango también devuelve 400.

El servicio calcula primero qué fechas están disponibles y solo solicita esas. Guarda cada respuesta en memoria
durante 30 minutos.

## 4. Convenciones

- **Errores:** `application/problem+json`, con `type`, `title`, `status`, `code`, `trace_id` y, en 422, `errors` por campo.
- **Sesión:** cookie `HttpOnly`, `Secure` y `SameSite=Lax`. `Secure` solo se desactiva en desarrollo local.
- **Entre servicios:** encabezado `Authorization` con un token interno y `X-Trace-Id`.
- **Salud, en los tres servicios:** `GET /health/live` y `GET /health/ready`, sin exposición pública.
