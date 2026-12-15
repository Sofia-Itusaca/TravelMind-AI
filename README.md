# TravelMind AI

Planificador de viajes por el Perú. Indicas origen, destino, fechas, presupuesto y preferencias, y tres agentes
coordinados con LangGraph preparan un itinerario con el clima previsto y el costo estimado.

![Plan de viaje a Cusco](docs/images/plan.png)

Proyecto académico. Qué es real y qué no:

| Dato | Origen |
|---|---|
| Clima | Real, de [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Sin pronóstico para la fecha, se dice; no se inventa |
| Presupuesto | Calculado por código con tarifas que son **supuestos del proyecto**, no precios de mercado |
| Textos y selección de actividades | **Modelo simulado** por defecto, señalado en cada plan. Admite Claude API con una clave |

## Uso

Requisitos: Docker Desktop abierto y Node 20 o superior. La primera vez, en la carpeta del proyecto: `npm link`.

| Comando | Qué hace |
|---|---|
| `travelmind start` | Enciende la aplicación en http://localhost:8080 |
| `travelmind stop` | La apaga y conserva los datos |
| `travelmind status` | Muestra el estado |
| `travelmind logs [servicio]` | Muestra los registros |
| `travelmind k3s start` / `stop` | Lo mismo en un Kubernetes local, en http://localhost:8090 (requiere k3d y kubectl) |
| `travelmind cloud start` | Crea la infraestructura en AWS y devuelve la URL. **Genera costo: unos 0,23 USD por hora** |
| `travelmind cloud status` / `logs` | Estado, costo aproximado y registros en AWS |
| `travelmind cloud stop` | Respalda la base y elimina todo lo que se cobra por hora |

Antes del primer `cloud start`, sigue [la guía de AWS](docs/deployment/AWS.md).

## Usar un LLM real

En `.env`, define `LLM_PROVIDER=anthropic` y `LLM_API_KEY`, y vuelve a ejecutar `travelmind start`. Cada plan consume
saldo; `LLM_DAILY_TOKEN_LIMIT` fija el tope diario. El adaptador está probado con respuestas simuladas, **todavía no
contra la API real**.

## Arquitectura

```mermaid
flowchart LR
    N[Navegador] --> F[Frontend<br>React y Nginx]
    F --> T[Trip Service<br>cuentas, viajes, historial]
    T --> A[Agent Service<br>LangGraph y Harness]
    T --> D[Travel Data Service<br>catálogo, clima, presupuesto]
    A --> D
    A -.-> L[LLM simulado o Claude]
    D --> O[Open-Meteo]
    T --> P[(PostgreSQL)]
    A --> P
```

| Carpeta | Contenido |
|---|---|
| `frontend/` | React, Vite y Tailwind |
| `services/` | Tres servicios FastAPI y código común |
| `deploy/k8s/` | Manifiestos Kustomize: base, K3s local y EKS |
| `deploy/aws/` | Plantillas de CloudFormation |
| `cli/` | Comando `travelmind` |
| `tests/` | E2E, contratos y rendimiento |
| `docs/` | Requisitos, arquitectura, decisiones, QA y seguridad |

## Pruebas

```bash
sh services/test.sh                          # backend, con PostgreSQL temporal
cd frontend && npm ci && npx vitest run      # componentes
npm test                                     # comandos de la nube, con AWS simulado
sh tests/contract/run.sh                     # contratos OpenAPI (con la aplicación encendida)
cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test
```

Resultados: [informe de QA](docs/testing/QA-REPORT.md) e [informe de seguridad](docs/security/SECURITY-REPORT.md).
Documentación: [especificación](docs/requirements/SPEC.md), [arquitectura](docs/architecture/ARCHITECTURE.md),
[decisiones](docs/architecture/ADR) y [despliegue](docs/deployment/DEPLOYMENT-PLAN.md).
