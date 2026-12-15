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
  if (line.includes('delete-stack')) delete state.stacks[args[args.indexOf('--stack-name') + 1]];
  if (line.includes('describe-cluster')) return state.cluster ? ok({}) : error('ResourceNotFoundException');
  if (line.includes('get-resources')) return ok({ ResourceTagMappingList: [] });
  if (line.includes('pg_dump')) return state.dump;
  if (line.includes('pg_restore --list')) return ok('1; 0 1 TABLE DATA trip users trip');
  if (line.includes('psql')) return ok('5');
  return ok();
}
function run(program, args) {
  calls.push([program, ...args].join(' '));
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
    cluster: true, dump: ok(), s3: 0, downloaded: 'copia',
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

test('stop y start piden confirmación si no se usa --yes', async () => {
  for (const command of ['start', 'stop']) await assert.rejects(cloud([command], ''), /confirmación/);
  assert.equal(called('delete-stack'), -1);
  assert.equal(called('cloudformation deploy'), -1);
});

test('stop no hace nada si ya está apagado', async () => {
  delete state.stacks['travelmind-app'];
  await cloud(['stop', '--yes'], '');
  assert.equal(called('delete-stack'), -1);
});
