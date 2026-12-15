import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
/** Estado local fuera de Git: accesos a clústeres y respaldos. */
export const STATE = join(ROOT, '.travelmind');
export const say = (text) => console.log(text);
export const fail = (message) => {
  throw new Error(message);
};
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// winget instala AWS CLI aquí; una terminal abierta antes todavía no lo tiene en su PATH. kubectl también lo necesita.
const AWS_DIR = join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Amazon', 'AWSCLIV2');
if (process.platform === 'win32' && existsSync(AWS_DIR)) process.env.PATH += delimiter + AWS_DIR;

/** Ejecuta mostrando la salida. Sin shell: los argumentos no se interpretan. */
export function run(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: ROOT, stdio: 'inherit', ...options });
  if (result.error?.code === 'ENOENT') fail(`No se encontró ${program}. Instálalo y abre una terminal nueva.`);
  return { code: result.status ?? 1 };
}

export function capture(program, args, options = {}) {
  const result = spawnSync(program, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 2 ** 28, ...options });
  if (result.error?.code === 'ENOENT') fail(`No se encontró ${program}. Instálalo y abre una terminal nueva.`);
  const text = (value) => (value ?? '').toString().trim();
  return { code: result.status ?? 1, out: text(result.stdout), err: text(result.stderr), raw: result.stdout };
}

/** Consulta una URL hasta obtener uno de los estados esperados. Con 0 segundos hace un solo intento. */
export async function waitForUrl(url, expected, seconds) {
  const end = Date.now() + seconds * 1000;
  do {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'manual' });
      if (expected.includes(response.status)) return true;
    } catch {
      // Todavía no responde.
    }
    if (Date.now() < end) await sleep(2000);
  } while (Date.now() < end);
  if (seconds > 0) fail(`${url} no respondió a tiempo.`);
  return false;
}

export async function confirm(question) {
  if (!process.stdin.isTTY) fail('Esta operación requiere confirmación. Usa --yes si ya la revisaste.');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`${question} Escribe "si" para continuar: `);
  rl.close();
  return ['si', 'sí'].includes(answer.trim().toLowerCase());
}

/** Valores de .env, o un objeto vacío si no existe. */
export function readEnv() {
  const file = join(ROOT, '.env');
  const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
  return Object.fromEntries([...text.matchAll(/^([A-Z_]+)=(.*)$/gm)].map((m) => [m[1], m[2].trim()]));
}
export const llmSettings = () => {
  const { LLM_PROVIDER, LLM_MODEL, LLM_API_KEY } = readEnv();
  return { LLM_PROVIDER, LLM_MODEL, LLM_API_KEY };
};
