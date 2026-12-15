# ADR-0006: Una instancia de PostgreSQL con esquemas separados

Estado: aceptado · 2026-12-15

**Contexto.** Dos servicios necesitan persistencia y los recursos son limitados.

**Decisión.** Una instancia, un esquema y un usuario por servicio, sin consultas cruzadas. En Kubernetes se ejecuta
como StatefulSet.

**Alternativas.** Dos instancias dan más aislamiento, con el doble de recursos. Amazon RDS ofrece copias y
mantenimiento administrados y sería la opción para producción real, pero añade costo a una demostración temporal.

**Consecuencias.** La instancia es un punto único de falla. No hay copias automáticas: se documentará una exportación
manual antes de retirar el entorno.
