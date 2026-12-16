# TravelMind AI

Planificador de viajes por el Perú. Indicas origen, destino, fechas, presupuesto y preferencias, y tres agentes
coordinados con LangGraph preparan un itinerario con el clima previsto y el costo estimado.

![Plan de viaje a Cusco](docs/images/plan.png)

Proyecto académico. Qué es real y qué no:

| Dato | Origen |
|---|---|
| Clima | Real, de [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Sin pronóstico para la fecha, se dice; no se inventa |
| Presupuesto | Calculado por código con tarifas que son **supuestos del proyecto**, no precios de mercado |
| Textos y selección de actividades | **Modelo simulado** por defecto, señalado en cada plan. Admite Claude API con una clave |

## 🎥 Demostración del proyecto

[![TravelMind AI - Demostración](https://img.youtube.com/vi/ID_DEL_VIDEO/0.jpg)](https://www.youtube.com/watch?v=ID_DEL_VIDEO)

**Video de demostración:** [Ver TravelMind AI](./NOMBRE-EXACTO-DEL-VIDEO.mp4)

## Uso

Requisitos: Docker Desktop abierto y Node 20 o superior. La primera vez, en la carpeta del proyecto: `npm link`.

| Comando | Qué hace |
|---|---|
| `travelmind start` | Enciende la aplicación en http://localhost:8080 |
| `travelmind stop` | La apaga y conserva los datos |
| `travelmind status` | Muestra el estado |
| `travelmind logs [servicio]` | Muestra los registros |
| `travelmind k3s start` / `stop` | Lo mismo en un Kubernetes local, en http://localhost:8090 (requiere k3d y kubectl) |
| `travelmind cloud start` | Crea la infraestructura en AWS y devuelve la URL. **Genera costo: unos 0,23 USD por hora** |
| `travelmind cloud status` / `logs` | Estado, costo aproximado y registros en AWS |
| `travelmind cloud stop` | Respalda la base y elimina todo lo que se cobra por hora |

Antes del primer `cloud start`, sigue [la guía de AWS](docs/deployment/AWS.md).

## Usar un LLM real

En `.env`, define `LLM_PROVIDER=anthropic` y `LLM_API_KEY`, y vuelve a ejecutar `travelmind start`. Cada plan consume
saldo; `LLM_DAILY_TOKEN_LIMIT` fija el tope diario. El adaptador está probado con respuestas simuladas, **todavía no
contra la API real**.

## Arquitectura

```mermaid
flowchart LR
    N[Navegador] --> F[Frontend<br>React y Nginx]
    F --> T[Trip Service<br>cuentas, viajes, historial]
    T --> A[Agent Service<br>LangGraph y Harness]
    T --> D[Travel Data Service<br>catálogo, clima, presupuesto]
    A --> D
    A -.-> L[LLM simulado o Claude]
    D --> O[Open-Meteo]
    T --> P[(PostgreSQL)]
    A --> P
```

| Carpeta | Contenido |
|---|---|
| `frontend/` | React, Vite y Tailwind |
| `services/` | Tres servicios FastAPI y código común |
| `deploy/k8s/` | Manifiestos Kustomize: base, K3s local y EKS |
| `deploy/aws/` | Plantillas de CloudFormation |
| `cli/` | Comando `travelmind` |
| `tests/` | E2E, contratos, rendimiento y seguridad |
| `docs/` | Requisitos, arquitectura, decisiones, QA y seguridad |

## Teléfonos y tabletas

La interfaz se adapta desde 320 px. Se revisó en once tamaños con Chromium y se abrió en un emulador Pixel con Android 16,
donde se comprobaron el registro, la navegación y la conexión con FastAPI y PostgreSQL. Crear viajes desde Android aún
no se ha probado.

| Pantalla inicial | Registro | Nuevo viaje |
|---|---|---|
| <img src="docs/images/android/01-acceso.png" width="230" alt="Pantalla inicial en Android"> | <img src="docs/images/android/02-registro.png" width="230" alt="Registro en Android"> | <img src="docs/images/android/03-nuevo-viaje.png" width="230" alt="Nuevo viaje en Android"> |

Más detalles: [evidencias de Android](docs/images/android/README.md) y
[comparación antes y después](docs/testing/QA-REPORT.md#adaptación-a-teléfonos-y-tabletas).

## Seguridad

Pruebas de penetración sobre una copia local de la aplicación, guiadas por el [modelo STRIDE](docs/security/THREAT-MODELING.md).
Las 11 comprobaciones respondieron como se esperaba y no se confirmó ninguna vulnerabilidad explotable. Es una autoevaluación:
faltan el análisis activo de ZAP, un LLM real y AWS.

| Fase | Herramientas | Evidencias |
|---|---|---|
| Reconocimiento | Nmap, Docker | [Puertos internos](docs/security/pentest/evidencias/01-reconocimiento/nmap-red-interna.png) y [publicados](docs/security/pentest/evidencias/01-reconocimiento/puertos-publicados.png) |
| Análisis automático | OWASP ZAP, Trivy, Bandit, pip-audit, npm audit, Gitleaks | [ZAP](docs/security/pentest/evidencias/02-analisis-automatico/zap-informe.png), [imágenes](docs/security/pentest/evidencias/02-analisis-automatico/trivy-imagenes.png), [código](docs/security/pentest/evidencias/02-analisis-automatico/codigo-y-dependencias.png), [secretos](docs/security/pentest/evidencias/02-analisis-automatico/gitleaks-historial.png) |
| Autenticación y sesión | Script propio, Playwright | [Resultados](docs/security/pentest/evidencias/03-autenticacion-y-sesion/resultados.png) y [bloqueo por intentos](docs/security/pentest/evidencias/03-autenticacion-y-sesion/bloqueo-por-intentos.png) |
| Autorización y entradas | Script propio, Playwright | [Resultados](docs/security/pentest/evidencias/04-autorizacion-y-entradas/resultados.png), [viaje ajeno](docs/security/pentest/evidencias/04-autorizacion-y-entradas/viaje-ajeno.png) y [script en el nombre](docs/security/pentest/evidencias/04-autorizacion-y-entradas/script-en-el-nombre.png) |

![Informe de OWASP ZAP: ninguna alerta alta ni media](docs/security/pentest/evidencias/02-analisis-automatico/zap-informe.png)

Metodología, descripción de cada evidencia, observaciones y límites: [índice de evidencias](docs/security/pentest/README.md).

## Pruebas

```bash
sh services/test.sh                          # backend, con PostgreSQL temporal
cd frontend && npm ci && npx vitest run      # componentes
npm test                                     # comandos de la nube, con AWS simulado
sh tests/contract/run.sh                     # contratos OpenAPI (con la aplicación encendida)
cd tests/e2e && npm ci && npx playwright install chromium && npx playwright test
node tests/security/pentest.mjs              # seguridad, en una copia desechable (tras instalar las de E2E)
```

Resultados: [informe de QA](docs/testing/QA-REPORT.md) e [informe de seguridad](docs/security/SECURITY-REPORT.md).
Documentación: [especificación](docs/requirements/SPEC.md), [arquitectura](docs/architecture/ARCHITECTURE.md),
[decisiones](docs/architecture/ADR) y [despliegue](docs/deployment/DEPLOYMENT-PLAN.md).
