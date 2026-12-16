# Permisos de travelmind-deployer

Fecha: 2026-12-15. Políticas: [travelmind-red.json](../../deploy/aws/iam/travelmind-red.json) y
[travelmind-plataforma.json](../../deploy/aws/iam/travelmind-plataforma.json). `__ACCOUNT_ID__` se sustituye al crearlas.

**Nada de esto se ha aplicado en AWS.** Las simulaciones demuestran qué decide la política ante una petición dada. No
demuestran qué peticiones harán CloudFormation y EKS: eso solo lo confirma el primer despliegue (sección 6).

## 1. Verificación

| Comprobación | Resultado |
|---|---|
| Acciones y condiciones contra la referencia oficial de autorización de AWS | Todas existen y son admitidas |
| Permisos que declaran los recursos de CloudFormation usados | Los de crear y borrar, concedidos o descartados con motivo (sección 5) |
| IAM Access Analyzer | 0 hallazgos en ambas |
| Tamaño sin espacios en blanco, como lo [mide AWS](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_iam-quotas.html) (máximo 6144) | `travelmind-red` 6067; `travelmind-plataforma` 6140 |
| Simulaciones | 357 decisiones correctas: 157 permitidas y 200 denegadas |
| Plantilla de alta: políticas incluidas | Idénticas a los dos JSON |
| Registro de AWS (CloudTrail) del 10 al 15 de diciembre de 2026, en las 17 regiones habilitadas | Ninguna operación de escritura, salvo dos inicios de sesión en la consola |
| Permisos para quitar etiquetas | 0 en ambas políticas |
| Prueba de control: las mismas simulaciones con las políticas anteriores | Detectan los 7 lanzamientos indebidos que antes se permitían |

Para repetirlo: `node deploy/aws/iam/comprobar.mjs PERFIL`. Solo evalúa texto.

### Identidad que acepta la CLI

`cloud start`, `stop`, `status` y `logs` comparan la respuesta de `sts:GetCallerIdentity` con el ARN exacto
`arn:aws:iam::CUENTA:user/travelmind-deployer`. Con cualquier otra identidad, o si la respuesta falta o no se entiende, se detienen
sin hacer otra petición. [cloud.test.mjs](../../cli/cloud.test.mjs) cubre root, otros usuarios, nombres parecidos, roles, sesiones federadas y
respuestas no válidas, con AWS simulado.

Es una protección contra errores, no una frontera de seguridad: lo que cada identidad puede hacer lo decide IAM. La CLI no fija el número de
cuenta, porque el repositorio es público; muestra los cuatro últimos dígitos antes de continuar.

## 2. Qué cambió

| Punto | Antes | Ahora |
|---|---|---|
| Crear recursos EC2 | Cualquiera en la región | Solo con la etiqueta `project=travelmind`, y dentro de una VPC que ya la tenga |
| Balanceadores | `elasticloadbalancing:*` | 13 acciones de escritura limitadas por etiqueta; lectura en la región |
| CloudFront | `Resource: "*"` | Crear exige la etiqueta; leer, cambiar y borrar, solo lo propio |
| EKS | `eks:*` | Solo el clúster `travelmind`; crear el clúster o sus nodos exige la etiqueta |
| Roles | Crear, borrar y cambiar roles `travelmind-app-*` | Ninguna escritura: solo entregar tres roles fijos |
| S3 | Cubo y objetos mezclados | Separados. Un único objeto, sin permiso para borrarlo, y solo en esta cuenta |

### Etiqueta de control `project`

De esta etiqueta depende qué puede administrar y borrar el usuario. Una revisión posterior encontró dos formas de perderla:

| Permiso | Problema | Corrección |
|---|---|---|
| `ec2:DeleteTags` | Permitía quitar `project` de un recurso propio, que `cloud stop` ya no habría podido borrar | Eliminado |
| `elasticloadbalancing:AddTags` | Permitía cambiar `project` a otro valor en un balanceador existente | Solo se concede durante la creación |

Además, la denegación explícita `EtiquetaFija` impide asignar a `project` un valor distinto de `travelmind`, aunque otra
política lo permitiera.

