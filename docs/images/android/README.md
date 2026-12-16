# Pruebas en Android: evidencias

Fecha: 2026-12-15. TravelMind AI abierto en Chrome 133 dentro del emulador oficial de Android Studio, contra una copia local
con su propia base de datos.

**Resultado:** la aplicación abre en Android, se comunica con FastAPI y guarda la cuenta en PostgreSQL. Crear viajes y ver
itinerarios desde Android [está pendiente](#pruebas-pendientes).

## Entorno

| Componente | Detalle |
|---|---|
| Dispositivo virtual | `TravelMind_Pixel`: Pixel 9, 1080 × 2424, 4 GB de RAM |
| Sistema | Android 16 (API 36) con Google Play |
| Dirección en el emulador | `http://10.0.2.2:8082`; `10.0.2.2` equivale a la propia laptop |
| Datos | Copia aislada, sin relación con la base habitual |

```mermaid
flowchart LR
    A[Chrome en Android] -->|10.0.2.2:8082| N[Nginx] --> F[FastAPI] --> P[(PostgreSQL aislado)]
```

Solo se publica el puerto web, y únicamente en `127.0.0.1`. FastAPI y PostgreSQL no son accesibles desde fuera de Docker.

## Capturas

La primera se tomó con `adb`; las demás son de la ventana del emulador durante una prueba manual, recortadas para quitar el
escritorio.

| Pantalla inicial | Registro de cuenta |
|---|---|
| <img src="01-acceso.png" width="300" alt="Pantalla inicial de TravelMind AI en Chrome para Android"> | <img src="02-registro.png" width="300" alt="Formulario de registro en el emulador TravelMind_Pixel"> |
| La página carga completa y sin desbordes | Formulario abierto, con la barra flotante de escritura de Android |

| Nuevo viaje, con la sesión iniciada | Preferencias del viaje |
|---|---|
| <img src="03-nuevo-viaje.png" width="300" alt="Formulario de nuevo viaje tras registrarse, con el menú móvil"> | <img src="04-preferencias.png" width="300" alt="Viajeros, estilo e intereses del formulario de viaje"> |
| Tras registrarse aparecen el menú móvil y los destinos | Desplazamiento hasta el botón de enviar; el formulario no se envió |

## Comunicación con FastAPI

Peticiones hechas desde Chrome en Android, según el registro de Nginx; FastAPI registró las mismas. Hora de Lima.

| Hora | Petición | Código | Significado |
|---|---|---|---|
| 21:19:04 | `GET /api/v1/auth/me` | 401 | Aún no hay sesión |
| 21:25:09 | `POST /api/v1/auth/login` | 422 | El servidor rechaza datos de acceso no válidos |
| 21:25:34 | `POST /api/v1/auth/register` | 201 | Cuenta creada, en 59 ms |
| 21:25:34 | `GET /api/v1/destinations` | 200 | Catálogo de destinos para el formulario |
| 21:26:33 | `GET /api/v1/trips?page=1&size=10` | 200 | «Mis viajes», todavía vacío |

No hubo errores de red ni de CORS. La consola mostró el 401 y un aviso: el navegador ignora la cabecera
`Cross-Origin-Opener-Policy` cuando la dirección usa HTTP y no es `localhost`.

## Persistencia en PostgreSQL

| Comprobación | Resultado |
|---|---|
| Cuentas antes y después del registro | 0 y 1 |
| Hora de creación en `trip.users` | 21:25:34, la misma que la respuesta 201 |
| Contraseña | Guardada con Argon2id, no en texto |
| Sesión en `trip.sessions` | 1 |
| Reinicio de PostgreSQL | La cuenta y la sesión se conservan, sin cambios en la cuenta |
| Base habitual | Sin cambios en sus nueve tablas |

Esto demuestra la persistencia de **cuentas y sesiones**. La de viajes creados desde Android no se ha comprobado.

## Pruebas pendientes

| Prueba en Android | Estado |
|---|---|
| Abrir la aplicación, registrarse y navegar entre «Nuevo viaje» y «Mis viajes» | Ejecutada |
| Iniciar sesión con una cuenta existente y cerrar sesión | Pendiente |
| Teclado en pantalla completo y selector de fechas | Pendiente |
| Crear un viaje y ver itinerario, clima, presupuesto e historial con datos | Pendiente |
| Persistencia de viajes | Pendiente |
| Desconexión y orientación horizontal | Pendiente |
| Agentes con un LLM real | Pendiente; el LLM configurado es simulado |

Crear viajes, ver el itinerario, el clima y el presupuesto, consultar el historial y cerrar sesión sí se probaron en
[Chromium emulado](../../testing/QA-REPORT.md); eso no sustituye la prueba en Android.
