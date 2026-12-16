// AWS se sustituye: se prueba que el alta de permisos se detiene ante cualquier error y no deja nada a medias.
import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';

const real = await import('./lib.mjs');
let calls, replies, accept, said;
const ok = (out) => ({ code: 0, out: JSON.stringify(out), err: '' });
const error = (err) => ({ code: 254, out: '', err });
const stack = (StackStatus) => ok({ Stacks: [{ StackStatus }] });

function capture(program, args) {
  calls.push(args.join(' '));
  const reply = replies[args[1]];
  return typeof reply === 'function' ? reply(args) : reply;
}
mock.module('./lib.mjs', { namedExports: { ...real, capture, say: (text) => said.push(text), sleep: async () => {}, confirm: async () => accept } });
const { buildTemplate, create } = await import('../deploy/aws/iam/crear-acceso.mjs');

/** Primera consulta por nombre: no existe. Después, por identificador: los estados indicados, en orden. */
const progress = (...statuses) => (args) => (args[3] === 'ID' ? stack(statuses.shift()) : error('Stack does not exist'));
const writes = () => calls.filter((c) => !/get-caller-identity|validate-template|describe-/.test(c));

beforeEach(() => {
  calls = [];
  said = [];
  accept = true;
  replies = {
    'get-caller-identity': ok({ Arn: 'arn:aws:iam::111122223333:root', Account: '111122223333' }),
    'validate-template': ok({}),
    'describe-stacks': progress('CREATE_IN_PROGRESS', 'CREATE_COMPLETE'),
    'create-stack': ok({ StackId: 'ID' }),
    'update-stack': ok({ StackId: 'ID' }),
    'describe-stack-events': ok({ StackEvents: [{ LogicalResourceId: 'NodeRole', ResourceStatus: 'CREATE_FAILED', ResourceStatusReason: 'ya existe' }] }),
  };
});

test('la plantilla reúne usuario, políticas y roles sin incluir la cuenta', () => {
  const template = buildTemplate();
  assert.equal(template.match(/Type: AWS::IAM::(User|ManagedPolicy|Role)$/gm).length, 6);
  assert.doesNotMatch(template, /__ACCOUNT_ID__|AccessKey|LoginProfile/);
});

test('crea todo con una sola petición que se deshace si falla', async () => {
  await create();
  assert.equal(writes().length, 1);
  assert.match(writes()[0], /create-stack .*--on-failure DELETE/);
  assert.match(said.at(-1), /Listo/);
});

for (const [name, change] of Object.entries({
  'no hay sesión': () => (replies['get-caller-identity'] = error('expirada')),
  'la plantilla no es válida': () => (replies['validate-template'] = error('inválida')),
  'no se puede consultar la pila': () => (replies['describe-stacks'] = error('sin red')),
  'hay otra operación en curso': () => (replies['describe-stacks'] = stack('CREATE_IN_PROGRESS')),
}))
  test(`no escribe nada si ${name}`, async () => {
    change();
    await assert.rejects(create());
    assert.deepEqual(writes(), []);
  });

test('no escribe nada sin confirmación', async () => {
  accept = false;
  await create();
  assert.deepEqual(writes(), []);
});

test('informa el motivo cuando AWS deshace la creación', async () => {
  replies['describe-stacks'] = progress('CREATE_IN_PROGRESS', 'DELETE_IN_PROGRESS', 'DELETE_COMPLETE');
  await assert.rejects(create(), /no quedó ningún recurso[\s\S]*NodeRole: ya existe/);
});

test('avisa si AWS no pudo deshacer la creación', async () => {
  replies['describe-stacks'] = progress('DELETE_FAILED');
  await assert.rejects(create(), /RECURSOS PARCIALES/);
});

test('si ya existe, actualiza; y si falla, AWS restaura lo anterior', async () => {
  replies['describe-stacks'] = (args) => stack(args[3] === 'ID' ? 'UPDATE_ROLLBACK_COMPLETE' : 'CREATE_COMPLETE');
  await assert.rejects(create(), /restauró la versión anterior/);
  assert.match(writes()[0], /update-stack/);
});
