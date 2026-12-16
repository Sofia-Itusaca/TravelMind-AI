// AWS, Docker y Kubernetes se sustituyen: se prueba el orden de las operaciones y las protecciones, no AWS.
// Uso: npm test
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, mock, test } from 'node:test';

const real = await import('./lib.mjs');
const STATE = mkdtempSync(join(tmpdir(), 'travelmind-'));
let calls, state;

const ok = (out = '') => ({ code: 0, out: typeof out === 'string' ? out : JSON.stringify(out), err: '', raw: Buffer.from('copia') });
const error = (err) => ({ code: 1, out: '', err });

function capture(program, args, options = {}) {
  const line = [program, ...args].join(' ');
  calls.push(line);
  if (line.includes('get-caller-identity')) return ok({ Arn: state.arn, Account: '111122223333' });
  if (line.includes('describe-stacks')) {
    const status = state.stacks[args[args.indexOf('--stack-name') + 1]];
    return status
      ? ok({ Stacks: [{ StackStatus: status, CreationTime: new Date().toISOString(), Outputs: [{ OutputKey: 'BackupBucket', OutputValue: 'cubo' }] }] })
      : error('Stack does not exist');
  }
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
  if (line.includes('pg_restore --list')) return ok('1; 0 1 TABLE DATA trip users trip');
  if (line.includes('psql')) return ok('5');
  return ok();
}
function run(program, args) {
  calls.push([program, ...args].join(' '));
  if (args[1] === 'deploy') state.stacks[args[args.indexOf('--stack-name') + 1]] = 'CREATE_COMPLETE';
  if (args[0] === 's3' && args[2].startsWith('s3://')) writeFileSync(args[3], state.downloaded);
  return { code: args[0] === 's3' ? state.s3 : 0 };
}
mock.module('./lib.mjs', { namedExports: { ...real, STATE, capture, run, say: () => {}, sleep: async () => {} } });
const { cloud } = await import('./cloud.mjs');

const called = (text) => calls.findIndex((c) => c.includes(text));
beforeEach(() => {
  calls = [];
  state = {
    arn: 'arn:aws:iam::111122223333:user/ana', stacks: { 'travelmind-base': 'CREATE_COMPLETE', 'travelmind-app': 'CREATE_COMPLETE' },
    undeletable: [], left: null, cluster: true, dump: ok(), s3: 0, downloaded: 'copia',
  };
});

test('rechaza la cuenta root sin consultar ni crear nada más', async () => {
  state.arn = 'arn:aws:iam::111122223333:root';
  for (const command of ['start', 'stop', 'status']) await assert.rejects(cloud([command, '--yes'], ''), /root/);
  assert.ok(calls.every((c) => c.includes('get-caller-identity')));
});

test('stop respalda, verifica y solo después elimina; conserva la pila base', async () => {
  await cloud(['stop', '--yes'], '');
  assert.ok(called('pg_dump') >= 0 && called('pg_dump') < called('s3 cp'));
  assert.ok(called('s3 cp') < called('delete-stack'));
  assert.deepEqual(Object.keys(state.stacks), ['travelmind-base']);
});

const failures = {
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

test('stop no hace nada si ya está apagado', async () => {
  delete state.stacks['travelmind-app'];
  await cloud(['stop', '--yes'], '');
  assert.equal(called('delete-stack'), -1);
});
