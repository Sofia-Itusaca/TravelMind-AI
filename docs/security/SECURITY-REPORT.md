# Informe de seguridad

Fecha: 2026-12-15. Alcance: solo esta aplicación, en local. Complementa el [modelo de amenazas](THREAT-MODELING.md).
Es una autoevaluación, no una auditoría independiente.

Capturas, salidas y metodología: [evidencias de las pruebas de penetración](pentest/README.md).

## Análisis automáticos

| Herramienta | Objeto | Resultado |
|---|---|---|
| Bandit | Código Python | Sin hallazgos |
| pip-audit, npm audit | Dependencias | 0 vulnerabilidades conocidas |
| Gitleaks | Repositorio | Solo `.env` y `.travelmind/`, ignorados por Git |
| Trivy | Cuatro imágenes propias | 0 medias, altas o críticas |
| Trivy | Manifiestos renderizados | Solo falsos positivos (ver abajo) |
| OWASP ZAP, análisis base pasivo | http://localhost:8080 | 64 controles aprobados, 0 fallos, 4 avisos: 1 de riesgo bajo y 3 informativos |

## Comprobaciones activas

| Amenaza | Prueba | Respuesta |
|---|---|---|
| A-01 | 12 contraseñas erróneas seguidas | 401 diez veces; después, 429 |
| A-02 | Cookie de sesión | `HttpOnly`, `SameSite=Lax`; `Secure` fuera del entorno local |
| A-03 | Agent Service sin token interno | 401 |
| A-03 | Conexiones no previstas entre pods y hacia Internet en K3s | Bloqueadas (sin evidencia archivada) |
| A-04 | Campo adicional `user_id` | 422 |
| A-05 | Inyección SQL en acceso, rutas, parámetros y nota | Rechazada o guardada como texto |
| A-06 | Petición desde otro sitio | 403 |
| A-08 | Abrir o reintentar el viaje de otra cuenta | 404 |
| A-09 | Contraseñas y sesiones en los registros | Ninguna |
| A-10 | `<script>` y orden maliciosa en la nota | Sin efecto: presupuesto correcto, y la CSP impide scripts ajenos |
| A-12 | Cuerpo de 40 KB | 413 |

## Corregido

Las imágenes base (Debian 12 y Nginx 1.29) contenían vulnerabilidades altas y críticas del sistema operativo. Se
cambiaron por Alpine actualizado y el nuevo análisis no encontró ninguna.

## Riesgos aceptados

| Riesgo | Motivo |
|---|---|
| PostgreSQL 17 Alpine incluye `gosu` con 26 avisos de Go, uno crítico | Solo se ejecuta si el contenedor arranca como root. En Kubernetes no ocurre; en Compose sí, sin puerto publicado |
| Falsos positivos de Trivy | Confunde el límite de tokens y el script de roles con secretos, y exige un registro de imágenes concreto |
| El límite de intentos vive en memoria | Es por réplica; hay una sola |
| El límite es por cuenta: quien conozca un correo puede impedir el acceso a su dueño durante 15 minutos | No da acceso ni expone datos. Por decidir si se añade un límite por IP |
| API de EKS accesible desde Internet | Exige credenciales de IAM; la dirección doméstica cambia |
| Permisos del usuario que despliega que AWS no permite acotar | Detallados en [IAM-PERMISOS.md](IAM-PERMISOS.md) |

## Pendiente

Análisis activo de ZAP, pruebas en el entorno de AWS e inyección de instrucciones contra un LLM real.
