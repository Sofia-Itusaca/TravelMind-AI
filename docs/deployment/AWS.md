# Encender y apagar en AWS

## 1. Crear tu usuario (una sola vez)

La CLI solo funciona con el usuario de IAM `travelmind-deployer`: rechaza root, otros usuarios y cualquier rol.
Ese usuario se protege con MFA, no tiene claves de acceso y sus permisos se limitan a TravelMind ([detalle](../security/IAM-PERMISOS.md)). No actives AWS Organizations ni IAM Identity Center: en una cuenta con plan gratuito ponen en riesgo los
créditos, y una instancia de Identity Center sin organización no da acceso a la cuenta de AWS.

Crear estos permisos es la única tarea que requiere root. Abre una terminal nueva en la carpeta del proyecto.

**a) Revisar.** Genera la plantilla en `.travelmind/acceso.yaml`, sin conectarse a AWS:

```
node deploy/aws/iam/crear-acceso.mjs revisar
```

**b) Crear.** Muestra la cuenta y lo que hará, y pide confirmación:

```
node deploy/aws/iam/crear-acceso.mjs crear default
```

El usuario, las dos políticas y los tres roles forman una sola pila de CloudFormation, `travelmind-acceso`:

| Resultado | Qué significa |
|---|---|
| `Listo` | Se creó todo. Sigue con el paso c |
| `No se creó nada` / `No se cambió nada` | Se detuvo antes de escribir en AWS. Corrige el motivo y repite |
| `AWS deshizo todo` | Falló un recurso y CloudFormation eliminó los demás. Corrige el motivo y repite |
| `PUEDE HABER RECURSOS PARCIALES` | AWS no pudo deshacerlo. **No continúes**: elimina la pila `travelmind-acceso` en la consola de CloudFormation |
| `No se pudo consultar la pila` | Se cortó la conexión, pero AWS termina o deshace por su cuenta. Repite el comando |

Continúa solo si aparece `Listo`. Para cambiar una política más adelante, edita su JSON y repite el paso b: actualiza la
pila y, si falla, AWS restaura la versión anterior.

**c) Dar acceso.** El usuario nace sin contraseña ni claves, así que nadie puede usarlo todavía. En la [consola de IAM](https://console.aws.amazon.com/iam/), abre `travelmind-deployer` → **Credenciales de seguridad**:

1. **Asignar dispositivo MFA**, antes de habilitar la contraseña.
2. **Habilitar el acceso a la consola**, con una contraseña única.
3. No crees claves de acceso. Copia el enlace de inicio de sesión de la consola.

Cierra la sesión root en el navegador y en la terminal: `aws logout --profile default`.

Para retirar el acceso por completo, quita primero la contraseña y el MFA del usuario, y después elimina la pila `travelmind-acceso`.

## 2. Iniciar sesión en la terminal

```
aws login --profile travelmind --region us-east-1
aws sts get-caller-identity --profile travelmind
```

La segunda orden debe terminar en `user/travelmind-deployer`. Con cualquier otra identidad, o si no puede
comprobarla, la CLI se detiene antes de consultar o cambiar nada.

## 3. Encender

```
travelmind cloud start --email tu-correo
```

Muestra el costo, pide confirmación, tarda de 15 a 25 minutos y termina con la URL `https://….cloudfront.net`.
Necesita Docker 28.3 o posterior (`docker --version`), en marcha. La CLI publica las imágenes sin usar `docker login`: no
cambia la configuración de Docker ni guarda el token de ECR.

`--email` crea un aviso de gasto a los 10 y 20 USD mensuales; basta indicarlo la primera vez.

## 4. Apagar

```
travelmind cloud stop
```

| Se elimina | Se conserva |
|---|---|
| Clúster, nodo, balanceador, disco, red, CloudFront | Código, imágenes (ECR), respaldo de la base (S3) |

Antes de borrar, copia la base a S3 y comprueba la copia. Si algo falla, **no elimina nada** y lo indica. El
siguiente `cloud start` restaura los datos. La URL cambia en cada encendido.

Cerrar la terminal o apagar el equipo **no** detiene el gasto: solo `cloud stop` lo hace.

## 5. Si algo falla

| Situación | Qué hacer |
|---|---|
| `cloud start` se interrumpe | Repite el comando, o `travelmind cloud stop` para no pagar |
| «No se pudo publicar» una imagen | En el primer encendido, todavía no hay nada con cobro por hora. Comprueba que Docker esté en marcha y sea la versión 28.3 o posterior, y repite `cloud start` |
| AWS rechaza un recurso por el plan gratuito | El motivo aparece en pantalla. Las alternativas son pasar al plan de pago o presentar en K3s |
| `cloud stop` no puede respaldar (la base no responde, falta PostgreSQL o falta el clúster) | No elimina nada y sigue cobrando. Repite el comando; si persiste, crea una instantánea del disco `travelmind-datos` en la consola de EC2 con un administrador y, cuando esté completada, `travelmind cloud stop --sin-respaldo`. Sin la instantánea se pierden los datos desde el último respaldo |
| `cloud start` avisa de «un apagado sin terminar» | Ejecuta `travelmind cloud stop` hasta que diga que está apagado y vuelve a encender |
| `cloud stop` dice «Quedaron sin borrar, sin costo» | Lo que se cobra ya no existe. Un administrador debe borrar esos recursos en la consola |
| `cloud stop` no puede borrar `DataVolume` | Con el respaldo ya en S3: `aws ec2 delete-volume --volume-id ID --profile travelmind --region us-east-1`, y repite `cloud stop` |
| `cloud stop` dice «siguen existiendo y pueden cobrarse» | Bórralos en la consola con un administrador; después, repite el comando hasta que diga que está apagado |
| No puedes entrar con `travelmind-deployer` y hay algo encendido | La CLI no admite otra identidad. Un administrador puede restablecer su contraseña o su MFA, sin borrar el usuario, y conservar los datos ([procedimiento](EMERGENCIA.md)) |
| Quieres confirmar que no hay cobros | `travelmind cloud status` y, en la consola, Facturación |
