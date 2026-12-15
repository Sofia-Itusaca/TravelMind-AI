# ADR-0002: Generación asíncrona con consulta periódica

Estado: aceptado · 2026-12-15

**Contexto.** Un plan puede tardar hasta 180 s, demasiado para una petición del navegador.

**Decisión.** `POST /trips` responde 202. Trip Service continúa en una tarea en segundo plano y la interfaz consulta
el estado cada 2 s.

**Alternativas.** Una cola (Redis, SQS) resiste mejor los reinicios, pero suma infraestructura. SSE o WebSocket dan
progreso inmediato, con más complejidad en el balanceador.

**Consecuencias.** Un reinicio pierde las generaciones en curso. Se detectan a los 5 minutos y pueden reintentarse.
Si el volumen creciera, se reconsideraría la cola.
