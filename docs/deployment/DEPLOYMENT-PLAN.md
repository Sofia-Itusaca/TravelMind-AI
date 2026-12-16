# Plan de despliegue

Para encender y apagar, consulta la [guía de AWS](AWS.md).

## 1. Docker

| Imagen | Base | Notas |
|---|---|---|
| `frontend` | Node para compilar, Nginx sin privilegios para servir | Reenvía `/api` al Trip Service |
| `trip-service`, `agent-service`, `travel-data-service` | `python:3.13-slim`, varias etapas | Usuario sin privilegios, dependencias bloqueadas |

`compose.yaml` levanta las cuatro imágenes y PostgreSQL 17. Solo se publica el frontend, en `localhost:8080`. La
configuración sale de un `.env` ignorado por Git, con `.env.example` como plantilla. Proyecto, red y volumen
llevan el nombre `travelmind` para no interferir con los contenedores de otros proyectos de este equipo.

## 2. Variables principales

| Variable | Servicio | Secreta |
|---|---|---|
| `DATABASE_URL` | Trip, Agent | Sí |
| `INTERNAL_API_TOKEN` | Los tres | Sí |
| `LLM_API_KEY` | Agent | Sí |
| `LLM_PROVIDER`, `LLM_MODEL` | Agent | No |
| `LLM_DAILY_TOKEN_LIMIT` | Agent | No |
| `TRAVEL_DATA_URL`, `AGENT_SERVICE_URL` | Según servicio | No |

## 3. Kubernetes

Kustomize, incluido en kubectl: una base común y dos variantes, `local` y `eks`.

| Recurso | Detalle |
|---|---|
| Namespace | `travelmind` |
| Deployments | Frontend y tres servicios, con una réplica inicial |
| StatefulSet y PVC | PostgreSQL, 5 GiB |
| Services | `ClusterIP`, salvo el frontend en EKS |
| Entrada | Ingress con Traefik en K3s; NodePort tras CloudFront en EKS |
| ConfigMaps y Secrets | Los Secrets se crean fuera de Git |
| Jobs | Una migración por esquema, antes de actualizar los servicios |
| NetworkPolicy | Denegar por defecto y permitir solo los flujos del diagrama |
| Probes | `startup`, `liveness` y `readiness`; `liveness` no depende de otros servicios |

### Recursos iniciales

| Pod | CPU solicitada / límite | Memoria solicitada / límite |
|---|---|---|
| Frontend | 50m / 200m | 64Mi / 128Mi |
| Trip Service | 100m / 500m | 192Mi / 384Mi |
| Agent Service | 200m / 1000m | 384Mi / 768Mi |
| Travel Data Service | 100m / 500m | 128Mi / 256Mi |
| PostgreSQL | 200m / 1000m | 256Mi / 512Mi |
| **Total** | **650m / 3200m** | **1024Mi / 2048Mi** |

Escalabilidad: Agent Service es el primer candidato a más réplicas. Un HPA por CPU no sería representativo, porque
pasa casi todo el tiempo esperando al LLM; el límite real es la cuota del proveedor.

## 4. Pruebas locales en K3s

Con k3d, que ejecuta K3s dentro de Docker ([ADR-0008](../architecture/ADR/0008-kubernetes-local.md)). Se validan los manifiestos, se despliega la
variante `local` y se ejecutan las pruebas de humo, persistencia y E2E.

## 5. Condiciones de AWS

Región `us-east-1`. Versiones de EKS con soporte estándar al 2026-12-15: 1.35, 1.36 y 1.37; se usa 1.36, la misma
versión menor que kubectl. La CLI solo admite el usuario de IAM `travelmind-deployer`.

**Sin comprobar:** si el plan gratuito permite crear clústeres EKS.

## 6. Arquitectura en EKS

```mermaid
flowchart LR
    V[Visitante] -->|HTTPS| C[CloudFront]
    C -->|VPC origin| B[Balanceador interno]
    B --> F[Frontend en EKS]
```

| Pila | Contenido | Al apagar |
|---|---|---|
| `travelmind-acceso` | Usuario, dos políticas y tres roles de EKS, creados una vez por un administrador | Se conserva |
| `travelmind-base` | ECR, respaldos en S3, aviso de gasto | Se conserva |
| `travelmind-app` | Red, clúster 1.36, un nodo `m7i-flex.large`, balanceador, disco, CloudFront | Se elimina |

Un solo nodo no ofrece alta disponibilidad: es una decisión consciente para una demostración. Motivos del diseño en el
[ADR-0010](../architecture/ADR/0010-entrada-en-aws.md).

## 7. Costo

Precios de la API de AWS para `us-east-1`, consultados el 2026-12-15.

| Concepto | Por hora (USD) |
|---|---|
| Plano de control EKS | 0,1000 |
| Nodo `m7i-flex.large` | 0,0958 |
| Balanceador de red, con una unidad de capacidad | 0,0285 |
| Dirección IPv4 pública | 0,0050 |
| 25 GB de disco gp3 | 0,0027 |
| **Total aproximado** | **0,232** |

Son unos 2 USD por 8 horas, 5,6 USD por día y 170 USD por mes. No incluye transferencia ni LLM. Apagado solo quedan imágenes y respaldos: unos centavos al mes.

## 8. Antes de desplegar

- [x] Aplicación aprobada en K3s.
- [x] HTTPS resuelto con CloudFront.
- [x] Plantillas validadas.
- [ ] Usuario IAM propio con MFA y sesión en la CLI ([guía](AWS.md)).
- [ ] Confirmar que el plan gratuito admite EKS. Solo se sabrá al crear el clúster; si falla, la pila se revierte sola.

## 9. Versiones

Las imágenes se etiquetan con el commit. `travelmind cloud start` sobre un entorno encendido publica la versión actual.
Para revertir, vuelve al commit anterior y repite el comando; las migraciones deben ser compatibles con la versión previa.
