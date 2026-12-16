// Despliegue en Kubernetes. Lo comparten K3s local y EKS.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { capture, fail, run, say } from './lib.mjs';

const NS = 'travelmind';
export const SERVICES = ['frontend', 'trip-service', 'agent-service', 'travel-data-service'];

/** Siempre usa un kubeconfig propio: nunca toca el del usuario ni otros clústeres. */
export function kubeClient(kubeconfig) {
  const base = ['--kubeconfig', kubeconfig, '-n', NS];
  const read = (...args) => capture('kubectl', [...base, ...args]);
  const show = (...args) => run('kubectl', [...base, ...args]);
  const must = (message, ...args) => show(...args).code === 0 || fail(message);
  const apply = (text, verb = 'apply') => {
    const result = capture('kubectl', [...base, verb, '-f', '-'], { input: text });
    if (result.code !== 0) fail(`Kubernetes rechazó la configuración:\n${result.err}`);
  };
  return { read, show, must, apply, base };
}

function ensureSecrets(kube, llm) {
  const found = kube.read('get', 'secret', 'postgres', '-o', 'json');
  const secret = () => randomBytes(24).toString('hex');
  const decode = (data) => Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Buffer.from(v, 'base64').toString()]));
  let db, token;
  if (found.code === 0) {
    db = decode(JSON.parse(found.out).data);
    token = decode(JSON.parse(kube.read('get', 'secret', 'travel-data-service', '-o', 'json').out).data).INTERNAL_API_TOKEN;
  } else if (found.err.includes('NotFound')) {
    db = { POSTGRES_PASSWORD: secret(), TRIP_DB_PASSWORD: secret(), AGENT_DB_PASSWORD: secret() };
    token = secret();
  } else fail(`No se pudieron leer los secretos del clúster:\n${found.err}`);

  const url = (user, password) => `postgresql+psycopg://${user}:${password}@postgres:5432/travelmind`;
  const items = {
    'travel-data-service': { INTERNAL_API_TOKEN: token },
    'trip-service': { INTERNAL_API_TOKEN: token, DATABASE_URL: url('trip', db.TRIP_DB_PASSWORD) },
    'agent-service': {
      INTERNAL_API_TOKEN: token,
      DATABASE_URL: url('agent', db.AGENT_DB_PASSWORD),
      ...Object.fromEntries(Object.entries(llm).filter(([, v]) => v)),
    },
    postgres: db, // al final: su existencia indica que el conjunto está completo
  };
  for (const [name, stringData] of Object.entries(items))
    kube.apply(JSON.stringify({ apiVersion: 'v1', kind: 'Secret', metadata: { name, namespace: NS }, stringData }));
}

const sql = (kube, query) =>
  kube.read('exec', 'postgres-0', '--', 'psql', '-U', 'postgres', '-d', 'travelmind', '-tAc', query);

/** Copia la base completa a un archivo. Falla si la copia no se puede leer. */
export function backup(kube, file) {
  const dump = capture('kubectl', [...kube.base, 'exec', 'postgres-0', '--', 'pg_dump', '-U', 'postgres', '-Fc', 'travelmind'], {
    encoding: 'buffer',
  });
  if (dump.code !== 0 || !dump.raw?.length) fail(`No se pudo respaldar la base de datos:\n${dump.err}`);
  const check = capture('kubectl', [...kube.base, 'exec', '-i', 'postgres-0', '--', 'pg_restore', '--list'], { input: dump.raw });
  // --list solo lee el índice, que está al principio: una copia cortada lo supera. Esto la lee entera, sin restaurar nada.
  const whole = capture('kubectl', [...kube.base, 'exec', '-i', 'postgres-0', '--', 'pg_restore', '-f', '/dev/null'], { input: dump.raw });
  if (check.code !== 0 || !check.out.includes('TABLE DATA trip users') || whole.code !== 0) fail('El respaldo no es válido; no se continúa.');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, dump.raw, { mode: 0o600 });
  say(`Respaldo verificado: ${file} (${Math.ceil(dump.raw.length / 1024)} KB)`);
}

function restoreIfEmpty(kube, file) {
  const tables = sql(kube, "select count(*) from pg_tables where schemaname in ('trip', 'agent')");
  if (tables.code !== 0) fail(`La base de datos no responde:\n${tables.err}`);
  if (tables.out !== '0') return say('La base ya tiene datos: no se restaura ningún respaldo.');
  const result = capture(
    'kubectl',
    [...kube.base, 'exec', '-i', 'postgres-0', '--', 'pg_restore', '-U', 'postgres', '-d', 'travelmind', '--clean', '--if-exists', '--single-transaction', '--exit-on-error'],
    { input: readFileSync(file) },
  );
  if (result.code !== 0) fail(`No se pudo restaurar el respaldo:\n${result.err}`);
  say(`Datos restaurados desde ${file}`);
}

/**
 * Orden: configuración y base de datos, respaldo si la base está vacía, migraciones, servicios.
 * `edit` adapta el YAML generado (imágenes y disco en EKS).
 */
export function deploy(kube, { overlay, edit = (yaml) => yaml, llm = {}, backupFile }) {
  const rendered = capture('kubectl', ['kustomize', `deploy/k8s/${overlay}`]);
  if (rendered.code !== 0) fail(`Manifiestos inválidos:\n${rendered.err}`);
  const docs = edit(rendered.out).split(/^---$/m);
  const kind = (doc) => /^kind: (\w+)/m.exec(doc)[1];
  const only = (...kinds) => docs.filter((d) => kinds.includes(kind(d))).join('---\n');

  kube.apply(only('Namespace'));
  ensureSecrets(kube, llm);
  kube.apply(docs.filter((d) => !['Namespace', 'Job', 'Deployment'].includes(kind(d))).join('---\n'));
  kube.must('PostgreSQL no inició.', 'rollout', 'status', 'statefulset/postgres', '--timeout=300s');
  if (backupFile) restoreIfEmpty(kube, backupFile);

  kube.read('delete', 'job', '--all', '--wait=true');
  kube.apply(only('Job'));
  for (const job of ['trip-migrate', 'agent-migrate'])
    kube.must(`Falló la migración ${job}.`, 'wait', '--for=condition=complete', `job/${job}`, '--timeout=180s');

  const existed = kube.read('get', 'deployment', 'trip-service').code === 0;
  kube.apply(only('Deployment'));
  if (existed) kube.read('rollout', 'restart', 'deployment'); // toma secretos e imágenes nuevas
  for (const name of SERVICES)
    kube.must(`${name} no quedó disponible.`, 'rollout', 'status', `deployment/${name}`, '--timeout=240s');
}

export function logs(kube, args) {
  const target = args[0] ? [`app=${args[0]}`] : ['app'];
  kube.show('logs', '-l', ...target, '--tail', '100', '--prefix', '--max-log-requests', '12', '-f');
}
