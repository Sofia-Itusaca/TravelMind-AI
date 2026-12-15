# ADR-0010: CloudFront y balanceador interno en una sola pila

Estado: aceptado · 2026-12-15

**Contexto.** La aplicación recibe contraseñas, así que exige HTTPS, y no hay dominio propio. Además, `cloud stop` debe
garantizar que no quede nada con cobro por hora.

**Decisión.** CloudFront da HTTPS con su propio dominio y llega por un *VPC origin* a un balanceador de red interno,
que apunta a un NodePort. Red, clúster, balanceador, disco y CloudFront forman una sola pila de CloudFormation. Imágenes
y respaldos están en otra, que se conserva.

**Alternativas.** Un Ingress con AWS Load Balancer Controller, o discos creados por Kubernetes, generan recursos fuera
de la pila: si el clúster se borra antes que ellos, quedan huérfanos y cobrando. EKS Auto Mode tiene el mismo problema.

**Consecuencias.** En EKS no hay objeto Ingress; en K3s sí, con Traefik. Nada es accesible desde Internet salvo a
través de CloudFront. El tramo entre CloudFront y el balanceador va sin cifrar, pero por la red privada de AWS. Al ser
nueva cada vez, la URL cambia en cada encendido.
