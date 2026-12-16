// Encendido y apagado en AWS. Dos pilas de CloudFormation:
//   travelmind-base  se conserva: imágenes (ECR), respaldos (S3) y alerta de gasto
//   travelmind-app   se cobra por hora: `cloud stop` la elimina por completo
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { backup, deploy, kubeClient, logs, SERVICES } from './kube.mjs';
import { capture, confirm, fail, llmSettings, run, say, sleep, STATE, waitForUrl } from './lib.mjs';

const REGION = 'us-east-1';
const BASE = 'travelmind-base';
const APP = 'travelmind-app';
const CLUSTER = 'travelmind';
const DEPLOYER = 'travelmind-deployer';
const BACKUP_KEY = 'travelmind.dump';
const KUBECONFIG = join(STATE, 'kubeconfig-eks');
const BACKUP = join(STATE, 'backups', 'eks.dump');
// Precios de us-east-1 consultados el 2026-12-15: EKS 0,10; m7i-flex.large 0,0958; NLB 0,0285; IPv4 0,005; discos 0,0027
const USD_PER_HOUR = 0.232;
const money = (n) => `${n.toFixed(2).replace('.', ',')} USD`;

const aws = (...args) => capture('aws', [...args, '--region', REGION, '--output', 'json']);
function must(message, ...args) {
  const result = aws(...args);
  if (result.code !== 0) fail(`${message}\n${result.err}`);
  return result.out ? JSON.parse(result.out) : null;
}

/** Única identidad admitida: el usuario de IAM exacto. Cualquier otra, o una respuesta que no se entienda, detiene la operación. */
function checkIdentity(profile, out) {
  let who;
  try {
    who = JSON.parse(out);
  } catch {
    // Se trata abajo como identidad no verificada.
  }
  if (typeof who?.Arn !== 'string' || !/^\d{12}$/.test(who.Account))
    fail('No se pudo verificar la identidad de AWS. No se hizo ninguna operación.');
  if (who.Arn !== `arn:aws:iam::${who.Account}:user/${DEPLOYER}`)
    fail(`El perfil "${profile}" usa "${who.Arn.split(':').pop()}". Solo se admite el usuario de IAM ${DEPLOYER}.\nNo se hizo ninguna operación. Sigue docs/deployment/AWS.md.`);
  return who.Account;
}

function login(profile) {
  process.env.AWS_PROFILE = profile; // también lo usa kubectl para autenticarse
  process.env.AWS_PAGER = '';
  process.env.AWS_CLI_FILE_ENCODING = 'UTF-8';
  const who = aws('sts', 'get-caller-identity');
  if (who.code !== 0)
    fail(`No hay una sesión de AWS válida con el perfil "${profile}".\nInicia sesión: aws login --profile ${profile} --region ${REGION}\n\n${who.err}`);
  const Account = checkIdentity(profile, who.out);
  say(`AWS: ${DEPLOYER}, cuenta terminada en ${Account.slice(-4)}, región ${REGION}`);
}

function stack(name) {
  const result = aws('cloudformation', 'describe-stacks', '--stack-name', name);
  if (result.code !== 0) {
    if (result.err.includes('does not exist')) return null;
    fail(`No se pudo consultar ${name}:\n${result.err}`);
  }
  const [s] = JSON.parse(result.out).Stacks;
  const out = Object.fromEntries((s.Outputs ?? []).map((o) => [o.OutputKey, o.OutputValue]));
  return { status: s.StackStatus, created: new Date(s.CreationTime), out };
}

function explainFailure(name) {
  const events = aws('cloudformation', 'describe-stack-events', '--stack-name', name, '--max-items', '200');
  if (events.code !== 0) return;
  const failed = JSON.parse(events.out).StackEvents.filter(
    (e) => e.ResourceStatus.endsWith('FAILED') && !/cancelled/i.test(e.ResourceStatusReason ?? ''),
  );
  for (const e of failed.slice(0, 5)) say(`  ${e.LogicalResourceId}: ${e.ResourceStatusReason}`);
}

