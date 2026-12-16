// AWS, Docker y Kubernetes se sustituyen: se prueba el orden de las operaciones y las protecciones, no AWS.
// Uso: npm test
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, mock, test } from 'node:test';

const real = await import('./lib.mjs');
const STATE = mkdtempSync(join(tmpdir(), 'travelmind-'));
let calls, state, environments;

const REGISTRY = '111122223333.dkr.ecr.us-east-1.amazonaws.com';
const TOKEN = 'f'.repeat(2732); // como el de ECR: no cabe en el almacén de credenciales de Windows
const ok = (out = '') => ({ code: 0, out: typeof out === 'string' ? out : JSON.stringify(out), err: '', raw: Buffer.from('copia') });
const error = (err) => ({ code: 1, out: '', err });

function capture(program, args, options = {}) {
  const line = [program, ...args].join(' ');
  calls.push(line);
  if (line.includes('get-caller-identity')) return state.identity ?? ok({ Arn: state.arn, Account: '111122223333' });
  if (line.includes('describe-stacks')) {
    const status = state.stacks[args[args.indexOf('--stack-name') + 1]];
    return status
      ? ok({ Stacks: [{ StackStatus: status, CreationTime: new Date().toISOString(), Outputs: [{ OutputKey: 'BackupBucket', OutputValue: 'cubo' }, { OutputKey: 'Registry', OutputValue: REGISTRY }] }] })
      : error('Stack does not exist');
  }
  if (line.includes('get-login-password')) return state.token;
  if (line.includes('describe-images')) return state.published ? ok({}) : error('ImageNotFoundException');
  if (line.includes('delete-stack')) {
    const name = args[args.indexOf('--stack-name') + 1];
    const blocked = state.undeletable.filter((e) => !args.includes(e.LogicalResourceId));
    if (blocked.length) state.stacks[name] = 'DELETE_FAILED';
    else delete state.stacks[name];
  }
  if (line.includes('describe-stack-events'))
    return ok({ StackEvents: [...state.undeletable, { LogicalResourceId: 'PublicA', ResourceType: 'AWS::EC2::Subnet', ResourceStatus: 'DELETE_COMPLETE' },
      { LogicalResourceId: 'PublicA', ResourceType: 'AWS::EC2::Subnet', ResourceStatus: 'DELETE_FAILED' }] });
  if (line.includes('describe-cluster')) return state.cluster ? ok({}) : error('ResourceNotFoundException');
  if (line.includes('describe-managed-prefix-lists')) return ok({ PrefixLists: [{ PrefixListId: 'pl-1' }] });
  if (line.includes('describe-nodegroup')) return error('fin de la prueba');
  if (line.includes('get-resources')) return ok({ ResourceTagMappingList: line.includes(state.left?.filter) ? [{ ResourceARN: state.left.arn }] : [] });
  if (line.includes('describe-instances')) return ok({ Reservations: [{ Instances: [{ State: { Name: 'running' } }] }] });
  if (line.includes('pg_dump')) return state.dump;
  if (line.includes('describe-volumes')) return state.volumes;
  if (line.includes('get pod postgres-0')) return state.pod;
  if (line.includes('get pv travelmind-data')) return state.disk;
  if (line.includes('pg_restore -f /dev/null')) return state.whole;
  if (line.includes('pg_restore --list')) return ok('1; 0 1 TABLE DATA trip users trip');
  if (line.includes('psql')) return state.tables;
  return ok();
}
function run(program, args, options = {}) {
  calls.push([program, ...args].join(' '));
  environments.push([args[0], options.env]);
  if (program === 'docker' && args[0] === 'push') return { code: state.push };
  if (args[1] === 'deploy') state.stacks[args[args.indexOf('--stack-name') + 1]] = 'CREATE_COMPLETE';
  if (args[0] === 's3' && args[2].startsWith('s3://')) writeFileSync(args[3], state.downloaded);
  return { code: args[0] === 's3' ? state.s3 : 0 };
}
mock.module('./lib.mjs', { namedExports: { ...real, STATE, capture, run, say: () => {}, sleep: async () => {} } });
const { cloud } = await import('./cloud.mjs');

