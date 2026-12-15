# TravelMind AI: especificación funcional

Estado: **aprobada e implementada** · Versión 1.0 · 2026-12-15

## 1. Qué es

Aplicación web que planifica viajes a destinos del Perú. La persona indica destino, fechas, presupuesto,
número de viajeros y preferencias. Tres agentes de IA producen un plan con clima, presupuesto estimado en
soles e itinerario por día, que queda guardado en su historial.

No es una agencia: no vende, no reserva y no consulta precios en tiempo real.

## 2. Actores

| Actor | Qué hace |
|---|---|
| Visitante | Se registra e inicia sesión |
| Viajero (autenticado) | Solicita planes y consulta su propio historial |
| Open-Meteo (externo) | Entrega condiciones actuales y pronóstico |
| Proveedor LLM (externo) | Genera el análisis, las recomendaciones y el itinerario |

No hay rol administrador: ninguna funcionalidad lo requiere. El catálogo se mantiene en el repositorio.

## 3. Recorrido principal

1. El viajero inicia sesión y completa el formulario de viaje.
2. El sistema valida los datos y responde de inmediato con un plan "en proceso".
3. Los agentes trabajan mientras la pantalla muestra el estado.
4. El viajero ve el resultado: resumen, clima, presupuesto desglosado, itinerario y advertencias.
5. El plan queda en el historial y puede volver a abrirse sin generarlo otra vez.

## 4. Alcance

| Dentro | Fuera |
|---|---|
| RF-01 a RF-05 | Reservas, pagos y precios en tiempo real |
| Registro e inicio de sesión básicos ([ADR-0007](../architecture/ADR/0007-cuentas-de-usuario.md)) | Recuperación de contraseña, inicio de sesión social, roles |
| 12 destinos peruanos, un destino por viaje | Viajes con varios destinos, destinos fuera del Perú |
| Pronóstico de hasta 16 días, incluido hoy | Clima histórico o promedios climáticos |
| Interfaz web adaptable, en español | Aplicación móvil, otros idiomas |
| Reintentar un plan fallido | Editar, compartir, exportar o eliminar planes |

**Destinos iniciales:** Cusco, Arequipa, Puno, Ica, Paracas, Trujillo, Huaraz, Iquitos, Máncora, Tarapoto,
Tingo María y Ayacucho.

## 5. Supuestos

| ID | Supuesto | Motivo |
|---|---|---|
| S-01 | El viajero elige el origen: Lima o cualquiera de los 12 destinos | El transporte depende de la distancia entre ambos |
| S-02 | La duración se calcula a partir de las fechas, de 1 a 14 días | Evita datos contradictorios y limita el costo del LLM |
| S-03 | De 1 a 10 viajeros | Rango razonable para tarifas por persona |
| S-04 | El presupuesto es el total del grupo, no por persona | Es la lectura más directa de "presupuesto disponible" |
| S-05 | El viaje empieza entre hoy y 365 días después, en hora de Lima | Más allá, las tarifas de referencia pierden sentido |
| S-06 | Las preferencias son un estilo (económico, estándar, confort), intereses de una lista y una nota de hasta 500 caracteres | Permite calcular tarifas y limita la entrada libre |
| S-07 | El proyecto es académico y no comercial | Condición del uso gratuito de Open-Meteo |

## 6. Dependencias

| Dependencia | Estado verificado el 2026-12-15 |
|---|---|
| Open-Meteo | Responde sin clave. Acepta como máximo 16 días; una fecha posterior devuelve HTTP 400 |
| Proveedor LLM | Simulado por defecto; adaptador de Claude listo, sin probar con la API real ([ADR-0005](../architecture/ADR/0005-proveedor-llm.md)) |
| Tarifas de referencia | Supuestos del proyecto, sin fuente externa. La interfaz lo indica |
| Docker | Motor 29.8.2 en ejecución |
| AWS | Cuenta con plan gratuito |

## 7. Riesgos

| ID | Riesgo | Prob. | Impacto | Respuesta |
|---|---|---|---|---|
| R-01 | El plan gratuito de AWS no permite crear un clúster EKS | Media | Alto | Comprobarlo antes de la fase de despliegue; K3s local queda como demostración alternativa |
| R-02 | Un clúster olvidado consume los créditos | Media | Alto | Alerta de presupuesto, clúster solo para la demostración y lista de borrado |
| R-03 | Las tarifas no son realistas | Alta | Medio | Declararlas como supuestos con su fecha y mostrar "estimación" |
| R-04 | El LLM inventa lugares, precios o clima | Alta | Alto | Actividades solo del catálogo; cifras calculadas por código; validación del resultado |
| R-05 | Generar un plan tarda demasiado | Media | Medio | Proceso asíncrono, agentes en paralelo y límite de 180 s |
| R-06 | Abuso de la URL pública que consuma el saldo del LLM | Media | Alto | Cuentas, límite diario por usuario y tope global |
| R-07 | Inyección de instrucciones en la nota libre | Media | Medio | Ver [modelo de amenazas](../security/THREAT-MODELING.md) |
| R-08 | Contraseñas enviadas sin cifrar si se publica solo por HTTP | Alta | Alto | No publicar sin HTTPS; ver [plan de despliegue](../deployment/DEPLOYMENT-PLAN.md) |
| R-09 | Open-Meteo no responde | Baja | Medio | Caché y plan con advertencia, sin datos de clima |
| R-10 | El plan gratuito de AWS tiene fecha de vencimiento | Alta | Medio | Programar la demostración antes de esa fecha |

## 8. Decisiones aprobadas

| # | Decisión | Resultado |
|---|---|---|
| D-1 | Proveedor y modelo LLM | Primero un LLM simulado, siempre identificado; Claude API se activa con una clave |
| D-2 | Cuentas de usuario | Incluir registro e inicio de sesión básicos |
| D-3 | Origen de los viajes | Lo elige el viajero |
| D-4 | Tarifas y actividades | Supuestos del proyecto, identificados como tales |
| D-5 | Kubernetes local | K3s mediante k3d |
| D-6 | Despliegue en AWS | Clúster mínimo y temporal, solo para pruebas y demostración |