**Por qué se elimina `ec2:DeleteTags` en lugar de restringirlo con `aws:TagKeys`.** Ni `cloud start` ni `cloud stop` cambian
etiquetas, y en la referencia de AWS `DeleteVolume` y `DeleteLaunchTemplate` son permisos independientes de él. Sin el
permiso tampoco se pueden quitar etiquetas normales.

| Simulación | Resultado |
|---|---|
| Quitar una etiqueta normal de un recurso de TravelMind | Denegado: no es necesario |
| Quitar `project`, sola, junto con otras o sin indicar claves | Denegado |
| Quitar etiquetas de recursos ajenos | Denegado |
| Cambiar `project` a otro valor en EC2, balanceadores, CloudFront, EKS, ECR, S3, Budgets y CloudFormation | Denegado |
| Permisos de `cloud stop` | 29 de 29 permitidos |

### De dónde recibe la etiqueta cada recurso

`cloud start` no usa `create-stack` ni `update-stack`, sino `aws cloudformation deploy`, que crea un conjunto de cambios y lo ejecuta.
Las dos pilas pasan por `deployStack()` con `--tags project=travelmind`. Esa es la forma correcta para `deploy`: con la de
`create-stack` (`Key=project,Value=travelmind`) se crearía una etiqueta llamada `Key`. Se comprobó ejecutando la CLI real contra un
servidor local: tanto al crear como al actualizar envía `Key=project`, `Value=travelmind`.

