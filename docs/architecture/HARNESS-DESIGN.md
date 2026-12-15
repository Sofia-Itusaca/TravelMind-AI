# Diseño del Agent Harness

**LangGraph decide qué paso sigue. El Harness decide si ese paso puede ejecutarse y bajo qué condiciones.**

El grafo nunca llama directamente al LLM ni a una herramienta: siempre pasa por el Harness.

## 1. Componentes

```mermaid
flowchart TB
    G[Nodo de LangGraph] --> R[AgentRunner]
    R --> AR[AgentRegistry]
    R --> CX[ExecutionContext]
    R --> PG[PolicyGuard]
    R --> LG[LLMGateway]
    R --> TE[ToolExecutor]
    TE --> TR[ToolRegistry]
    LG --> BT[BudgetTracker]
    LG --> AD[Adaptador LLM]
    TE --> TD[Travel Data Service]
    R --> TC[Tracer]
    TC --> DB[(agent.execution_steps)]
```

| Componente | Responsabilidad |
|---|---|
| `AgentRegistry` | Agentes disponibles: versión, instrucciones, esquema de salida, herramientas permitidas y límites |
| `ToolRegistry` | Herramientas disponibles: esquemas, tiempo límite y política de reintentos |
| `ExecutionContext` | Datos inmutables de la solicitud, `trace_id`, plazo final y consumo acumulado |
| `AgentRunner` | Ciclo modelo → herramienta → modelo, hasta obtener una salida válida o agotar límites |
| `PolicyGuard` | Comprueba permisos de herramientas, entradas y salidas |
| `LLMGateway` | Único punto con acceso a la clave del LLM; aplica límites y normaliza errores |
| `BudgetTracker` | Cuenta llamadas y tokens por ejecución y por día |
| `Tracer` | Registra cada paso sin secretos |

## 2. Ciclo de un agente

1. Obtener el agente del registro y comprobar el plazo restante.
2. Validar la entrada con su esquema.
3. Reservar presupuesto de tokens y llamar al LLM.
4. Si solicita una herramienta: comprobar que esté permitida, validar argumentos, ejecutarla y devolver el resultado.
5. Validar la salida. Si no cumple el esquema, pedir **una** corrección que incluya el error.
6. Registrar duración, consumo y resultado.

Una respuesta rechazada por el proveedor o cortada por longitud se trata como error, nunca como contenido.

## 3. Límites iniciales

| Límite | Valor |
|---|---|
| Duración total de la ejecución | 180 s |
| Una llamada al LLM | 90 s |
| Una llamada a herramienta | 10 s |
| Llamadas al LLM por ejecución | 10 |
| Llamadas a herramientas por agente | 3 |
| Tokens por ejecución (entrada + salida) | 80 000 |
| Tope diario global de tokens | Configurable; al alcanzarlo se rechazan planes nuevos |

Son valores de partida y se ajustarán con mediciones reales.

## 4. Errores y reintentos

| Error | Reintentos | Después |
|---|---|---|
| Conexión, HTTP 429 o 5xx del LLM | 1, con espera creciente | Error del agente |
| Tiempo agotado en el LLM | 0 | Error del agente |
| Conexión o 5xx de una herramienta | 2 | Error de herramienta, informado al agente |
| Entrada inválida o herramienta no permitida | 0 | Se informa al modelo y se registra |
| Salida con esquema inválido | 1 corrección | Error del agente |
| Límite de tokens o llamadas | 0 | Error de ejecución |

Se desactivan los reintentos automáticos del SDK para que no se multipliquen con los del Harness. Nunca se
reintenta si el plazo restante no alcanza.

## 5. Trazabilidad

Cada paso guarda: ejecución, agente, tipo (`LLM`, `TOOL`, `VALIDATION`), nombre, inicio, fin, estado, tokens,
modelo, versión de instrucciones y código de error. No se guardan los textos completos enviados al modelo ni su
razonamiento.

## 6. Secretos

- La clave del LLM solo existe en el Agent Service, como variable proveniente de un Secret.
- Solo `LLMGateway` la lee; no entra en el contexto, el estado del grafo ni las trazas.
- Los registros ocultan encabezados de autorización y patrones de claves.
