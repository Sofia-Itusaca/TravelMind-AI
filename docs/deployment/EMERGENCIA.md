# Apagado de emergencia en AWS

> **Propuesta pendiente de aprobación.** El usuario `travelmind-rescate` (opción B) no existe. Nada de esto se ha
> probado contra AWS. Los nombres de los botones pueden variar según el idioma de la consola.

Úsalo si hay infraestructura encendida y no puedes entrar con `travelmind-deployer`. Mientras tanto, el gasto continúa:
unos 0,23 USD por hora, 5,57 por día.

| Situación | Qué hacer |
|---|---|
| Olvidaste la contraseña o perdiste el MFA | **Opción A.** Conserva todos los datos |
| No puedes recuperar el usuario, o no quieres usar root | **Opción B**, con `travelmind-rescate` |
| Tampoco tienes `travelmind-rescate` | **Opción B**, con root y especial cuidado: root puede borrar cualquier cosa de la cuenta |
| Alguien más usa `travelmind-deployer` | Primero [bloquéalo](#si-alguien-más-usa-travelmind-deployer); después, opción B |
| Tampoco puedes entrar como root | Recupera root desde su pantalla de inicio de sesión o con AWS Support |

**Nunca** elimines ni vuelvas a crear `travelmind-deployer`: aunque tenga el mismo nombre, el clúster no lo reconocerá y no
podrás respaldar la base. Tampoco borres a mano el clúster ni el nodo antes de respaldar.

## Opción A: recuperar el usuario

1. Entra como root con MFA y abre **IAM → Usuarios → `travelmind-deployer` → Credenciales de seguridad**.
2. Restablece la contraseña. Si perdiste el MFA, retira el dispositivo y asigna uno nuevo.
3. Cierra la sesión de root.
4. En la terminal: `aws login --profile travelmind --region us-east-1` y después `travelmind cloud stop`.

`cloud stop` copia la base a S3, comprueba la copia y solo entonces elimina la infraestructura.

## Opción B: eliminar desde la consola

Aquí no se ejecuta `pg_dump`: el respaldo de S3 solo contiene los datos del último `cloud stop`. Si nunca se apagó con
ese comando, **no hay respaldo en S3**. Por eso el paso 2 es obligatorio si te importan los datos.

**1. Comprueba dónde estás.** Región **Norte de Virginia (us-east-1)** y la cuenta correcta.

**2. Copia el disco.**

1. **EC2 → Volúmenes** → selecciona `travelmind-datos` y confirma que tiene la etiqueta `project = travelmind`.
2. **Acciones → Crear instantánea**. Agrega la etiqueta `project` con valor `travelmind`; sin ella, la operación se rechaza.
3. En **EC2 → Instantáneas**, espera a que el estado sea **Completada**. No continúes antes.

**3. Mira qué respaldo hay en S3** (opcional). El nombre del depósito está en **CloudFormation → `travelmind-base` →
Salidas → `BackupBucket`**. Comprueba la fecha de `travelmind.dump`.

**4. Elimina la aplicación.** **CloudFormation → Pilas → `travelmind-app` → Eliminar**. No indiques ningún rol de IAM.
Suele tardar entre 10 y 20 minutos.

| Pila | ¿Eliminar? |
|---|---|
| `travelmind-app` | **Sí**: es la única que cobra por hora |
| `travelmind-base` | **No**: administra los respaldos y las imágenes |
| `travelmind-acceso` | **No**: contiene el usuario y los roles |
| Cualquier otra | **No**: es de otro proyecto |

**5. Si termina en `DELETE_FAILED`.** Lee el motivo en **Eventos** y vuelve a pulsar **Eliminar**. Si se repite, la consola
ofrece conservar recursos. Conserva solo los gratuitos: VPC, subredes, rutas, puerta de enlace, grupos de seguridad o
plantilla de lanzamiento. **No fuerces la eliminación de toda la pila**: puede dejar recursos encendidos y cobrando.

**6. Comprueba que no queda nada de TravelMind**, siempre en us-east-1 salvo CloudFront, que es global:

- **EKS → Clústeres**: no aparece `travelmind`.
- **EC2 → Instancias**: ninguna `travelmind-nodo` en ejecución.
- **EC2 → Volúmenes**: no aparece `travelmind-datos`.
- **EC2 → Balanceadores de carga**: ninguno con `project = travelmind`.
- **CloudFront → Distribuciones**: ninguna de TravelMind.
- **CloudFormation**: `travelmind-app` ya no está entre las pilas activas.

La instantánea se conserva y cuesta como máximo unos 0,25 USD al mes. Recuperar la base desde ella es un trabajo manual:
`cloud start` solo restaura desde S3.

## Si alguien más usa `travelmind-deployer`

Cambiar la contraseña no basta, porque las sesiones abiertas pueden seguir activas. Como root, en **IAM → Usuarios →
`travelmind-deployer`**:

1. **Permisos → Agregar permisos → Adjuntar políticas directamente → `AWSDenyAll`**. Bloquea también las sesiones abiertas.
2. Deshabilita el acceso a la consola y elimina cualquier clave de acceso.
3. Sigue con la opción B. Retira `AWSDenyAll` solo cuando hayas cambiado la contraseña y el MFA.

## Preparativos antes del primer encendido

- Dos dispositivos MFA en root, y sus datos de recuperación al día.
- La contraseña y el MFA de `travelmind-rescate`, guardados aparte de los de `travelmind-deployer`.
- Al terminar una sesión de trabajo, usar `cloud stop`: hoy es la única forma de crear un respaldo en S3.