El origen de cada etiqueta procede de la propiedad `tagging` de los [esquemas públicos de CloudFormation](https://schema.cloudformation.us-east-1.amazonaws.com/CloudformationSchema.zip);
AWS advierte que la propagación [varía según el tipo de recurso](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-properties-resource-tags.html).

| Recurso | Origen de `project` | Al crear se exige | Al borrar se exige |
|---|---|---|---|
| VPC, puerta de enlace, tabla de rutas, subredes, grupo del balanceador, disco de datos | Pila | Etiqueta en la petición; y en la VPC, si se crea dentro de ella | Etiqueta del recurso |
| Unión de VPC y puerta de enlace, ruta y asociaciones | No admiten etiquetas | La de los recursos que unen | La misma |
| Reglas del grupo del balanceador | No se etiquetan | La del grupo | Se borran con el grupo |
| Regla del NodePort | No admite etiquetas en CloudFormation | `aws:eks:cluster-name` en el grupo del clúster | La misma |
| Clúster EKS | Pila | Etiqueta en la petición | Nombre `travelmind` |
| Grupo de nodos | `Tags` propia en `app.yaml`, además de la pila | Etiqueta en `CreateNodegroup` y nombre del clúster | Nombre del clúster |
| Complementos | Pila | Nombre del clúster | Nombre del clúster |
| Plantilla de lanzamiento | `TagSpecifications` propia: no recibe las de la pila | Etiqueta en la petición | Etiqueta del recurso |
| Instancia y su disco de arranque | `TagSpecifications` dentro de `LaunchTemplateData` | Etiqueta en la petición de EKS (sección 6) | Los borra EKS con su propio rol |
| Balanceador, grupo de destino y escucha | Pila | Etiqueta en la petición; la escucha, además, en el balanceador | Etiqueta del recurso |
| Distribución y origen de CloudFront | Pila | Etiqueta en la petición | Etiqueta del recurso |
| ECR, S3 y presupuesto | Pila | Nombre del recurso | `cloud stop` no los borra |

Todos los que la reciben de la pila declaran `tagOnCreate`: la etiqueta viaja en la misma petición de creación. Si faltara,
AWS denegaría la creación; no quedaría un recurso sin etiqueta que luego no se pudiera borrar.

Esta revisión corrigió dos huecos:

| Hueco | Corrección |
|---|---|
| `cloudformation:TagResource` solo cubría pilas. La referencia de AWS también lo define para los conjuntos de cambios, que `deploy` crea con etiquetas | Se añade `changeSet/awscli-*`. Es preventivo: la documentación no aclara si AWS llega a evaluarlo |
| `CrearReglas` admitía reglas etiquetadas, pero faltaba el `ec2:CreateTags` que EC2 exige en ese caso | Se permite etiquetar al crear la regla. Las plantillas no etiquetan reglas, así que no bloqueaba el despliegue |

[etiquetas.test.mjs](../../cli/etiquetas.test.mjs) falla si se añade a las plantillas un tipo de recurso sin clasificar o si el grupo de nodos pierde su etiqueta, y `cloud.test.mjs` si alguna pila se despliega sin la etiqueta.

### Grupo de nodos y etiquetas de EC2

Son dos autorizaciones independientes. Las etiquetas del grupo de nodos [no se propagan](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-eks-nodegroup.html) a EC2.

| Petición | Etiqueta | Permiso |
|---|---|---|
| `eks:CreateNodegroup` | `Tags` del grupo de nodos | Antes bastaba el nombre del clúster. Ahora `CrearNodos` exige `aws:RequestTag/project=travelmind` |
| `ec2:CreateTags` al lanzar el nodo | `TagSpecifications` de la plantilla de lanzamiento | `EtiquetarNodo`: solo instancias y discos, solo durante `RunInstances` y solo con `project=travelmind` |
| `ec2:CreateTags` en el resto | Pila, o la propia plantilla | `EtiquetarAlCrear`: nueve operaciones exactas y la misma etiqueta. Antes admitía cualquier `Create*` sin exigirla |

### `ec2:DeleteTags`: no se concede

| Operación | Esquemas que lo declaran | ¿Hace falta aquí? |
|---|---|---|
| Crear | Grupo de nodos | No hay motivo conocido: no hay etiquetas que quitar |
| Actualizar | VPC, subred, puerta de enlace, tabla de rutas, grupo de seguridad, disco y plantilla de lanzamiento | Solo si se quitara una etiqueta de las plantillas. `cloud start` no lo hace |
| Borrar | Disco y plantilla de lanzamiento | La API no lo exige: `DeleteVolume` y `DeleteLaunchTemplate` son permisos independientes |

Los esquemas declaran lo que un recurso **puede** usar, no lo que usa siempre, y no se encontró documentación que lo aclare. Por eso no se
añade. Si AWS lo denegara, [propuesta-quitar-etiquetas.json](../../deploy/aws/iam/propuesta-quitar-etiquetas.json) contiene la autorización mínima, ya simulada. El alta no
la incluye. Solo vale para discos y plantillas de TravelMind, a través de CloudFormation y sin tocar `project`.

Límites de la propuesta: no serviría si CloudFormation intentara quitar también `project`, y no cubre el grupo de nodos, porque no se sabe
sobre qué recurso se pediría. En ambos casos habría que partir del error real.

### Qué queda después de `cloud stop`

| Recurso | Costo |
|---|---|
| Clúster, nodo, discos, IP pública y balanceador | Se eliminan. El disco de arranque, con la instancia (`DeleteOnTermination`) |
| CloudFront y red | Se eliminan. No cobran por hora |
| ECR: cuatro repositorios, tres imágenes como máximo en cada uno | Unos 0,05 USD al mes: cada versión ocupa 141 MB comprimida, a 0,10 USD por GB |
| S3: un respaldo y sus versiones anteriores, que caducan a los 30 días | Menos de 0,01 USD al mes con los datos de demostración |

Kubernetes no puede dejar nada suelto: no hay servicios `LoadBalancer`, el disco es fijo y el rol del controlador no puede crear discos.

La revisión del código corrigió dos fallos:

- **Un recurso gratuito podía mantener encendido el clúster.** La plantilla de lanzamiento depende del clúster: si fallara su borrado,
  CloudFormation conservaría también el clúster, a 0,10 USD por hora. Ahora, tras dos intentos, `cloud stop` suelta solo los recursos de red y la
  plantilla que sigan fallando, informa cuáles son y elimina el resto. Nunca suelta un recurso que se cobra.
- **`cloud stop` podía decir «Ya está apagado» sin comprobarlo.** Ahora `stop` y `status` buscan siempre clústeres, instancias, discos y
  balanceadores, por `project` y por la etiqueta de EKS, aunque la pila ya no exista.

### Reglas de grupos de seguridad

`CrearReglas` **no permitía tocar grupos ajenos**. Según la [referencia de autorización de EC2](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonec2.html),
el grupo (`security-group`) es un recurso obligatorio de la petición, y solo se conceden los de TravelMind y el de su clúster.
La regla (`security-group-rule`) solo se evalúa si la petición la etiqueta.

Era más amplio de lo necesario, así que ahora exige `project=travelmind` en las reglas que se creen con etiquetas.

### Lanzamiento de instancias

`ec2:RunInstances` sí era demasiado amplio: permitía lanzar en redes ajenas y sin etiqueta. No se puede eliminar, porque
[EKS lo exige](https://docs.aws.amazon.com/eks/latest/userguide/launch-templates.html) a quien crea un grupo de nodos con plantilla etiquetada. Ahora cada recurso tiene su condición:

| Recurso | Condición |
|---|---|
| Instancia y disco | Etiqueta `project=travelmind` en la petición, y tipo `m7i-flex.large` |
| Subred | Debe tener `project=travelmind` |
| Grupo de seguridad | Debe ser el del clúster `travelmind`, cuya etiqueta `aws:eks:cluster-name` solo puede poner AWS |

La subred no basta: si se omite, AWS no la evalúa y usa la red predeterminada. El grupo de seguridad se evalúa siempre
y pertenece a una VPC, por lo que cierra ese caso. Para que el grupo figure en la petición, `app.yaml` lo indica ahora en la
plantilla de lanzamiento; es el mismo que EKS asigna por defecto.

| Simulación de la petición completa | Resultado |
|---|---|
| Crear reglas en grupos de TravelMind y en el de su clúster | Permitido |
| Crear, quitar o describir reglas en grupos de otro proyecto, de otro clúster o sin etiquetas | Denegado |
| Crear reglas en un grupo ajeno etiquetándolas como propias | Denegado |
| Lanzar el nodo en la red de TravelMind | Permitido |
| Lanzar en una subred ajena, en la red predeterminada o con un grupo ajeno | Denegado |
| Lanzar sin etiqueta, con otro `project` o con el disco sin etiqueta | Denegado |
| Permisos de `cloud start` y `cloud stop` | Todos permitidos |

### Alta sin recursos a medias

La guía encadenaba comandos que PowerShell seguía ejecutando aunque uno fallara. Ahora
[crear-acceso.mjs](../../deploy/aws/iam/crear-acceso.mjs) crea el usuario, las políticas y los roles en una sola pila de CloudFormation, que se
elimina entera si algo falla. Las pruebas, con AWS sustituido, cubren sesión caducada, plantilla inválida, falta de confirmación,
error durante la creación y fallo al deshacerla.

### Rol del controlador de discos

| Recurso | Origen de `project=travelmind` |
|---|---|
| Instancia del nodo | `TagSpecifications` de la plantilla de lanzamiento. EKS no copia a las instancias las etiquetas de la pila |
| Disco de datos | Etiqueta de la pila, que CloudFormation aplica al crearlo. Sin ella, `travelmind-deployer` no podría crearlo |

| Simulación con la política de `roles.yaml` | Resultado |
|---|---|
| Conectar y separar el disco de TravelMind en su nodo | Permitido |
| Conectar o separar un disco ajeno o sin etiquetas, o usar una instancia ajena | Denegado |
| Crear, borrar, copiar o modificar discos | Denegado: el disco ya existe y no lo gestiona Kubernetes |

La auditoría también obligó a corregir la infraestructura:

- **Apagado incompleto.** CloudFormation no etiqueta las plantillas de lanzamiento, así que la política anterior no
  habría permitido borrarlas. Ahora la plantilla lleva la etiqueta de forma explícita.
- **Disco en uso.** El disco podía borrarse antes que el nodo que lo usa. Ahora se borra después.
- **Roles aparte.** Están en [roles.yaml](../../deploy/aws/roles.yaml), que un administrador despliega una vez. El del disco
  ya no usa la política administrada, que permite copiar cualquier disco de la cuenta.
- **Cabeceras de CloudFront.** Se usa la política administrada por AWS; sobran cuatro permisos que no admitían etiquetas.

## 3. Permitido

| Área | Alcance |
|---|---|
| CloudFormation | Pilas `travelmind-app` y `travelmind-base` |
| ECR | Repositorios `travelmind/*` |
| S3 | Cubo `travelmind-base-backups-*`; objeto `travelmind.dump` |
| EC2 y balanceadores | Lo etiquetado `project=travelmind`, en `us-east-1` |
| EKS | Clúster `travelmind`, con sus complementos, nodos e identidades |
| CloudFront | Distribuciones y orígenes etiquetados |
| Presupuesto | Aviso `travelmind` |

### Permisos de CloudFront

| Permiso | Para qué | Límite |
|---|---|---|
| `CreateDistribution`, `CreateVpcOrigin` | Crear la entrada HTTPS y su origen privado | Etiqueta obligatoria |
| `TagResource` | AWS lo exige al crear con etiquetas | Ver sección 5 |
| `Get*` (tres), `ListTagsForResource` | CloudFormation espera y comprueba el estado | Solo lo propio |
| `UpdateDistribution` | Hay que desactivar una distribución antes de borrarla | Solo lo propio |
| `UpdateVpcOrigin` | Cambiar el origen sin recrear la URL | Solo lo propio |
| `DeleteDistribution`, `DeleteVpcOrigin` | `cloud stop` | Solo lo propio |

### Acciones de IAM

| Acción | Decisión |
|---|---|
| `UpdateAssumeRolePolicy`, `CreateRole`, `AttachRolePolicy` | Eliminadas. IAM no permite limitar qué relación de confianza se escribe |
| `PassRole` | Tres roles exactos, cada uno solo hacia los servicios que lo usan |
| `CreateServiceLinkedRole` | Cinco servicios. AWS fija la confianza y los permisos de esos roles; el usuario no puede cambiarlos |

## 4. Denegado

| Área | Ejemplos simulados |
|---|---|
| Créditos y plan (denegación explícita) | Crear o unirse a una organización, Control Tower, Identity Center, pasar al plan de pago |
| Escalada | Claves de acceso, quitar MFA, modificar sus políticas, crear o cambiar roles, asumir o entregar roles ajenos |
| Costo | Otra región, lanzar directamente otro tipo de instancia, NAT Gateway, Fargate, RDS, soporte extendido de EKS |
| Otros proyectos | Leer, modificar o borrar VPC, discos, clústeres, imágenes, pilas, cubos o distribuciones ajenas |
| Respaldos | Borrar el respaldo o sus versiones |

## 5. Lo que AWS no permite restringir

| Permiso | Limitación | Riesgo que queda |
|---|---|---|
| Lecturas `ec2:Describe*` y `elasticloadbalancing:Describe*` | Casi ninguna admite alcance por recurso; se limitan a la región | Ver la configuración de red y balanceo de otros proyectos, y sus plantillas de lanzamiento, que pueden incluir datos de arranque. No se concede leer los de una instancia |
| `eks:CreateNodegroup` | Se exige la etiqueta, pero no admite condición sobre tipo ni número de nodos. Sin plantilla propia, los lanza EKS y no se aplica el límite de `ec2:RunInstances` | **Se podrían crear nodos más caros a través de EKS.** Los frenan la cuota de vCPU de la cuenta y el aviso de gasto |
| `ec2:RunInstances`, `ec2:CreateVolume` | IAM no limita cantidades | Varios nodos o discos del tipo permitido |
| `cloudfront:TagResource` | No distingue etiquetar al crear de etiquetar algo existente | Podría marcar como propia una distribución **sin** etiqueta `project`; una de otro proyecto etiquetado, no |
| `s3:PutBucketTagging` | Hace falta para crear el cubo con etiquetas, pero no admite condiciones sobre las etiquetas enviadas | Quitar o cambiar `project` en el cubo de respaldos. No afecta al control: el cubo se autoriza por nombre y `cloud stop` no lo borra |
| `ec2:RunInstances` con una interfaz de red ya existente | La subred puede no evaluarse y la documentación no aclara si se evalúa el grupo de seguridad | Usar una interfaz libre de otra red. El usuario no puede crearlas, así que tendría que existir antes |
| Instancias lanzadas a mano | No se concede `ec2:TerminateInstances`, porque el despliegue no lo usa | Llevarían la etiqueta, y `cloud stop` avisaría de ellas, pero tendría que terminarlas un administrador |
| `eks:CreateCluster` | No admite ARN; se exige etiqueta, región y soporte estándar | Crear un clúster con otro nombre, que luego no podría borrar |
| `ecr:GetAuthorizationToken`, `cloudformation:GetTemplateSummary`, `tag:GetResources` | No admiten recurso | Ninguno relevante: el token solo sirve para los repositorios permitidos |
| `s3:PutBucketPolicy`, `PutBucketPublicAccessBlock` | Necesarios para proteger el cubo; IAM no valida su contenido | Quien controle al usuario podría exponer el respaldo |
| Administración del clúster | Quien crea el clúster es su administrador | Desde un pod privilegiado podría usar los permisos de red del rol del nodo, que abarcan la cuenta |

### Declarados por CloudFormation y no concedidos

| Grupo | Motivo |
|---|---|
| Opciones de S3, VPN, Cognito, IPAM, tablas de S3, perfiles de instancia, grupos de conexión | No se usan |
| `kms:*` | Se cifra con claves administradas por AWS, que ya autorizan a la cuenta |
| `ec2:CreateSnapshot` | Solo haría falta al reemplazar el disco, algo que `cloud start` y `cloud stop` no hacen |
| Quitar etiquetas y cambiar la versión o configuración del clúster | El clúster es temporal: se recrea |
| `ec2:ReplaceRouteTableAssociation`, `ec2:ModifyVolumeAttribute` | Las subredes son nuevas, sin asociación previa, y el disco no cambia ese atributo |
| `sts:AssumeRole` para el origen de CloudFront | No se usa ningún rol propio. Si AWS lo exigiera, la creación fallaría y se revertiría |

## 6. Solo comprobable en el primer despliegue

Si algo de esto falla, `cloud start` o `cloud stop` mostrará un error de acceso. No amplía permisos por sí solo.

- **Que EKS incluya en su comprobación las etiquetas, la subred y el grupo de la plantilla.** AWS documenta que hace falta el permiso, pero no
  el contenido exacto de la petición. Si faltara alguno, se rechazaría el grupo de nodos. Habría que ver en el
  error qué recurso se denegó y ajustar solo esa condición.
- Que las etiquetas de la plantilla de lanzamiento cuenten como `aws:RequestTag` en la petición de EKS. AWS documenta que con ellas se
  evalúa `ec2:CreateTags`, pero no menciona `aws:RequestTag`. Si no contaran, se denegaría el grupo de nodos.
- Que los recursos reales reciban las etiquetas de la pila como declaran los esquemas. Si no, fallaría la creación.
- Que CloudFormation una sin conflicto la etiqueta de la pila y la propia del grupo de nodos, que tienen el mismo valor. AWS no documenta ese caso.
- Que la instancia reciba la etiqueta `project` de la plantilla. Sin ella, el disco no se conectaría y la base no arrancaría.
- Que el controlador de discos funcione sin acceso a los metadatos de la instancia, bloqueado a propósito. Según su
  [documentación](https://github.com/kubernetes-sigs/aws-ebs-csi-driver/blob/master/docs/install.md), obtiene esos datos de Kubernetes.
- Que el grupo del clúster lleve la etiqueta `aws:eks:cluster-name` en ese momento.
- Que CloudFormation no etiquete las reglas con otro valor de `project`. La plantilla no las etiqueta.
- Que CloudFormation no use `ec2:DeleteTags`. Sus esquemas lo declaran al crear el grupo de nodos y al borrar el disco y la
  plantilla de lanzamiento, aunque aquí no hay etiquetas que quitar. Si lo exigiera, la pila fallaría con un error
  de acceso visible; `cloud stop` apagaría igualmente el clúster, pero el disco de datos (unos 0,40 USD al mes) podría quedar; `AWS.md` explica cómo borrarlo.
- Si CloudFront retira a tiempo el grupo de seguridad que crea en la VPC. Si no, `cloud stop` avisaría de que la red
  sigue ahí. Esa red no tiene costo por hora, pero habría que borrarla con un administrador.
- Que las etiquetas que EKS pone a sus grupos de seguridad y de nodos coincidan con su documentación.
