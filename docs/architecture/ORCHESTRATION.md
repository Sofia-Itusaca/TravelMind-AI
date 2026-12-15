# Orquestación con LangGraph

## 1. Grafo

```mermaid
flowchart TB
    S([Inicio]) --> V[validate_request]
    V --> A[planner_analyze]
    A --> W[weather_agent]
    A --> B[budget_agent]
    W --> I[planner_itinerary]
    B --> I
    I --> C{validate_result}
    C -->|válido| K[consolidate]
    C -->|inválido y sin corregir| I
    C -->|inválido tras corregir| X[fail]
    V -->|datos inválidos| X
    B -->|sin cálculo| X
    K --> E([Fin])
    X --> E
```

`weather_agent` y `budget_agent` no dependen entre sí, por lo que se ejecutan en paralelo.
`planner_itinerary` espera a ambos. La rama de falla del presupuesto se evalúa después de esa unión.

## 2. Correspondencia con el flujo solicitado

| Paso solicitado | Dónde ocurre |
|---|---|
| 1. Recibir la solicitud | Trip Service; luego `POST /internal/v1/executions` |
| 2. Validar los datos | Trip Service y `validate_request` |
| 3. Identificar destino y preferencias | `planner_analyze` |
| 4. Consultas meteorológicas | `weather_agent` |
| 5. Estimaciones presupuestarias | `budget_agent` |
| 6. Generar itinerario | `planner_itinerary` |
| 7. Validar los resultados | `validate_result` |
| 8. Consolidar la respuesta | `consolidate` |
| 9. Guardar el resultado | Trip Service, al recibir la respuesta |

El guardado queda fuera del grafo para que solo el Trip Service escriba viajes y no exista una dependencia
circular entre servicios.

## 3. Estado compartido

| Campo | Escribe | Combinación en paralelo |
|---|---|---|
| `request` | Inicio | Inmutable |
| `brief` | `planner_analyze` | — |
| `weather`, `weather_advice` | `weather_agent` | — |
| `estimates`, `budget_advice` | `budget_agent` | — |
| `itinerary` | `planner_itinerary` | — |
| `violations`, `repair_count` | `validate_result` | — |
| `warnings` | Cualquiera | Se acumulan |
| `result` o `error` | `consolidate` o `fail` | — |

Los nodos en paralelo escriben campos distintos. `warnings` es el único compartido y usa un reductor que concatena.

## 4. Validación del resultado

`validate_result` es código, no un LLM. Comprueba:

- N días, numerados del 1 al N.
- Actividades existentes en el catálogo, sin repetir.
- Costo de actividades × viajeros dentro del importe estimado (RN-08).
- Duración total de cada día de 10 horas como máximo.
- Recomendaciones con justificación.
- Alternativas que citan estimaciones existentes.

Si algo falla, el planificador recibe la lista de incumplimientos y tiene **una** oportunidad de corregir.

## 5. Estados del viaje

```mermaid
stateDiagram-v2
    [*] --> EN_PROCESO
    EN_PROCESO --> COMPLETADO
    EN_PROCESO --> COMPLETADO_CON_ADVERTENCIAS
    EN_PROCESO --> FALLIDO
    FALLIDO --> EN_PROCESO: reintentar
    COMPLETADO --> [*]
    COMPLETADO_CON_ADVERTENCIAS --> [*]
```

## 6. Persistencia del grafo

No se usarán checkpoints de LangGraph. Una ejecución dura como máximo 3 minutos y repetirla es más simple que
reanudarla. Cada intento tiene un `execution_id` único: repetir la misma petición no crea otra ejecución.
