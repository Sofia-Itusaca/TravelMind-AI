# ADR-0001: Tres servicios de backend

Estado: aceptado · 2026-12-15

**Contexto.** El proyecto exige microservicios y evitar complejidad innecesaria.

**Decisión.** Trip, Agent y Travel Data Service, más un contenedor de frontend. Comunicación REST directa.

**Motivo.** Tienen motivos de cambio y cargas distintas: datos del usuario, ejecución lenta con LLM e integración de
datos de viaje.

**Alternativas.** Un monolito modular sería más simple, pero no cumple lo solicitado. Un servicio de autenticación
aparte o un API gateway añadirían despliegues sin resolver un problema actual.

**Consecuencias.** Hay fallas de red que manejar y contratos que mantener.
