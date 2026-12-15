// RNF-01 y RNF-02. 20 usuarios simultáneos consultando, y planes creados en paralelo con el LLM simulado.
// Uso: docker run --rm -i -e BASE_URL=http://host.docker.internal:8080 grafana/k6 run - < tests/performance/consultas.js
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend } from 'k6/metrics';

const API = `${__ENV.BASE_URL}/api/v1`;
const json = { 'Content-Type': 'application/json' };
const planTime = new Trend('duracion_plan', true);

export const options = {
  scenarios: {
    consultas: { executor: 'constant-vus', vus: 20, duration: '30s', exec: 'consultas' },
    planes: { executor: 'per-vu-iterations', vus: 5, iterations: 2, exec: 'planes', maxDuration: '3m' },
  },
  thresholds: {
    'http_req_duration{scenario:consultas}': ['p(95)<500'],
    'http_req_failed{scenario:consultas}': ['rate==0'],
    duracion_plan: ['max<180000'],
    checks: ['rate==1'],
  },
};

const register = (tag) => {
  const body = { name: 'Carga', email: `carga-${tag}-${Date.now()}@example.com`, password: `Clave-${Date.now()}-${tag}` };
  const r = http.post(`${API}/auth/register`, JSON.stringify(body), { headers: json });
  return { headers: { ...json, Cookie: `tm_session=${r.cookies.tm_session[0].value}` } };
};
const iso = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
const create = (auth) =>
  http.post(`${API}/trips`, JSON.stringify({
    origin: 'lima', destination: 'cusco', start_date: iso(3), end_date: iso(6), budget_pen: 3500, travelers: 2,
    style: 'estandar', interests: ['historia'], note: '',
  }), auth);

export function setup() {
  const auth = register('lector');
  const id = create(auth).json('id');
  sleep(6);
  return { auth, id, planners: [1, 2, 3, 4, 5].map((n) => register(`p${n}`)) };
}

export function consultas({ auth, id }) {
  for (const path of ['/trips', `/trips/${id}`, '/auth/me', '/destinations'])
    check(http.get(`${API}${path}`, auth), { 'consulta 200': (r) => r.status === 200 });
  sleep(0.2);
}

export function planes({ planners }) {
  const auth = planners[(__VU - 1) % 5];
  const start = Date.now();
  const created = create(auth);
  check(created, { 'plan aceptado': (r) => r.status === 202 });
  let status = 'EN_PROCESO';
  while (status === 'EN_PROCESO' && Date.now() - start < 180000) {
    sleep(0.5);
    status = http.get(`${API}/trips/${created.json('id')}`, auth).json('status');
  }
  planTime.add(Date.now() - start);
  check(status, { 'plan completado': (s) => s.startsWith('COMPLETADO') });
}
