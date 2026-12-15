# Informe de QA

Fecha: 2026-12-15. Entorno: Windows 11, Docker 29.8.2, K3s 1.35.5 con k3d. LLM simulado; Open-Meteo real en E2E.

## Resultados

| Prueba | Comando | Resultado |
|---|---|---|
| Backend: unitarias, integración con PostgreSQL, agentes | `sh services/test.sh` | 126 aprobadas, cobertura de líneas 94 % |
| Reglas de negocio (`travel_data/domain.py`) | Incluida en la anterior | Cobertura 100 % |
| Open-Meteo real | `sh services/test.sh -m live` | 1 aprobada |
| Componentes del frontend | `npx vitest run` | 20 aprobadas |
| Comandos de la nube, con AWS simulado | `npm test` | 8 aprobadas |
| Contratos OpenAPI | `sh tests/contract/run.sh` | Los tres servicios, sin fallos en más de 1700 casos generados |
| E2E en Compose, escritorio y 360 px | `npx playwright test` | 14 de 14 |
| E2E en K3s | `BASE_URL=http://localhost:8090 npx playwright test` | 14 de 14 |
| Accesibilidad con axe, WCAG A y AA | Incluida en E2E | Sin infracciones |
| Apagar y encender en Compose | `travelmind stop` y `start` | Datos conservados |
| Destruir y recrear el clúster K3s | `travelmind k3s stop` y `start` | 17 usuarios, 12 viajes y 12 ejecuciones restaurados |
| Rendimiento, 20 usuarios durante 30 s | `tests/performance/consultas.js` | p95 de 41 ms (objetivo: 500 ms), 0 errores en 9312 consultas |
| Duración de un plan con LLM simulado | Incluida en la anterior | Máximo 0,8 s (objetivo: 180 s) |

## Defectos encontrados y corregidos

| Defecto | Cómo se halló | Prueba de regresión |
|---|---|---|
| La aplicación fallaba al cambiar de página | E2E | Componentes |
| Un cuerpo con bytes inválidos devolvía un error 400 no documentado y en inglés | Schemathesis | `test_cuerpo_con_bytes_invalidos…` |
| Textos con «día(s)», puntos dobles e importes partidos en dos líneas | Revisión visual | `test_text.py` (solo plurales y enumeraciones) |

## Sin verificar

- **LLM real.** El adaptador de Claude solo se probó con respuestas simuladas. La calidad de los planes no está evaluada.
- **AWS.** Las plantillas pasan `cfn-lint` y la validación de CloudFormation, y Kubernetes acepta los manifiestos de EKS,
  pero nada se ha desplegado allí.
- **Navegadores.** E2E solo se ejecuta en Chromium.
- E2E-06 provoca la falla en el navegador; el reintento del servidor se comprueba en integración.
