# Arquitectura

Estado: aprobada e implementada. Las decisiones se justifican en [ADR/](ADR/).

## 1. Principios

1. **El código calcula; el LLM interpreta.** Importes, fechas y clima provienen de código o de Open-Meteo.
2. **Tres servicios, una responsabilidad cada uno.** No hay cola de mensajes, API gateway ni service mesh.
3. **Solo el frontend es accesible desde fuera.** Los servicios de agentes y datos son internos.
4. **La IA puede fallar.** Cada falla tiene un resultado definido para el usuario.

## 2. Componentes

```mermaid
flowchart LR
    U[Navegador] -->|HTTPS| F[Frontend<br/>React + Nginx]
    F -->|/api| T[Trip Service<br/>FastAPI]
    T -->|REST interno| A[Agent Service<br/>FastAPI + LangGraph + Harness]
    T -->|REST interno| D[Travel Data Service<br/>FastAPI]
    A -->|REST interno| D
    T --> P[(PostgreSQL<br/>esquema trip)]
    A --> Q[(PostgreSQL<br/>esquema agent)]
    D --> C[/Catálogo y tarifas<br/>archivos versionados/]
    D -->|HTTPS| O[Open-Meteo]
    A -->|HTTPS| L[Proveedor LLM]
```

Los dos esquemas comparten una instancia de PostgreSQL, con un usuario de base de datos por servicio.

| Componente | Es responsable de | No hace |
|---|---|---|
| Frontend | Interfaz y reenvío de `/api` al Trip Service | Reglas de negocio |
| Trip Service | Cuentas, sesiones, solicitudes, itinerarios, historial y cuota diaria | Llamar al LLM o a Open-Meteo |
| Agent Service | Agentes, grafo, Harness, trazas y consumo del LLM | Conocer usuarios o guardar viajes |
| Travel Data Service | Catálogo, coordenadas, clima y cálculo de presupuesto | Guardar estado persistente |

## 3. Secuencia de una solicitud

```mermaid
sequenceDiagram
    actor V as Viajero
    participant T as Trip Service
    participant A as Agent Service
    participant D as Travel Data
    participant L as LLM
    V->>T: POST /api/v1/trips
    T->>D: Verificar destino
    T->>T: Guardar EN_PROCESO
    T-->>V: 202 + id
    T->>A: POST /internal/v1/executions
    A->>L: Planner analiza
    par Clima
        A->>D: GET weather
        A->>L: Weather interpreta
    and Presupuesto
        A->>D: POST budget/estimate
        A->>L: Budget recomienda
    end
    A->>L: Planner crea el itinerario
    A->>A: Validar y consolidar
    A-->>T: Resultado
    T->>T: Guardar plan
    loop Cada 2 s
        V->>T: GET /api/v1/trips/{id}
        T-->>V: Estado o plan
    end
```

## 4. Tecnologías

| Capa | Elección | Motivo |
|---|---|---|
| Interfaz | React, Vite, Tailwind CSS, TypeScript | Requeridas; TypeScript permite generar tipos desde OpenAPI |
| Servicios | Python 3.13, FastAPI, Pydantic | Requeridas; OpenAPI y validación incluidas |
| Agentes | LangGraph y SDK oficial del proveedor | Evita una capa de abstracción adicional |
| Datos | PostgreSQL 17, SQLAlchemy, Alembic | Requerida; migraciones versionadas |
| HTTP | HTTPX | Cliente asíncrono con límites de tiempo |
| Pruebas | Pytest, Vitest, Schemathesis, Playwright | Ver [estrategia QA](../testing/QA-STRATEGY.md) |

Versiones publicadas a la fecha: LangGraph 1.3.3, FastAPI 0.168.1, Pydantic 2.14.4, SQLAlchemy 2.1.10. Se fijarán
con un archivo de bloqueo al iniciar la implementación.

## 5. Patrones de diseño

| Patrón | Dónde | Para qué |
|---|---|---|
| Puertos y adaptadores | Los tres servicios | Probar sin LLM, red ni base de datos reales |
| Repository | Trip y Agent Service | Aislar el acceso a datos |
| Adapter | Cliente LLM y Open-Meteo | Cambiar de proveedor sin tocar agentes |
| Strategy | Tarifas por estilo de viaje | Añadir estilos sin condicionales dispersos |
| Registry | Harness | Autorizar agentes y herramientas de forma explícita |
| State | Estados del viaje | Impedir transiciones inválidas |

## 6. Estructura del repositorio

```text
frontend/
services/
  trip-service/          app/{api,domain,adapters}, migrations/, tests/
  agent-service/         app/{api,agents,graph,harness,adapters}, migrations/, tests/
  travel-data-service/   app/{api,domain,adapters,data}, tests/
tests/e2e/               Playwright
contracts/               OpenAPI exportado
deploy/k8s/              base/, overlays/local/, overlays/eks/
docs/
compose.yaml
```

## 7. Fallas previstas

| Falla | Resultado |
|---|---|
| Open-Meteo no responde | Plan con advertencia y sin clima |
| Falla la interpretación de Weather o Budget Agent | Se muestran los datos calculados, sin recomendaciones, con advertencia |
| Falla el cálculo de presupuesto | Plan fallido: el itinerario depende de él |
| Falla el Travel Planner | Plan fallido, reintentable |
| Trip Service se reinicia durante una generación | Un proceso periódico marca como fallidos los planes sin resultado tras 5 minutos |
| PostgreSQL no disponible | HTTP 503; la sonda de disponibilidad retira el pod |

## 8. Trazabilidad

Trip Service crea un `trace_id` por solicitud y lo envía en `X-Trace-Id`. Los registros son JSON en la salida
estándar, sin notas del usuario, contraseñas, cookies ni claves.
