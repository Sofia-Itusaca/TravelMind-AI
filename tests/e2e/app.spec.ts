import AxeBuilder from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';

const PASSWORD = 'una-clave-larga-1';
const day = (offset: number) => {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

let violations: string[] = [];
test.beforeEach(({ page }) => {
  violations = [];
  page.on('console', (m) => {
    if (m.type() === 'error' && /Content Security|Uncaught|React/i.test(m.text())) violations.push(m.text());
  });
  page.on('pageerror', (e) => violations.push(e.message));
});
test.afterEach(() => expect(violations).toEqual([]));

async function register(page: Page) {
  const email = `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}@example.com`;
  await page.goto('/');
  await page.getByRole('button', { name: 'Crea una cuenta' }).click();
  await page.getByLabel('Nombre').fill('Viajera de prueba');
  await page.getByLabel('Correo').fill(email);
  await page.getByLabel('Contraseña').fill(PASSWORD);
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByRole('heading', { name: '¿A dónde quieres ir?' })).toBeVisible();
  return email;
}

async function request(page: Page, o: { to?: string; from?: number; until?: number; budget?: string } = {}) {
  await page.getByLabel('Destino').selectOption({ label: o.to ?? 'Cusco' });
  await page.getByLabel('Inicio').fill(day(o.from ?? 2));
  await page.getByLabel('Regreso').fill(day(o.until ?? 5));
  await page.getByLabel('Presupuesto total').fill(o.budget ?? '3500');
  await page.getByRole('button', { name: 'Planificar viaje' }).click();
  await page.waitForURL(/\/viajes\/[0-9a-f-]{36}$/);
}
const ready = (page: Page) => expect(page.getByRole('heading', { name: 'Itinerario' })).toBeVisible();

async function accessible(page: Page) {
  const result = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']).analyze();
  expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('E2E-01 planifica un viaje y lo abre desde el historial', async ({ page }, info) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('acceso.png') });
  await accessible(page);
  await register(page);
  await page.getByRole('checkbox', { name: 'Historia' }).check();
  await page.getByRole('checkbox', { name: 'Gastronomía' }).check();
  await page.getByLabel('Destino').selectOption({ label: 'Cusco' });
  await page.screenshot({ path: info.outputPath('formulario.png'), fullPage: true });
  await accessible(page);
  await request(page);
  await ready(page);
  await expect(page.getByTestId('dia')).toHaveCount(4);
  await expect(page.getByText('Plan generado en modo simulado')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Presupuesto estimado' })).toBeVisible();
  await expect(page.getByText(/Datos de Open-Meteo, consultados/)).toBeVisible();
  await page.screenshot({ path: info.outputPath('plan.png'), fullPage: true });
  await accessible(page);

  const overview = await page.getByTestId('dia').allInnerTexts();
  await page.getByRole('link', { name: 'Mis viajes' }).click();
  await expect(page.getByRole('link', { name: 'Lima → Cusco' })).toBeVisible();
  await page.screenshot({ path: info.outputPath('historial.png') });
  await accessible(page);
  await page.getByRole('link', { name: 'Lima → Cusco' }).click();
  await ready(page);
  expect(await page.getByTestId('dia').allInnerTexts()).toEqual(overview);
});

test('E2E-02 señala los errores del formulario', async ({ page }) => {
  await register(page);
  await page.getByRole('button', { name: 'Planificar viaje' }).click();
  await expect(page.getByLabel('Destino')).toBeFocused();
  await page.getByLabel('Destino').selectOption({ label: 'Puno' });
  await page.getByLabel('Inicio').fill(day(5));
  await page.getByLabel('Regreso').fill(day(3));
  await page.getByLabel('Presupuesto total').fill('49.99');
  await page.getByRole('button', { name: 'Planificar viaje' }).click();
  await expect(page.getByText('El regreso no puede ser antes del inicio.')).toBeVisible();
  await expect(page.getByText('Escribe un monto entre 50 y 200 000 soles.')).toBeVisible();
  await expect(page).toHaveURL('/');
});

test('E2E-03 avisa cuando aún no hay pronóstico', async ({ page }) => {
  await register(page);
  await request(page, { to: 'Arequipa', from: 60, until: 63 });
  await ready(page);
  await expect(page.getByText('Aún no hay pronóstico para tus fechas')).toBeVisible();
  await expect(page.getByText(/Lluvia: \d+ %/)).toHaveCount(0);
});

test('E2E-04 muestra un pronóstico parcial', async ({ page }) => {
  await register(page);
  await request(page, { to: 'Tarapoto', from: 13, until: 18 });
  await ready(page);
  await expect(page.getByText('Pronóstico parcial')).toBeVisible();
  await expect(page.getByText(/Lluvia: \d+ %/).first()).toBeVisible();
});

test('E2E-05 propone alternativas si se excede el presupuesto', async ({ page }) => {
  await register(page);
  await request(page, { to: 'Iquitos', budget: '900' });
  await ready(page);
  await expect(page.getByText('Supera el presupuesto')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Formas de gastar menos' })).toBeVisible();
  await expect(page.getByText(/no son|ni son precios de mercado/)).toBeVisible();
  await accessible(page);
});

test('E2E-06 permite reintentar un plan fallido', async ({ page }) => {
  // La falla se fuerza en el navegador; el reintento del servidor se prueba en la integración.
  await register(page);
  let failed = true;
  await page.route(/\/api\/v1\/trips\/[0-9a-f-]{36}$/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: failed ? { ...body, status: 'FALLIDO', error_code: 'INTERRUPTED', plan: null } : body });
  });
  await page.route('**/retry', async (route) => {
    failed = false;
    await route.fulfill({ status: 202, json: { id: 'x', status: 'EN_PROCESO' } });
  });
  await request(page);
  await expect(page.getByText('La preparación se interrumpió.')).toBeVisible();
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await ready(page);
});

test('E2E-07 y 08 el historial es privado y la sesión se cierra', async ({ page, browser }) => {
  await register(page);
  await request(page);
  await ready(page);
  const url = page.url();
  const other = await browser.newContext();
  const stranger = await other.newPage();
  await register(stranger);
  await stranger.goto(url);
  await expect(stranger.getByRole('heading', { name: 'No encontramos ese viaje' })).toBeVisible();
  await stranger.getByRole('link', { name: 'Mis viajes', exact: true }).click();
  await expect(stranger.getByText('Todavía no tienes viajes')).toBeVisible();
  await other.close();

  await page.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
});
