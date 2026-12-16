# Estrategia QA

Ninguna prueba se declara aprobada sin su registro de ejecución. Los informes indicarán fecha, commit, entorno,
comando, resultados y fallas.

## 1. Niveles

| Nivel | Herramienta | Qué comprueba |
|---|---|---|
| Unitarias backend | Pytest | Reglas RN, transiciones de estado, cobertura del clima, Harness |
| Componentes frontend | Vitest y Testing Library | Formulario, errores, estados de carga, presupuesto e itinerario |
| Integración | Pytest y PostgreSQL en contenedor | Repositorios, migraciones, cuota concurrente, sesiones |
| API y contratos | Schemathesis y Pytest | Respuestas conformes a OpenAPI; compatibilidad entre servicios |
| Agentes y orquestación | Pytest con LLM simulado | Rutas del grafo, paralelismo, reintentos, límites, fallas parciales |
| E2E | Playwright | Recorridos completos en navegador, en escritorio, teléfonos y tabletas emulados |
| Android | Emulador oficial y Chrome, a mano | Lo que Chromium no reproduce: teclado, selector de fechas, red y giro |
| Accesibilidad | axe con Playwright | Pantallas principales |
| Rendimiento | k6 | RNF-01, con LLM simulado |
| Regresión | Toda la batería anterior | Cada cambio; cada defecto corregido añade una prueba |

## 2. Cómo se prueba el LLM

Un modelo no responde siempre igual, así que se separan dos preguntas:

1. **¿Funciona el sistema?** Pruebas automáticas con un LLM simulado que devuelve respuestas predefinidas: válidas,
   mal formadas, lentas, rechazadas y maliciosas. Son repetibles y no tienen costo.
2. **¿Son buenos los planes?** Evaluación con el modelo real sobre 12 solicitudes fijas, una por destino. Mide
   validez del esquema, actividades del catálogo, respeto del presupuesto, coherencia con el clima, duración y costo.
   Genera gasto, por lo que se ejecuta solo con autorización.

El LLM simulado es el valor por defecto, también en la nube; la API y la interfaz señalan cada plan generado así.
Open-Meteo se simula con respuestas reales grabadas. Una prueba aparte verifica el servicio real.

## 3. Recorridos E2E

| ID | Recorrido | Criterios |
|---|---|---|
| E2E-01 | Registrarse, solicitar, ver el plan y abrirlo desde el historial | CA-01.1, CA-05.4, CA-05.5 |
| E2E-02 | Errores del formulario | CA-01.2, CA-01.3 |
| E2E-03 | Viaje sin pronóstico | CA-03.3 |
| E2E-04 | Viaje con pronóstico parcial | CA-03.2 |
| E2E-05 | Presupuesto excedido con alternativas | CA-04.4, CA-04.5 |
| E2E-06 | Falla y reintento | CA-02.5 |
| E2E-07 | Un usuario intenta abrir el viaje de otro | CA-06.2 |
| E2E-08 | Cierre de sesión | CA-06.1, CA-06.3 |
| E2E-09 | Recorrido táctil en siete tamaños de teléfono y tableta | RNF-10 |
| E2E-10 | Volver arriba al cambiar de página en el historial | RNF-10 |

### Android

Se prueba en un emulador con Android 16, que llega a la laptop mediante `10.0.2.2`. La aplicación se levanta como un proyecto
de Compose aparte, con otra base de datos, para no tocar los datos habituales. Una escritura solo se aprueba si coinciden la
captura, el código HTTP y la fila en PostgreSQL. Estado actual: [evidencias](../images/android/README.md).

## 4. Criterios de salida

- Todos los criterios de aceptación tienen una prueba aprobada.
- Cobertura según RNF-11.
- Ningún defecto crítico o alto abierto; los demás, documentados.
- Batería completa aprobada en Compose y recorridos E2E aprobados en K3s.

## 5. Datos de prueba

Solo datos ficticios con correos `@example.com`. La fecha actual se inyecta en el código para que las pruebas del
rango de pronóstico no dependan del día en que se ejecuten.
