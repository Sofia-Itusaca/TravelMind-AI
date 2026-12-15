# ADR-0003: Cifras calculadas por código

Estado: aceptado · 2026-12-15

**Contexto.** Un LLM puede equivocarse en cálculos o inventar precios y lugares.

**Decisión.** El presupuesto y la cobertura del clima se calculan en Travel Data Service. El LLM elige actividades por
identificador y redacta justificaciones; no produce importes.

**Alternativas.** Pedir al LLM el plan completo: menos código, pero sin garantías ni resultados repetibles.

**Consecuencias.** Es necesario mantener un catálogo con tarifas y actividades, y los planes se limitan a él.