const called = (text) => calls.findIndex((c) => c.includes(text));
beforeEach(() => {
  calls = [];
  environments = [];
  state = {
    arn: 'arn:aws:iam::111122223333:user/travelmind-deployer', identity: null, stacks: { 'travelmind-base': 'CREATE_COMPLETE', 'travelmind-app': 'CREATE_COMPLETE' },
    undeletable: [], left: null, cluster: true, dump: ok(), s3: 0, downloaded: 'copia', token: ok(TOKEN), published: true, push: 0,
    volumes: ok({ Volumes: [{ VolumeId: 'vol-1' }] }), pod: ok(), disk: ok(), whole: ok(), tables: ok('5'),
  };
});

// --- Identidad: solo travelmind-deployer ---
const COMMANDS = ['start', 'stop', 'status', 'logs'];
/** Los cuatro comandos se detienen tras la comprobación: una consulta de identidad cada uno y nada más. */
async function assertBlocked(message) {
  for (const command of COMMANDS) await assert.rejects(cloud([command, ...(command === 'logs' ? [] : ['--yes'])], ''), message);
  assert.equal(calls.length, COMMANDS.length);
  assert.ok(calls.every((c) => c.includes('get-caller-identity')));
}

test('acepta el usuario travelmind-deployer', async () => {
  await cloud(['status'], '');
  assert.ok(called('get-caller-identity') === 0 && called('describe-stacks') > 0);
});

const ARN = 'arn:aws:iam::111122223333';
const strangers = {
  'la cuenta root': `${ARN}:root`,
  'otro usuario de IAM': `${ARN}:user/ana`,
  'un usuario cuyo nombre empieza igual': `${ARN}:user/travelmind-deployer-2`,
  'un usuario cuyo nombre termina igual': `${ARN}:user/otro-travelmind-deployer`,
  'un usuario que solo difiere en mayúsculas': `${ARN}:user/Travelmind-Deployer`,
  'un usuario con el mismo nombre en otra ruta': `${ARN}:user/equipo/travelmind-deployer`,
  'un rol con el mismo nombre': `${ARN}:role/travelmind-deployer`,
  'un rol asumido con el mismo nombre': 'arn:aws:sts::111122223333:assumed-role/travelmind-deployer/travelmind-deployer',
  'otro rol cuya sesión lleva el mismo nombre': 'arn:aws:sts::111122223333:assumed-role/Admin/travelmind-deployer',
  'una sesión federada con el mismo nombre': 'arn:aws:sts::111122223333:federated-user/travelmind-deployer',
  'un ARN de una cuenta distinta de la informada': 'arn:aws:iam::999999999999:user/travelmind-deployer',
};
for (const [name, arn] of Object.entries(strangers))
  test(`rechaza ${name} sin consultar ni crear nada más`, async () => {
    state.arn = arn;
    await assertBlocked(/Solo se admite el usuario de IAM travelmind-deployer/);
  });

const unverifiable = {
  'la sesión caducó': [error('ExpiredToken'), /No hay una sesión de AWS válida/],
  'la respuesta está vacía': [ok(''), /No se pudo verificar la identidad/],
  'la respuesta no es JSON': [ok('<html>'), /No se pudo verificar la identidad/],
  'la respuesta es null': [ok('null'), /No se pudo verificar la identidad/],
  'falta el ARN': [ok({ Account: '111122223333' }), /No se pudo verificar la identidad/],
  'falta la cuenta': [ok({ Arn: `${ARN}:user/travelmind-deployer` }), /No se pudo verificar la identidad/],
};
for (const [name, [reply, message]] of Object.entries(unverifiable))
  test(`se detiene sin hacer nada si ${name}`, async () => {
    state.identity = reply;
    await assertBlocked(message);
  });