/**
 * Las etiquetas de la pila llegan a cada recurso al crearlo, y las políticas de IAM las exigen. `deploy` usa la forma clave=valor:
 * con la de create-stack (Key=…,Value=…) crearía una etiqueta llamada "Key" y AWS denegaría la creación.
 */
function deployStack(name, file, params, ...extra) {
  const overrides = Object.entries(params).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`);
  const { code } = run('aws', [
    'cloudformation', 'deploy', '--region', REGION, '--stack-name', name, '--template-file', file,
    '--no-fail-on-empty-changeset', '--tags', 'project=travelmind', ...extra,
    ...(overrides.length ? ['--parameter-overrides', ...overrides] : []),
  ]);
  if (code !== 0) {
    explainFailure(name);
    fail(`No se pudo crear ${name}. Comprueba el estado con: travelmind cloud status`);
  }
  return stack(name).out;
}

// Sin costo propio. Si no se pueden borrar, se sueltan para que no impidan eliminar lo que sí se cobra.
const FREE = /^AWS::EC2::(LaunchTemplate|VPC|Subnet|SecurityGroup|SecurityGroupIngress|InternetGateway|VPCGatewayAttachment|RouteTable|Route|SubnetRouteTableAssociation)$/;

/** Recursos cuyo último estado es DELETE_FAILED. AWS devuelve primero los eventos más recientes. */
function failedDeletions(name) {
  const events = must('No se pudo consultar qué falló.', 'cloudformation', 'describe-stack-events', '--stack-name', name, '--max-items', '500').StackEvents;
  const last = new Map();
  for (const e of events) if (!last.has(e.LogicalResourceId)) last.set(e.LogicalResourceId, e);
  return [...last.values()].filter((e) => e.ResourceStatus === 'DELETE_FAILED' && e.ResourceType !== 'AWS::CloudFormation::Stack');
}

/**
 * Elimina la pila y espera. El segundo intento resuelve dependencias de red que AWS libera con retraso. El tercero conserva los
 * recursos gratuitos que sigan fallando: si no, AWS mantendría también el clúster del que dependen, que sí se cobra.
 */
async function deleteStack(name) {
  let kept = [];
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt === 3) {
      kept = failedDeletions(name).filter((e) => FREE.test(e.ResourceType));
      if (!kept.length) break;
    }
    must('No se pudo iniciar la eliminación.', 'cloudformation', 'delete-stack', '--stack-name', name,
      ...(kept.length ? ['--retain-resources', ...kept.map((e) => e.LogicalResourceId)] : []));
    let current;
    while ((current = stack(name))?.status === 'DELETE_IN_PROGRESS') {
      process.stdout.write('.');
      await sleep(20_000);
    }
    say('');
    if (!current) {
      if (kept.length) say(`Quedaron sin borrar, sin costo: ${kept.map((e) => `${e.LogicalResourceId} (${e.PhysicalResourceId})`).join(', ')}. Debe eliminarlos un administrador.`);
      return;
    }
    explainFailure(name);
  }
  fail(`AWS no pudo eliminar todo ${name} y puede seguir cobrando.\nRepite el comando o revisa CloudFormation en la consola.`);
}

function pushImages(registry) {
  const git = (...args) => capture('git', args);
  const head = git('rev-parse', '--short=12', 'HEAD');
  if (head.code !== 0) fail('Se necesita el repositorio Git para etiquetar las imágenes.');
  const tag = head.out + (git('status', '--porcelain').out ? `-${Date.now().toString(36)}` : '');
  const password = capture('aws', ['ecr', 'get-login-password', '--region', REGION]);
  if (password.code !== 0 || !password.out) fail(`No se pudo acceder a ECR:\n${password.err}`);
  // Sin `docker login`: guardaría el token en el Administrador de credenciales de Windows, que no admite más de 2560 bytes, y el
  // de ECR puede superarlos. Así solo lo recibe cada `docker push`, y la configuración de Docker no cambia.
  const auth = Buffer.from(`AWS:${password.out}`).toString('base64');
  const env = { ...process.env, DOCKER_AUTH_CONFIG: JSON.stringify({ auths: { [registry]: { auth } } }) };
  if (run('docker', ['compose', 'build']).code !== 0) fail('No se pudieron construir las imágenes.');
  for (const name of SERVICES) {
    const published = aws('ecr', 'describe-images', '--repository-name', `travelmind/${name}`, '--image-ids', `imageTag=${tag}`);
    if (published.code === 0) continue;
    const target = `${registry}/travelmind/${name}:${tag}`;
    if (run('docker', ['tag', `travelmind/${name}:dev`, target]).code || run('docker', ['push', '-q', target], { env }).code)
      fail(`No se pudo publicar ${name}. Si Docker indica que faltan credenciales, actualízalo: se necesita la versión 28.3 o posterior.`);
  }
  return tag;
}

function connect() {
  const result = aws('eks', 'update-kubeconfig', '--name', CLUSTER, '--kubeconfig', KUBECONFIG);
  if (result.code !== 0) fail(`No se pudo acceder al clúster:\n${result.err}`);
  return kubeClient(KUBECONFIG);
}

/** El disco de datos sigue en la cuenta. Si no se puede consultar, se detiene. */
const diskExists = () => must('No se pudo comprobar el disco. No se eliminó nada.', 'ec2', 'describe-volumes',
  '--filters', 'Name=tag:project,Values=travelmind', 'Name=tag:Name,Values=travelmind-datos').Volumes.length > 0;

/** Hay algo que respaldar si la base existe y tiene tablas. Si no se puede saber, se detiene. Sin pod, solo está vacía si nunca se conectó el disco. */
function hasData(kube) {
  const pod = kube.read('get', 'pod', 'postgres-0');
  if (pod.code !== 0) {
    if (!pod.err.includes('NotFound')) fail(`No se pudo consultar el clúster:\n${pod.err}`);
    const disk = kube.read('get', 'pv', 'travelmind-data');
    if (disk.code !== 0 && disk.err.includes('NotFound')) return false;
    fail(disk.code === 0 ? 'PostgreSQL no está en marcha, pero su disco puede tener datos.' : `No se pudo consultar el disco:\n${disk.err}`);
  }
  const count = kube.read('exec', 'postgres-0', '--', 'psql', '-U', 'postgres', '-d', 'travelmind', '-tAc',
    "select count(*) from pg_tables where schemaname = 'trip'");
  if (count.code !== 0) fail(`La base de datos no responde:\n${count.err}`);
  return count.out !== '0';
}

function saveBackup(bucket) {
  const kube = connect();
  if (!hasData(kube)) return say('La base está vacía: no hay datos que respaldar.');
  backup(kube, BACKUP);
  const local = `s3://${bucket}/${BACKUP_KEY}`;
  if (run('aws', ['s3', 'cp', BACKUP, local, '--region', REGION, '--only-show-errors']).code !== 0)
    fail('No se pudo subir el respaldo a S3.');
  const copy = `${BACKUP}.comprobacion`;
  if (run('aws', ['s3', 'cp', local, copy, '--region', REGION, '--only-show-errors']).code !== 0) fail('No se pudo verificar el respaldo.');
  const same = readFileSync(copy).equals(readFileSync(BACKUP));
  rmSync(copy);
  if (!same) fail('El respaldo de S3 no coincide con el original.');
  say('Respaldo guardado y verificado en S3.');
}

