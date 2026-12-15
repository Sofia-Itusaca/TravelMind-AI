# Flujo de trabajo del proyecto

La usuaria o usuario entrega una lista de funcionalidades. Claude la convierte en una aplicación
funcional, probada, documentada, segura y desplegada en AWS EKS, con una URL verificada.

## Estado actual

Proyecto: **TravelMind AI**. Fases 1 a 8 terminadas y probadas en local (Compose y K3s); ver `docs/testing/QA-REPORT.md`
y `docs/security/SECURITY-REPORT.md`. Uso y estructura: `README.md`.

Pendiente: fase 9 (AWS). Falta que la usuaria cree su usuario IAM e inicie sesión (`docs/deployment/AWS.md`); después,
`travelmind cloud start`, pruebas E2E contra la URL y prueba real de `cloud stop`. Publicar en
`https://github.com/Sofia-Itusaca/TravelMind-AI.git` está autorizado, con las pruebas en verde.

Para cambios: `sh services/test.sh`, `npm test`, Vitest y E2E. El LLM por defecto es simulado y siempre debe
señalarse; las tarifas son supuestos, nunca presentarlas como precios reales.

El proyecto debe aplicar, cuando corresponda, lo visto en clases: ingeniería de requisitos, arquitectura,
patrones de diseño, Docker, Kubernetes, AWS EKS, QA, pruebas E2E y pentesting.

## Requiere autorización expresa, siempre

- Crear infraestructura de pago o cualquier operación que genere costos en AWS. Antes, presentar el costo estimado.
- Publicar en GitHub (push, crear repositorios) mientras no se haya autorizado para este proyecto.
- Modificar o eliminar recursos de otros proyectos, o cualquier operación destructiva.

Las operaciones locales y reversibles no necesitan confirmación.

## Reglas permanentes

- No inventar resultados ni ocultar errores. Una prueba solo está aprobada si se ejecutó.
- Ninguna fase termina sin evidencia verificable (salida de comandos, informes, capturas).
- No implementar funcionalidades ambiguas sin documentar antes la decisión y sus supuestos.
- No exponer secretos: ni en el código, ni en Git, ni en registros, ni en el chat.
- No utilizar credenciales ajenas. Única cuenta de GitHub autorizada: `Sofia-Itusaca`.
- Pruebas de seguridad solo sobre sistemas propios o autorizados, sin explotación destructiva.

## Fases

| # | Fase | Entregables | Termina cuando |
|---|---|---|---|
| 1 | Análisis | `SPEC.md`, `REQUIREMENTS.md`, `ACCEPTANCE-CRITERIA.md`, `BUSINESS-RULES.md` | Actores, requisitos funcionales y no funcionales, reglas, riesgos y supuestos documentados; especificación aprobada |
| 2 | Diseño | Arquitectura, modelo de datos, contratos API, diagramas, estrategia de autenticación y autorización, ADR | Cada decisión importante tiene su ADR |
| 3 | Implementación | Frontend responsivo, backend, base de datos, autenticación, autorización, validaciones, gestión de errores | Cumple los criterios de aceptación en local |
| 4 | Control de versiones | Ramas organizadas, commits descriptivos | Verificaciones en verde antes de publicar (esta fase es transversal) |
| 5 | QA | Pruebas unitarias, de integración, API, componentes, E2E, regresión y rendimiento si corresponde; informe QA | Defectos corregidos y pruebas repetidas |
| 6 | Seguridad | STRIDE, revisión de controles y entradas, análisis de dependencias, OWASP ZAP si corresponde, PTES como referencia; informe | Hallazgos corregidos o documentados |
| 7 | Contenedores | Dockerfile, Docker Compose, health checks, gestión de secretos | Los contenedores funcionan en local |
| 8 | Kubernetes | Deployments, Services, ConfigMaps, Secrets, Ingress, PV/PVC si hacen falta, probes, recursos y límites, escalabilidad | Manifiestos validados antes de aplicarlos |
| 9 | AWS EKS | Imágenes publicadas, servicios desplegados | Pods, Services e Ingress sanos; pruebas de humo y E2E aprobadas contra el entorno desplegado |
| 10 | Entrega | URL, repositorio, documentación funcional y técnica, arquitectura, esquema de datos, informes QA y de seguridad, evidencias, instrucciones, mantenimiento | La URL responde desde el exterior |

Credenciales demo: entregarlas solo si se crearon de forma segura.

### Antes de desplegar en EKS

Verificar identidad, cuenta y región de AWS; existencia del clúster; contexto de Kubernetes; permisos;
acceso al registro de imágenes; red; balanceador; dominio o endpoint; y costos estimados.

Los datos del equipo y de la cuenta de AWS están en `CLAUDE.local.md`, fuera de Git porque el repositorio es público.
