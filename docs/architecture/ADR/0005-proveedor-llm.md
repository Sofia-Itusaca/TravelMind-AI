# ADR-0005: Proveedor LLM intercambiable

Estado: aceptado · 2026-12-15

**Contexto.** La especificación no indica proveedor. Su uso tiene costo y requiere una clave propia.

**Decisión.** Un puerto `LLMClient` con dos adaptadores: Claude API mediante el SDK oficial, y uno simulado
para pruebas. El modelo se define por configuración.

**Costo por plan.** Cálculo con un supuesto de 15 000 tokens de entrada y 10 000 de salida, sin medir todavía:

| Modelo | Entrada / salida por millón | Por plan | 200 planes |
|---|---|---|---|
| `claude-opus-5-5` | 4 / 20 USD | 0,26 USD | 52 USD |
| `claude-sonnet-5-5` | 2 / 10 USD | 0,13 USD | 26 USD |
| `claude-haiku-5-5` | 0,10 / 0,50 USD | 0,0065 USD | 1,30 USD |

Precios de referencia de noviembre de 2026; deben confirmarse antes de contratar. La API se paga aparte: la
suscripción Claude Pro no la incluye.

**Punto de partida.** `claude-opus-5-5` por calidad. La decisión corresponde al equipo: si el costo es prioritario,
se compara con los otros dos usando las 12 solicitudes de evaluación y se elige el más económico que cumpla.

**Alternativas.** Amazon Bedrock concentraría el gasto en AWS, pero no está comprobado que el plan gratuito y sus
créditos lo cubran. Otros proveedores requerirían un adaptador adicional.

**Consecuencias.** Se puede desarrollar y probar casi todo sin clave ni gasto.
