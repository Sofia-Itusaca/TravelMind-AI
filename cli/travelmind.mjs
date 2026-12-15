#!/usr/bin/env node
// CLI de TravelMind AI. Sin dependencias: solo Node 20 o superior.
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cloud } from './cloud.mjs';
import { k3s } from './k3s.mjs';
import { capture, fail, readEnv, ROOT, run, say, waitForUrl } from './lib.mjs';

const ENV_FILE = join(ROOT, '.env');
const SECRETS = ['POSTGRES_PASSWORD', 'TRIP_DB_PASSWORD', 'AGENT_DB_PASSWORD', 'INTERNAL_API_TOKEN'];

const HELP = `TravelMind AI

  travelmind start            Construye y enciende la aplicación en este equipo
  travelmind stop             La apaga; conserva los datos
  travelmind status           Muestra el estado y la dirección
  travelmind logs [servicio]  Muestra los registros (Ctrl+C para salir)

  travelmind k3s start        Despliega la aplicación en un clúster K3s local (requiere k3d)
  travelmind k3s status | logs [servicio]
  travelmind k3s stop         Respalda la base y elimina el clúster local

  travelmind cloud start      Crea la infraestructura en AWS y devuelve la URL (genera costo)
  travelmind cloud status     Estado, URL y costo aproximado
  travelmind cloud logs [servicio]
  travelmind cloud stop       Respalda la base y elimina los recursos facturables

Opciones de cloud:
  --profile NOMBRE   Perfil de AWS (por defecto, travelmind)
  --email CORREO     Recibe un aviso si el gasto mensual llega a 10 y 20 USD (con start)
  --yes              No pide confirmación`;

function ensureEnv() {
  let text = existsSync(ENV_FILE) ? readFileSync(ENV_FILE, 'utf8') : readFileSync(join(ROOT, '.env.example'), 'utf8');
  let created = 0;
  for (const key of SECRETS) {
    const line = new RegExp(`^${key}=[ \\t]*$`, 'm');
    if (line.test(text)) {
      text = text.replace(line, `${key}=${randomBytes(24).toString('hex')}`);
      created++;
    } else if (!new RegExp(`^${key}=`, 'm').test(text)) fail(`Falta ${key} en .env`);
  }
  if (created) {
    writeFileSync(ENV_FILE, text, { mode: 0o600 });
    say('Se generaron claves locales en .env');
  }
}

const compose = (...args) => run('docker', ['compose', ...args]);
const localUrl = () => `http://localhost:${readEnv().WEB_PORT || 8080}`;

function requireDocker() {
  if (capture('docker', ['info', '--format', '{{.ServerVersion}}']).code !== 0)
    fail('Docker no está en ejecución. Abre Docker Desktop, espera a que inicie y vuelve a intentar.');
}

const commands = {
  async start() {
    requireDocker();
    ensureEnv();
    if (compose('up', '-d', '--build', '--wait').code !== 0)
      fail('No se pudo iniciar. Revisa los detalles con: travelmind logs');
    await waitForUrl(`${localUrl()}/api/v1/auth/me`, [401], 60);
    say(`\nTravelMind AI está funcionando: ${localUrl()}`);
  },
  async stop() {
    requireDocker();
    if (compose('down').code !== 0) fail('No se pudo apagar por completo.');
    say('TravelMind AI está apagado. Tus datos se conservan.');
  },
  async status() {
    requireDocker();
    compose('ps', '--format', 'table {{.Service}}\t{{.Status}}');
    const ok = await waitForUrl(`${localUrl()}/api/v1/auth/me`, [401], 0);
    say(ok ? `\nFuncionando en ${localUrl()}` : '\nLa aplicación no está disponible. Enciéndela con: travelmind start');
  },
  async logs(args) {
    requireDocker();
    compose('logs', '--tail', '100', '-f', ...args);
  },
};

const [command, ...args] = process.argv.slice(2);
try {
  if (!command || ['help', '--help', '-h'].includes(command)) say(HELP);
  else if (command === 'k3s') await k3s(args, HELP);
  else if (command === 'cloud') await cloud(args, HELP);
  else if (Object.hasOwn(commands, command)) await commands[command](args);
  else fail(`Comando desconocido: ${command}\n\n${HELP}`);
} catch (error) {
  console.error(`\nError: ${error.message}`);
  process.exit(1);
}
