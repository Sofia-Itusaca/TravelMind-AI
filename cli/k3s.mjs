// Clúster K3s local con k3d. Usa la misma ruta de despliegue que EKS.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { backup, deploy, kubeClient, logs, SERVICES } from './kube.mjs';
import { capture, fail, llmSettings, ROOT, run, say, STATE, waitForUrl } from './lib.mjs';

const CLUSTER = 'travelmind';
const URL = 'http://localhost:8090';
const KUBECONFIG = join(STATE, 'kubeconfig-k3s');
const BACKUP = join(STATE, 'backups', 'k3s.dump');
const exists = () => capture('k3d', ['cluster', 'get', CLUSTER]).code === 0;
const must = (message, program, args) => run(program, args).code === 0 || fail(message);

const commands = {
  async start() {
    must('No se pudieron construir las imágenes.', 'docker', ['compose', 'build']);
    if (!exists())
      must('No se pudo crear el clúster.', 'k3d', [
        'cluster', 'create', CLUSTER, '-p', '127.0.0.1:8090:80@loadbalancer', '--api-port', '127.0.0.1:6550',
        '--kubeconfig-update-default=false', '--kubeconfig-switch-context=false', '--wait',
      ]);
    must('No se pudo arrancar el clúster.', 'k3d', ['cluster', 'start', CLUSTER]);
    must('No se pudo obtener el acceso al clúster.', 'k3d', ['kubeconfig', 'write', CLUSTER, '--output', KUBECONFIG]);
    const images = SERVICES.map((s) => `travelmind/${s}:dev`);
    must('No se pudieron cargar las imágenes.', 'k3d', ['image', 'import', '-c', CLUSTER, ...images]);
    deploy(kubeClient(KUBECONFIG), {
      overlay: 'local',
      llm: llmSettings(),
      backupFile: existsSync(BACKUP) ? BACKUP : undefined,
    });
    await waitForUrl(`${URL}/api/v1/auth/me`, [401], 90);
    say(`\nTravelMind AI está funcionando en K3s: ${URL}`);
  },
  async status() {
    if (!exists()) return say('No hay clúster K3s. Créalo con: travelmind k3s start');
    kubeClient(KUBECONFIG).show('get', 'pods,services,ingress,pvc');
    say((await waitForUrl(`${URL}/api/v1/auth/me`, [401], 0)) ? `\nFuncionando en ${URL}` : '\nLa aplicación no responde.');
  },
  async logs(args) {
    logs(kubeClient(KUBECONFIG), args);
  },
  async stop() {
    if (!exists()) return say('No hay clúster K3s que apagar.');
    backup(kubeClient(KUBECONFIG), BACKUP);
    must('No se pudo eliminar el clúster.', 'k3d', ['cluster', 'delete', CLUSTER]);
    say('Clúster local eliminado. Los datos se restaurarán en el próximo inicio.');
  },
};

export async function k3s([command, ...args], help) {
  if (!Object.hasOwn(commands, command ?? '')) fail(`Uso de k3s:\n\n${help}`);
  await commands[command](args);
}
