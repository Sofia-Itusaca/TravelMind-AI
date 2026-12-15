# ADR-0004: LangGraph para coordinar y Harness propio para controlar

Estado: aceptado · 2026-12-15

**Contexto.** Se requieren ambos, con responsabilidades separadas.

**Decisión.** LangGraph define nodos, dependencias y paralelismo. El Harness es código propio y pequeño que envuelve
toda llamada al LLM y a las herramientas.

**Alternativas.** Los agentes prefabricados de LangChain reducen código, pero ocultan justamente los límites, los
permisos y las trazas que se quieren demostrar.

**Consecuencias.** Más código propio que probar, a cambio de control completo y pruebas sin LLM real.
