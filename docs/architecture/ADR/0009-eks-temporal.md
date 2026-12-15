# ADR-0009: Clúster EKS mínimo y temporal

Estado: aceptado · 2026-12-15

**Contexto.** El objetivo es EKS, con créditos limitados y un plan gratuito que vence.

**Decisión.** Un clúster con un solo nodo, creado para pruebas y demostración, y retirado después. Todo se
valida antes en K3s.

**Alternativas.** Mantenerlo activo costaría unos 170 USD al mes. EKS Auto Mode se descarta en el
[ADR-0010](0010-entrada-en-aws.md).

**Consecuencias.** La URL no será permanente y no habrá alta disponibilidad. Si el plan gratuito no admite EKS, habrá
que decidir entre pasar al plan de pago o presentar la aplicación en K3s.