test('stop respalda, verifica y solo después elimina; conserva la pila base', async () => {
  await cloud(['stop', '--yes'], '');
  assert.ok(called('pg_dump') >= 0 && called('pg_dump') < called('s3 cp'));
  assert.ok(called('s3 cp') < called('delete-stack'));
  assert.deepEqual(Object.keys(state.stacks), ['travelmind-base']);
});

const NOT_FOUND = error('Error from server (NotFound): not found');
const failures = {
  'PostgreSQL no responde': () => (state.tables = error('connection refused')),
  'no se puede consultar el pod': () => (state.pod = error('Unable to connect to the server')),
  'falta el pod, pero existe el disco': () => (state.pod = NOT_FOUND),
  'falta el pod y no se puede consultar el disco': () => Object.assign(state, { pod: NOT_FOUND, disk: error('timeout') }),
  'el clúster desapareció y la pila llegó a completarse': () => (state.cluster = false),
  'un borrado a medias dejó el disco sin clúster': () => Object.assign(state, { cluster: false, stacks: { ...state.stacks, 'travelmind-app': 'DELETE_FAILED' } }),
  'no hay clúster y no se puede consultar el disco': () => Object.assign(state, { cluster: false, volumes: error('timeout') }),
  'la copia está cortada': () => (state.whole = error('could not read from input file: end of file')),
  'no se puede copiar la base': () => (state.dump = { ...error('sin conexión'), raw: Buffer.alloc(0) }),
  'falla la subida a S3': () => (state.s3 = 1),
  'la copia de S3 está dañada': () => (state.downloaded = 'otra cosa'),
};
for (const [name, prepare] of Object.entries(failures))
  test(`stop no elimina nada si ${name}`, async () => {
    prepare();
    await assert.rejects(cloud(['stop', '--yes'], ''), /No se eliminó nada/);
    assert.equal(called('delete-stack'), -1);
  });

for (const [name, prepare] of Object.entries({
  'la base no tiene tablas': () => (state.tables = ok('0')),
  'el encendido falló antes de conectar el disco': () => Object.assign(state, { pod: NOT_FOUND, disk: NOT_FOUND }),
  'un borrado a medias ya eliminó el clúster y el disco': () => Object.assign(state, { cluster: false, volumes: ok({ Volumes: [] }), stacks: { ...state.stacks, 'travelmind-app': 'DELETE_FAILED' } }),
  'el clúster nunca llegó a crearse': () => Object.assign(state, { cluster: false, stacks: { ...state.stacks, 'travelmind-app': 'ROLLBACK_COMPLETE' } }),
}))
  test(`stop elimina sin respaldar si ${name}`, async () => {
    prepare();
    await cloud(['stop', '--yes'], '');
    assert.equal(called('pg_dump'), -1);
    assert.ok(called('delete-stack') >= 0);
  });

test('start no borra un apagado sin terminar: exige cloud stop', async () => {
  state.stacks['travelmind-app'] = 'DELETE_FAILED';
  await assert.rejects(cloud(['start', '--yes'], ''), /cloud stop/);
  assert.equal(called('delete-stack'), -1);
});

test('stop --sin-respaldo elimina aunque la base no responda', async () => {
  state.dump = error('sin conexión');
  await cloud(['stop', '--yes', '--sin-respaldo'], '');
  assert.ok(called('delete-stack') >= 0);
});

const cannotDelete = (LogicalResourceId, type) => ({ LogicalResourceId, ResourceType: `AWS::${type}`, ResourceStatus: 'DELETE_FAILED', PhysicalResourceId: 'x-1' });
test('stop suelta un recurso gratuito que no se puede borrar, para que el clúster sí se elimine', async () => {
  state.undeletable = [cannotDelete('NodeTemplate', 'EC2::LaunchTemplate')];
  await cloud(['stop', '--yes'], '');
  const deletes = calls.filter((c) => c.includes('delete-stack'));
  assert.equal(deletes.length, 3);
  assert.match(deletes[2], /--retain-resources NodeTemplate --region/); // PublicA falló antes, pero ya se borró
  assert.ok(!state.stacks['travelmind-app']);
});