const commands = {
  async start(options) {
    const current = stack(APP);
    say(`\nSe creará o actualizará en AWS: un clúster EKS, un nodo m7i-flex.large, un balanceador, un disco y CloudFront.`);
    say(`Costo aproximado: ${money(USD_PER_HOUR)} por hora, ${money(USD_PER_HOUR * 24)} por día, hasta ejecutar: travelmind cloud stop`);
    if (!options.yes && !(await confirm('¿Crear los recursos?'))) return say('No se creó nada.');
    if (current?.status === 'DELETE_FAILED') fail('Hay un apagado sin terminar y puede quedar información sin respaldar. Ejecuta primero: travelmind cloud stop');
    if (current && /^ROLLBACK/.test(current.status) && !current.status.endsWith('IN_PROGRESS')) {
      say('Limpiando un intento anterior que no terminó…');
      await deleteStack(APP);
    } else if (current?.status.endsWith('IN_PROGRESS')) fail(`Hay una operación en curso (${current.status}). Espera a que termine.`);

    if (stack(BASE)?.status === 'ROLLBACK_COMPLETE') await deleteStack(BASE);
    const base = deployStack(BASE, 'deploy/aws/base.yaml', { AlertEmail: options.email });
    const tag = pushImages(base.Registry);
    const lists = must('No se encontró la lista de direcciones de CloudFront.', 'ec2', 'describe-managed-prefix-lists',
      '--filters', 'Name=prefix-list-name,Values=com.amazonaws.global.cloudfront.origin-facing');
    say('Creando la infraestructura. La primera vez tarda entre 15 y 25 minutos.');
    const app = deployStack(APP, 'deploy/aws/app.yaml', { CloudFrontPrefixList: lists.PrefixLists[0].PrefixListId });

    const { nodegroup } = must('No se pudo leer el grupo de nodos.', 'eks', 'describe-nodegroup', '--cluster-name', CLUSTER, '--nodegroup-name', app.NodegroupName);
    must('No se pudo conectar el balanceador con el nodo.', 'autoscaling', 'attach-load-balancer-target-groups',
      '--auto-scaling-group-name', nodegroup.resources.autoScalingGroups[0].name, '--target-group-arns', app.TargetGroup);

    rmSync(BACKUP, { force: true });
    const saved = aws('s3api', 'head-object', '--bucket', base.BackupBucket, '--key', BACKUP_KEY);
    if (saved.code === 0) must('No se pudo descargar el respaldo.', 's3api', 'get-object', '--bucket', base.BackupBucket, '--key', BACKUP_KEY, BACKUP);
    else if (!/404|Not Found/.test(saved.err)) fail(`No se pudo comprobar si hay un respaldo:\n${saved.err}`);
    deploy(connect(), {
      overlay: 'eks',
      edit: (yaml) =>
        yaml
          .replace(/image: travelmind\/([\w-]+):dev/g, `image: ${base.Registry}/travelmind/$1:${tag}`)
          .replace('__DATA_VOLUME_ID__', app.DataVolume),
      llm: llmSettings(),
      backupFile: existsSync(BACKUP) ? BACKUP : undefined,
    });
    say('Esperando a que la dirección pública responda…');
    await waitForUrl(`${app.Url}/api/v1/auth/me`, [401], 900);
    say(`\nTravelMind AI está en línea: ${app.Url}\nPara detener el gasto: travelmind cloud stop`);
  },

  async status() {
    const app = stack(APP);
    if (!app) {
      checkNothingLeft();
      return say('Apagado: no hay infraestructura con cobro por hora. Enciéndelo con: travelmind cloud start');
    }
    const hours = (Date.now() - app.created) / 3_600_000;
    say(`Infraestructura: ${app.status}`);
    say(`Encendido hace ${hours.toFixed(1)} h. Costo aproximado: ${money(hours * USD_PER_HOUR)} (estimación, no la factura)`);
    if (!app.out.Url) return;
    connect().show('get', 'pods,services,pvc');
    const ok = await waitForUrl(`${app.out.Url}/api/v1/auth/me`, [401], 0);
    say(`\n${app.out.Url} ${ok ? 'responde correctamente' : 'no responde'}`);
  },

  async logs(_, args) {
    if (!stack(APP)) fail('La aplicación está apagada en AWS.');
    logs(connect(), args);
  },

  async stop(options) {
    const app = stack(APP);
    if (!app) {
      checkNothingLeft();
      return say('Ya está apagado: no hay infraestructura con cobro por hora.');
    }
    say('\nSe respaldará la base de datos y se eliminarán: clúster, nodo, balanceador, disco, red y CloudFront.');
    say('Se conservan: código, imágenes en ECR y respaldos en S3 (unos centavos al mes). La próxima URL será distinta.');
    if (options['sin-respaldo']) say('ATENCIÓN: con --sin-respaldo se pierden los datos creados desde el último respaldo.');
    if (!options.yes && !(await confirm('¿Apagar y eliminar?'))) return say('No se eliminó nada.');
    const cluster = aws('eks', 'describe-cluster', '--name', CLUSTER);
    if (cluster.code !== 0 && !cluster.err.includes('ResourceNotFoundException')) fail(`No se pudo consultar el clúster:\n${cluster.err}`);
    // Sin clúster no se puede respaldar. Solo es seguro seguir si la pila nunca llegó a completarse o si el disco ya no existe.
    if (cluster.code !== 0 && !options['sin-respaldo'] && !/^(ROLLBACK|CREATE_FAILED)/.test(app.status) && diskExists())
      fail('El clúster ya no existe y no se puede respaldar la base. No se eliminó nada y AWS sigue cobrando.\nSi un apagado anterior no confirmó «Respaldo guardado y verificado en S3», crea antes una instantánea del disco travelmind-datos en la consola de EC2. Después: travelmind cloud stop --sin-respaldo');
    if (cluster.code === 0 && !options['sin-respaldo']) {
      try {
        saveBackup(stack(BASE).out.BackupBucket);
      } catch (error) {
        fail(`${error.message}\n\nNo se eliminó nada y AWS sigue cobrando. Si aceptas perder esos datos: travelmind cloud stop --sin-respaldo`);
      }
    }
    say('Eliminando la infraestructura. Suele tardar entre 10 y 20 minutos.');
    await deleteStack(APP);
    checkNothingLeft();
    say('Apagado. No quedan recursos con cobro por hora. Para volver a encender: travelmind cloud start');
  },
};

