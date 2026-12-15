# ADR-0007: Cuentas de usuario básicas

Estado: aceptado · 2026-12-15

**Contexto.** RF-05 pide un historial y la sección de seguridad pide revisar autenticación y autorización, pero ningún
requisito define usuarios.

**Decisión.** Registro con correo y contraseña, y sesiones guardadas en base de datos mediante cookie. Un
solo rol. Dentro del Trip Service, sin un servicio nuevo.

**Motivo.** Sin identidad, el historial sería público y cualquiera podría consumir el saldo del LLM.

**Alternativas.** Historial anónimo por navegador: más simple, pero se pierde al cambiar de equipo y deja sin
contenido la revisión de autorización. Amazon Cognito: más completo, pero complica el desarrollo local.

**Consecuencias.** Sin verificación de correo ni recuperación de contraseña en esta versión.
