# Encender y apagar en AWS

## 1. Crear tu usuario (una sola vez)

La CLI rechaza la cuenta root. En la [consola de IAM](https://console.aws.amazon.com/iam/), con tu cuenta:

1. **Usuarios → Crear usuario**. Nombre: `travelmind-admin`. Marca el acceso a la consola de administración de AWS.
2. **Permisos → Adjuntar políticas directamente** → `AdministratorAccess`. Desplegar EKS exige crear redes, roles y
   clústeres; por eso es amplio. No crees claves de acceso.
3. Abre el usuario → **Credenciales de seguridad → Asignar dispositivo MFA**.
4. Cierra la sesión root de la consola y entra con `travelmind-admin`.

No reutilices usuarios de otros proyectos.

## 2. Iniciar sesión en la terminal

```
aws login --profile travelmind --region us-east-1
aws sts get-caller-identity --profile travelmind
```

La segunda orden debe terminar en `user/travelmind-admin`, no en `root`.

## 3. Encender

```
travelmind cloud start --email tu-correo
```

Muestra el costo, pide confirmación, tarda de 15 a 25 minutos y termina con la URL `https://….cloudfront.net`.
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
| AWS rechaza un recurso por el plan gratuito | El motivo aparece en pantalla. Las alternativas son pasar al plan de pago o presentar en K3s |
| La base no responde al apagar | `travelmind cloud stop --sin-respaldo`, que pierde los datos desde el último respaldo |
| Quieres confirmar que no hay cobros | `travelmind cloud status` y, en la consola, Facturación |
