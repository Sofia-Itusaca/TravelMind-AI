# Criterios de aceptación

Cada criterio tendrá al menos una prueba que cite su ID.

## RF-01 Solicitud de viaje

- **CA-01.1** Dado el formulario, cuando elijo Cusco, fechas válidas de 4 días, S/ 2500, 2 viajeros y estilo
  estándar, entonces recibo un plan en proceso en menos de 2 s.
- **CA-01.2** Dada una fecha de fin anterior a la de inicio, cuando envío, entonces veo el error en ese campo y no
  se crea ningún plan.
- **CA-01.3** Los límites se respetan: 14 días, 10 viajeros y S/ 50 se aceptan; 15 días, 11 viajeros y S/ 49.99 se
  rechazan con HTTP 422.
- **CA-01.4** Un destino fuera del catálogo se rechaza aunque la petición no provenga de la interfaz.

## RF-02 Consultoría multiagente

- **CA-02.1** En un plan completado, la traza registra la ejecución de los tres agentes.
- **CA-02.2** Weather Agent y Budget Agent se ejecutan en paralelo: sus intervalos se superponen en la traza.
- **CA-02.3** Cada recomendación incluye su justificación y la fuente (`clima`, `presupuesto`, `preferencias` o `catalogo`).
- **CA-02.4** Si falla Weather Agent, el plan termina como `COMPLETADO_CON_ADVERTENCIAS` y explica qué falta.
- **CA-02.5** Si falla Travel Planner, el plan termina como `FALLIDO`, con un mensaje comprensible y la opción de reintentar.
- **CA-02.6** Ninguna ejecución supera los límites de llamadas, tokens o tiempo configurados.

## RF-03 Meteorología

- **CA-03.1** Un viaje dentro de los próximos 15 días muestra el pronóstico de cada fecha.
- **CA-03.2** Un viaje que empieza dentro del rango y termina fuera muestra el pronóstico disponible y lista las fechas sin datos.
- **CA-03.3** Un viaje dentro de 60 días muestra "Aún no hay pronóstico para tus fechas" y no presenta cifras para esos días.
- **CA-03.4** Las condiciones actuales se presentan como actuales, nunca como el clima del viaje.
- **CA-03.5** Si Open-Meteo no responde, el plan se completa con una advertencia.

## RF-04 Presupuesto

- **CA-04.1** El total es exactamente la suma de las cuatro categorías.
- **CA-04.2** Con los mismos datos y tarifas, el cálculo siempre da el mismo resultado.
- **CA-04.3** Totales del 90 %, 90.01 %, 100 % y 100.01 % producen `DENTRO`, `AJUSTADO`, `AJUSTADO` y `EXCEDIDO`.
- **CA-04.4** Si está excedido, las alternativas muestran importes obtenidos de la herramienta de cálculo.
- **CA-04.5** La palabra "estimado" y la fecha de las tarifas son visibles junto al total.

## RF-05 Itinerario e historial

- **CA-05.1** Un viaje de N días tiene exactamente N entradas, con fechas consecutivas.
- **CA-05.2** Todas las actividades existen en el catálogo del destino y no se repiten.
- **CA-05.3** El costo de las actividades no supera el importe estimado para esa categoría.
- **CA-05.4** Tras reiniciar los servicios, el historial y los detalles se conservan sin cambios.
- **CA-05.5** Abrir un plan guardado no genera llamadas al LLM.

## RF-06 Acceso

- **CA-06.1** Sin sesión, las rutas de viajes responden HTTP 401.
- **CA-06.2** Solicitar el viaje de otra persona responde HTTP 404, igual que si no existiera.
- **CA-06.3** Tras cerrar sesión, la cookie anterior deja de ser válida.
- **CA-06.4** La generación número 11 del día responde HTTP 429.

## Condiciones de entrega

- **CA-07.1** `docker compose up` deja la aplicación utilizable en un equipo con Docker y un archivo `.env`.
- **CA-07.2** Los manifiestos se despliegan en K3s con todos los pods listos.
- **CA-07.3** Las pruebas E2E pasan contra Compose, K3s y el entorno de AWS, si este se autoriza.
- **CA-07.4** La URL se declara disponible solo tras comprobarla desde fuera de la red de despliegue.
