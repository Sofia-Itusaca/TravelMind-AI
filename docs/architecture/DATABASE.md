# Modelo de datos

Una instancia de PostgreSQL con dos esquemas. Cada servicio usa un usuario que solo accede al suyo, y no hay claves
foráneas entre esquemas.

```mermaid
erDiagram
    USERS ||--o{ SESSIONS : abre
    USERS ||--o{ TRIPS : solicita
    TRIPS ||--o| TRIP_PLANS : produce
    EXECUTIONS ||--o{ EXECUTION_STEPS : registra
    USERS {
        uuid id PK
        text email UK
        text password_hash
        timestamptz created_at
    }
    SESSIONS {
        bytea token_hash PK
        uuid user_id FK
        timestamptz expires_at
    }
    TRIPS {
        uuid id PK
        uuid user_id FK
        text destination_slug
        text destination_name
        date start_date
        date end_date
        numeric budget_pen
        smallint travelers
        text style
        jsonb interests
        text note
        text status
        smallint attempts
        uuid execution_id
        text error_code
        timestamptz created_at
        timestamptz updated_at
    }
    TRIP_PLANS {
        uuid trip_id PK
        jsonb content
        numeric estimated_total_pen
        text budget_status
        text weather_coverage
        smallint schema_version
        timestamptz created_at
    }
    EXECUTIONS {
        uuid id PK
        text trace_id
        text status
        text model
        integer input_tokens
        integer output_tokens
        timestamptz started_at
        timestamptz finished_at
    }
    EXECUTION_STEPS {
        bigint id PK
        uuid execution_id FK
        text agent
        text kind
        text name
        text status
        text error_code
        integer duration_ms
        timestamptz started_at
    }
```

`USERS`, `SESSIONS`, `TRIPS` y `TRIP_PLANS` pertenecen al esquema `trip`; `EXECUTIONS` y `EXECUTION_STEPS`, al
esquema `agent`.

## Decisiones

- **El plan se guarda como documento JSONB.** Se crea una sola vez y siempre se lee completo. Los campos que se
  muestran en el listado se guardan además como columnas.
- **`schema_version`** permite leer planes antiguos si cambia el formato.
- **Las sesiones guardan solo el hash del token**, de modo que una copia de la base no permite suplantar a nadie.
- **La cuota diaria** se registra en `trip.daily_usage (user_id, day, count)`, con incremento atómico para resistir
  solicitudes simultáneas.
- **El catálogo y las tarifas** son archivos JSON versionados del Travel Data Service: son pocos, cambian con el
  código y se revisan en Git.

## Restricciones e índices

| Tabla | Restricción o índice |
|---|---|
| `users` | Correo único, normalizado a minúsculas |
| `trips` | `CHECK` de fechas, viajeros 1–10, presupuesto y estados válidos |
| `trips` | Índice `(user_id, created_at DESC)` para el historial |
| `trips` | Índice parcial de los que están `EN_PROCESO`, para detectar planes abandonados |
| `execution_steps` | Índice `(execution_id, started_at)` |

## Formato de los archivos

```json
{
  "slug": "cusco",
  "name": "Cusco",
  "region": "Cusco",
  "latitude": -13.532,
  "longitude": -71.9675,
  "altitude_m": 3399,
  "rates": {
    "as_of": "AAAA-MM-DD",
    "sources": ["por investigar"],
    "styles": {"economico": {}, "estandar": {}, "confort": {}}
  },
  "activities": []
}
```

Los valores de tarifas no se incluyen aquí porque aún no se han investigado.

## Migraciones

Alembic, con un historial por servicio. Se ejecutan como paso previo al despliegue, no al arrancar cada pod.