test('stop nunca suelta un recurso que se cobra: avisa', async () => {
  for (const [id, type] of [['DataVolume', 'EC2::Volume'], ['Cluster', 'EKS::Cluster'], ['Balancer', 'ElasticLoadBalancingV2::LoadBalancer']]) {
    calls = [];
    state.stacks['travelmind-app'] = 'CREATE_COMPLETE';
    state.undeletable = [cannotDelete(id, type)];
    await assert.rejects(cloud(['stop', '--yes'], ''), /puede seguir cobrando/);
    assert.equal(called('--retain-resources'), -1);
  }
});

for (const filter of ['Key=project', 'Key=eks:cluster-name'])
  test(`sin pila, stop y status avisan de un nodo encendido (${filter})`, async () => {
    delete state.stacks['travelmind-app'];
    state.left = { filter, arn: 'arn:aws:ec2:us-east-1:111122223333:instance/i-1' };
    for (const command of ['stop', 'status']) await assert.rejects(cloud([command, '--yes'], ''), /instance\/i-1/);
  });

test('stop y start piden confirmación si no se usa --yes', async () => {
  for (const command of ['start', 'stop']) await assert.rejects(cloud([command], ''), /confirmación/);
  assert.equal(called('delete-stack'), -1);
  assert.equal(called('cloudformation deploy'), -1);
});

for (const [name, stacks] of Object.entries({ crear: {}, actualizar: { 'travelmind-base': 'CREATE_COMPLETE', 'travelmind-app': 'CREATE_COMPLETE' } }))
  test(`start etiqueta las dos pilas al ${name}`, async () => {
    state.stacks = stacks;
    await assert.rejects(cloud(['start', '--yes'], ''), /grupo de nodos/); // se detiene después de las dos pilas
    const deploys = calls.filter((c) => c.includes('cloudformation deploy'));
    assert.deepEqual(deploys.map((c) => c.match(/--stack-name (\S+)/)[1]), ['travelmind-base', 'travelmind-app']);
    for (const c of deploys) assert.match(c, / --tags project=travelmind( --|$)/);
  });

test('start entrega el token de ECR solo a docker push, sin guardarlo ni mostrarlo', async () => {
  state.published = false;
  await assert.rejects(cloud(['start', '--yes'], ''), /grupo de nodos/); // las imágenes ya se publicaron
  const pushes = environments.filter(([command]) => command === 'push');
  assert.equal(pushes.length, 4);
  for (const [, env] of pushes) {
    const { DOCKER_AUTH_CONFIG, ...rest } = env;
    const { auths } = JSON.parse(DOCKER_AUTH_CONFIG);
    assert.deepEqual(Object.keys(auths), [REGISTRY]);
    assert.equal(Buffer.from(auths[REGISTRY].auth, 'base64').toString(), `AWS:${TOKEN}`);
    assert.deepEqual(rest, { ...process.env }); // Docker conserva el resto de su entorno
  }
  assert.ok(environments.every(([command, env]) => command === 'push' || !env?.DOCKER_AUTH_CONFIG));
  assert.equal(process.env.DOCKER_AUTH_CONFIG, undefined);
  assert.equal(called('docker login'), -1);
  assert.equal(called(TOKEN), -1);
});

for (const [name, prepare] of Object.entries({
  'ECR no entrega el token': () => (state.token = error('denegado')),
  'el token llega vacío': () => (state.token = ok()),
  'no se puede publicar una imagen': () => Object.assign(state, { published: false, push: 1 }),
}))
  test(`start no crea la infraestructura si ${name}`, async () => {
    state.stacks = {};
    prepare();
    await assert.rejects(cloud(['start', '--yes'], ''), (e) => /No se pudo (acceder a ECR|publicar)/.test(e.message) && !e.message.includes(TOKEN));
    assert.equal(called('--stack-name travelmind-app --template-file'), -1);
  });

test('stop no hace nada si ya está apagado', async () => {
  delete state.stacks['travelmind-app'];
  await cloud(['stop', '--yes'], '');
  assert.equal(called('delete-stack'), -1);
});
