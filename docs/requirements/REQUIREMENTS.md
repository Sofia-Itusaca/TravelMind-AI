# Requisitos

Prioridad: **O** obligatorio, **D** deseable. Los criterios verificables están en
[ACCEPTANCE-CRITERIA.md](ACCEPTANCE-CRITERIA.md).

## 1. Requisitos funcionales

### RF-01 Solicitud de viaje

| ID | Requisito | Pri. |
|---|---|---|
| RF-01.1 | Elegir un destino del catálogo peruano | O |
| RF-01.2 | Indicar fecha de inicio y de fin; mostrar la duración calculada | O |
| RF-01.3 | Indicar el presupuesto total en soles | O |
| RF-01.4 | Indicar la cantidad de viajeros | O |
| RF-01.5 | Indicar estilo, intereses y una nota opcional | O |
| RF-01.6 | Mostrar los errores de validación junto a cada campo | O |

### RF-02 Consultoría multiagente

| ID | Requisito | Pri. |
|---|---|---|
| RF-02.1 | Procesar la solicitud con Travel Planner, Weather y Budget Agent, coordinados por LangGraph | O |
| RF-02.2 | Justificar cada recomendación con el dato que la sustenta | O |
| RF-02.3 | Integrar los resultados en una sola respuesta | O |
| RF-02.4 | Mostrar el estado de la generación | O |
| RF-02.5 | Completar el plan con advertencias si falla un agente no esencial | O |
| RF-02.6 | Permitir reintentar un plan fallido | O |

### RF-03 Meteorología

| ID | Requisito | Pri. |
|---|---|---|
| RF-03.1 | Obtener las coordenadas del catálogo local | O |
| RF-03.2 | Mostrar las condiciones actuales del destino | O |
| RF-03.3 | Mostrar el pronóstico diario de las fechas disponibles | O |
| RF-03.4 | Indicar qué fechas no tienen pronóstico, sin estimarlas | O |
| RF-03.5 | Mostrar la atribución a Open-Meteo y la hora de consulta | O |

### RF-04 Presupuesto

| ID | Requisito | Pri. |
|---|---|---|
| RF-04.1 | Estimar transporte, alojamiento, alimentación y actividades | O |
| RF-04.2 | Comparar el total con el presupuesto disponible | O |
| RF-04.3 | Mostrar el desglose y cómo se calculó | O |
| RF-04.4 | Recomendar ajustes o alternativas con cifras recalculadas | O |
| RF-04.5 | Identificar los importes como estimaciones, con la fecha de las tarifas | O |

### RF-05 Itinerario e historial

| ID | Requisito | Pri. |
|---|---|---|
| RF-05.1 | Generar un itinerario con una entrada por día | O |
| RF-05.2 | Mostrar actividades, horario aproximado y recomendaciones | O |
| RF-05.3 | Guardar automáticamente cada plan | O |
| RF-05.4 | Listar el historial, del más reciente al más antiguo, con paginación | O |
| RF-05.5 | Abrir el detalle de un viaje guardado | O |

### RF-06 Acceso (requisito derivado)

Se añade porque, sin identidad, cualquier persona vería el historial de las demás y podría consumir el saldo
del LLM.

| ID | Requisito | Pri. |
|---|---|---|
| RF-06.1 | Registrarse con correo y contraseña | O |
| RF-06.2 | Iniciar y cerrar sesión | O |
| RF-06.3 | Acceder únicamente a los viajes propios | O |

## 2. Reglas de negocio

| ID | Regla |
|---|---|
| RN-01 | Origen y destino pertenecen al catálogo y son distintos. Lima solo puede ser origen |
| RN-02 | `inicio ≥ hoy` e `inicio ≤ hoy + 365`, según la hora de Lima; `fin ≥ inicio` |
| RN-03 | `días = fin − inicio + 1`, entre 1 y 14; `noches = días − 1` |
| RN-04 | Viajeros entre 1 y 10; presupuesto entre S/ 50 y S/ 200 000 |
| RN-05 | Pasaje = tarifa base + tarifa por km × distancia. Transporte = pasaje × 2 × viajeros + movilidad diaria × días × viajeros |
| RN-06 | Alojamiento = tarifa por habitación doble × ⌈viajeros ÷ 2⌉ × noches |
| RN-07 | Alimentación = tarifa diaria × días × viajeros |
| RN-08 | Actividades = tarifa diaria × días × viajeros. El costo de las actividades del itinerario no puede superarla |
| RN-09 | Las tarifas dependen del destino y del estilo. Son supuestos del proyecto, con fecha y un aviso visible |
| RN-10 | Estado del presupuesto: `DENTRO` si total ≤ 90 %, `AJUSTADO` si está entre 90 % y 100 %, `EXCEDIDO` si supera el 100 % |
| RN-11 | Un presupuesto excedido no impide generar el plan; exige al menos una alternativa o explicar por qué no existe |
| RN-12 | Hay pronóstico solo desde hoy hasta 15 días después. Cobertura: `COMPLETA`, `PARCIAL` o `SIN_PRONOSTICO` |
| RN-13 | El itinerario usa solo actividades del catálogo del destino y no repite ninguna |
| RN-14 | El LLM no produce importes ni datos de clima; solo interpreta los calculados |
| RN-15 | Máximo 10 generaciones por usuario al día, incluidos los reintentos |
| RN-16 | Un plan guardado no cambia aunque cambien las tarifas o el pronóstico |
| RN-17 | Los importes se calculan en decimal, se redondean a dos decimales y se muestran en soles |

## 3. Requisitos no funcionales

| ID | Área | Requisito |
|---|---|---|
| RNF-01 | Rendimiento | Las consultas (sin LLM) responden en menos de 500 ms en el percentil 95, con 20 usuarios simultáneos en local |
| RNF-02 | Rendimiento | Un plan termina o falla en un máximo de 180 s |
| RNF-03 | Disponibilidad | La caída de Open-Meteo no impide completar el plan |
| RNF-04 | Recuperación | Si un servicio se reinicia, ningún plan queda "en proceso" más de 5 minutos |
| RNF-05 | Seguridad | Controles de [THREAT-MODELING.md](../security/THREAT-MODELING.md); sin hallazgos altos o críticos abiertos |
| RNF-06 | Privacidad | El correo y el identificador de usuario nunca se envían al LLM ni a Open-Meteo |
| RNF-07 | Costo | Límite de tokens por plan y tope diario global configurables |
| RNF-08 | Trazabilidad | Un mismo `trace_id` recorre los tres servicios y sus registros |
| RNF-09 | Accesibilidad | WCAG 2.2 AA en las pantallas principales; uso completo con teclado |
| RNF-10 | Adaptabilidad | Uso correcto desde 360 px de ancho |
| RNF-11 | Mantenibilidad | Cobertura de líneas ≥ 80 % en backend y ≥ 90 % en reglas de negocio |
| RNF-12 | Portabilidad | La misma imagen funciona en Compose, K3s y EKS; solo cambia la configuración |
| RNF-13 | Contratos | OpenAPI de cada servicio versionado y verificado en las pruebas |