/** Busca lo que se cobra por hora. Además de `project`, usa la etiqueta que pone EKS, por si un nodo no recibió la nuestra. */
function checkNothingLeft() {
  const found = ['Key=project,Values=travelmind', `Key=eks:cluster-name,Values=${CLUSTER}`].flatMap((filter) =>
    must('No se pudo comprobar si queda algo encendido.', 'resourcegroupstaggingapi', 'get-resources', '--tag-filters', filter,
      '--resource-type-filters', 'eks:cluster', 'ec2:instance', 'ec2:volume', 'elasticloadbalancing:loadbalancer').ResourceTagMappingList);
  const pending = [...new Set(found.map((r) => r.ResourceARN.split(':').pop()))].filter(stillExists);
  if (pending.length) fail(`No hay pila, pero siguen existiendo y pueden cobrarse: ${pending.join(', ')}. Revísalo en la consola de AWS.`);
}

/** El índice de etiquetas conserva durante un rato recursos ya eliminados: se comprueba cada uno. */
function stillExists(id) {
  const name = id.split('/').pop();
  if (id.startsWith('instance/')) {
    const r = aws('ec2', 'describe-instances', '--instance-ids', name);
    return r.code === 0 && JSON.parse(r.out).Reservations.some((x) => x.Instances.some((i) => i.State.Name !== 'terminated'));
  }
  if (id.startsWith('volume/')) return aws('ec2', 'describe-volumes', '--volume-ids', name).code === 0;
  if (id.startsWith('cluster/')) return aws('eks', 'describe-cluster', '--name', name).code === 0;
  return aws('elbv2', 'describe-load-balancers', '--names', id.split('/').at(-2)).code === 0;
}

export async function cloud([command, ...rest], help) {
  if (!Object.hasOwn(commands, command ?? '')) fail(`Uso de cloud:\n\n${help}`);
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      profile: { type: 'string', default: process.env.TRAVELMIND_AWS_PROFILE ?? 'travelmind' },
      email: { type: 'string' },
      yes: { type: 'boolean', default: false },
      'sin-respaldo': { type: 'boolean', default: false },
    },
  });
  login(values.profile);
  await commands[command](values, positionals);
}
