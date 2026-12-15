# Diseño de agentes

Cada agente tiene objetivo, instrucciones, herramientas permitidas y esquema de salida propios. Ninguno llama
directamente a otro: intercambian resultados mediante el estado del grafo ([ORCHESTRATION.md](ORCHESTRATION.md)).

## 1. Resumen

| | Travel Planner | Weather | Budget |
|---|---|---|---|
| Objetivo | Analizar, planificar y consolidar | Interpretar el clima | Evaluar el presupuesto |
| Herramientas | `get_destination_activities` | `get_weather` | `estimate_budget` |
| Llamadas LLM habituales | 2 | 1–2 | 1–2 |
| Esencial | Sí | No | El cálculo sí; las recomendaciones no |
| Salida | `TravelBrief`, `ItineraryDraft` | `WeatherAdvice` | `BudgetAdvice` |

## 2. Travel Planner Agent

Interviene en dos momentos:

1. **Análisis.** Convierte la solicitud en un `TravelBrief`: intereses priorizados, ritmo, restricciones que
   menciona la nota y consideraciones del destino, como la altitud.
2. **Itinerario.** Recibe el brief, el clima, el presupuesto y las actividades del catálogo. Devuelve un
   `ItineraryDraft` que solo contiene identificadores de actividades, franja horaria y justificación.

Reglas: una entrada por día, sin actividades repetidas, sin superar el importe de actividades y con actividades
bajo techo o flexibles en los días de lluvia probable.

## 3. Weather Agent

Solicita el clima con `get_weather` y produce recomendaciones de ropa, horarios y precauciones. Recibe la
cobertura (`COMPLETA`, `PARCIAL`, `SIN_PRONOSTICO`) calculada por código. Sin pronóstico, no puede describir el
clima esperado: solo indica cuándo volver a consultar.

## 4. Budget Agent

Usa `estimate_budget` para el escenario solicitado. Si está ajustado o excedido, puede volver a llamarla hasta
dos veces con otro estilo o menos días para proponer alternativas con cifras reales. Esa decisión la toma el
agente, y es lo que lo distingue de una simple función de cálculo.

El grafo calcula siempre el escenario solicitado antes de llamar al LLM. Así, el desglose existe aunque el
modelo falle.

## 5. Herramientas

| Herramienta | Entrada | Salida | Servicio |
|---|---|---|---|
| `get_destination_activities` | — | Actividades con id, categoría, duración, costo, exterior o interior, esfuerzo | Travel Data |
| `get_weather` | — | Condiciones actuales, días con pronóstico, fechas sin datos | Travel Data |
| `estimate_budget` | `style`, `days` | Desglose, total, estado y fecha de tarifas | Travel Data |

El destino, los viajeros y las fechas **no son parámetros del modelo**: el Harness los toma del contexto. Así, una
instrucción maliciosa no puede desviar la consulta. Todas las herramientas son de solo lectura.

## 6. Salidas

```json
{
  "TravelBrief": {
    "priorities": ["historia", "gastronomia"],
    "pace": "moderado",
    "constraints": ["evitar caminatas largas"],
    "destination_notes": ["altitud: primer día suave"]
  },
  "WeatherAdvice": {
    "summary": "texto",
    "recommendations": [{"text": "texto", "reason": "texto", "dates": ["2026-12-20"]}]
  },
  "BudgetAdvice": {
    "summary": "texto",
    "recommendations": [{"text": "texto", "reason": "texto"}],
    "alternatives": [{"estimate_id": "est_2", "reason": "texto"}]
  },
  "ItineraryDraft": {
    "overview": "texto",
    "days": [{
      "day": 1,
      "theme": "texto",
      "activities": [{"activity_id": "cus-001", "slot": "MANANA", "reason": "texto"}],
      "tip": "texto"
    }]
  }
}
```

Las alternativas citan un `estimate_id` devuelto por la herramienta; nunca contienen importes escritos por el
modelo. Nombres, costos y fechas se completan después desde el catálogo.

Se usarán salidas estructuradas del proveedor, y además cada respuesta se valida con Pydantic. No se usará la
opción de forzar una herramienta (`tool_choice`), que los modelos Claude actuales rechazan.

## 7. Instrucciones

- Se guardan en archivos versionados; cada ejecución registra la versión usada.
- Los datos del usuario y de las herramientas se entregan como datos delimitados, separados de las instrucciones.
- Idioma de salida: español claro, sin promesas sobre precios, disponibilidad ni seguridad.
