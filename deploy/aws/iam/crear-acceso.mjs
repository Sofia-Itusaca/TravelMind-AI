// Reúne en una sola pila el usuario travelmind-deployer, sus dos políticas y los tres roles de EKS.
// CloudFormation la trata como una unidad: si algo falla, deshace todo lo que haya creado.
//   node deploy/aws/iam/crear-acceso.mjs revisar          solo genera la plantilla; no se conecta a AWS
//   node deploy/aws/iam/crear-acceso.mjs crear [perfil]   la crea o actualiza, previa confirmación (administrador)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { capture, confirm, fail, ROOT, say, sleep, STATE } from '../../../cli/lib.mjs';

const STACK = 'travelmind-acceso';
const MAX_TEMPLATE = 51_200; // límite de AWS para una plantilla enviada sin pasar por S3
const MAX_POLICY = 6_144;
const FILE = join(STATE, 'acceso.yaml');

function policy(id, name) {
  const text = JSON.stringify(JSON.parse(readFileSync(join(ROOT, 'deploy/aws/iam', `${name}.json`), 'utf8')));
  if (text.replaceAll('__ACCOUNT_ID__', '111122223333').replace(/\s/g, '').length > MAX_POLICY) fail(`${name} supera ${MAX_POLICY} caracteres.`);
  // JSON es YAML válido. La cuenta la pone CloudFormation, así que la plantilla no la contiene.
  const document = text.replace(/"[^"]*__ACCOUNT_ID__[^"]*"/g, (value) => `{"Fn::Sub":${value.replaceAll('__ACCOUNT_ID__', '${AWS::AccountId}')}}`);
  return `  ${id}:
    Type: AWS::IAM::ManagedPolicy
    Properties:
      ManagedPolicyName: ${name}
      PolicyDocument: ${document}
`;
}

export function buildTemplate() {
  const roles = readFileSync(join(ROOT, 'deploy/aws/roles.yaml'), 'utf8').replaceAll('\r\n', '\n').trimEnd();
  const template = `${roles}
${policy('NetworkPolicy', 'travelmind-red')}${policy('PlatformPolicy', 'travelmind-plataforma')}  Deployer: # sin contraseña ni claves: no puede iniciar sesión hasta que un administrador le asigne MFA y contraseña
    Type: AWS::IAM::User
    Properties:
      UserName: travelmind-deployer
      ManagedPolicyArns:
        - !Ref NetworkPolicy
        - !Ref PlatformPolicy
        - !Sub "arn:\${AWS::Partition}:iam::aws:policy/SignInLocalDevelopmentAccess"
`;
  if (Buffer.byteLength(template) > MAX_TEMPLATE) fail(`La plantilla supera ${MAX_TEMPLATE} bytes.`);
  return template;
}

export async function create(profile = 'default') {
  const aws = (...args) => capture('aws', [...args, '--region', 'us-east-1', '--profile', profile, '--output', 'json']);
  const must = (message, ...args) => {
    const result = aws(...args);
    if (result.code !== 0) fail(`${message}\n${result.err}`);
    return JSON.parse(result.out);
  };
  const describe = (id) => must('No se pudo consultar la pila. CloudFormation continúa por su cuenta: repite el comando para ver el resultado.',
    'cloudformation', 'describe-stacks', '--stack-name', id).Stacks[0];

  const { Arn, Account } = must('No hay una sesión de AWS válida. No se creó nada.', 'sts', 'get-caller-identity');
  must('AWS rechazó la plantilla. No se creó nada.', 'cloudformation', 'validate-template', '--template-body', `file://${FILE}`);

  const existing = aws('cloudformation', 'describe-stacks', '--stack-name', STACK);
  if (existing.code !== 0 && !existing.err.includes('does not exist')) fail(`No se pudo consultar ${STACK}. No se creó nada.\n${existing.err}`);
  const status = existing.code === 0 ? JSON.parse(existing.out).Stacks[0].StackStatus : null;
  if (status && !['CREATE_COMPLETE', 'UPDATE_COMPLETE', 'UPDATE_ROLLBACK_COMPLETE'].includes(status))
    fail(`La pila ${STACK} está en estado ${status}. No se cambió nada: espera a que termine o revísala en la consola.`);

  say(`Identidad: ${Arn.split(':').pop()}, cuenta terminada en ${Account.slice(-4)}`);
  say(`Se ${status ? 'actualizarán' : 'crearán'}: 1 usuario sin credenciales, 2 políticas y 3 roles. Sin costo.`);
  if (!(await confirm('¿Continuar?'))) return say('No se cambió nada.');

  const request = aws('cloudformation', status ? 'update-stack' : 'create-stack', '--stack-name', STACK, '--template-body', `file://${FILE}`,
    '--capabilities', 'CAPABILITY_NAMED_IAM', ...(status ? [] : ['--on-failure', 'DELETE']));
  if (request.err.includes('No updates are to be performed')) return say('Ya estaba al día.');
  if (request.code !== 0) fail(`AWS rechazó la petición. No se cambió nada.\n${request.err}`);

  const id = JSON.parse(request.out).StackId; // por identificador se puede consultar incluso después de eliminada
  let stack;
  do {
    await sleep(5_000);
    stack = describe(id);
  } while (/IN_PROGRESS$/.test(stack.StackStatus));
  if (['CREATE_COMPLETE', 'UPDATE_COMPLETE'].includes(stack.StackStatus)) return say('Listo. Continúa con el MFA y la contraseña en la consola de IAM.');

  const events = aws('cloudformation', 'describe-stack-events', '--stack-name', id);
  const reasons = events.code === 0
    ? JSON.parse(events.out).StackEvents.filter((e) => e.ResourceStatus.endsWith('FAILED')).map((e) => `  ${e.LogicalResourceId}: ${e.ResourceStatusReason}`).join('\n')
    : '';
  const outcome = {
    DELETE_COMPLETE: 'No se pudo crear. AWS deshizo todo: no quedó ningún recurso.',
    UPDATE_ROLLBACK_COMPLETE: 'No se pudo actualizar. AWS restauró la versión anterior.',
  };
  fail(`${outcome[stack.StackStatus] ?? `La pila quedó en ${stack.StackStatus} y PUEDE HABER RECURSOS PARCIALES. Elimínala en CloudFormation antes de reintentar.`}\n${reasons}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, profile] = process.argv.slice(2);
  try {
    if (!['revisar', 'crear'].includes(command)) fail('Uso: node deploy/aws/iam/crear-acceso.mjs revisar | crear [perfil]');
    mkdirSync(STATE, { recursive: true });
    writeFileSync(FILE, buildTemplate());
    say(`Plantilla: ${FILE}`);
    if (command === 'crear') await create(profile);
  } catch (error) {
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  }
}
