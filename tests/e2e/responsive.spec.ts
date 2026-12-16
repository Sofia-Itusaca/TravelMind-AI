import { expect, type Page, test } from '@playwright/test';

// Emulación de Chromium (tamaño, táctil y viewport móvil); no sustituye a un Android real.
const DEVICES: [string, number, number][] = [
  ['teléfono pequeño 320', 320, 640],
  ['teléfono 360', 360, 800],
  ['teléfono 412', 412, 915],
  ['teléfono horizontal', 800, 360],
  ['tableta 600', 600, 960],
  ['tableta 800', 800, 1280],
  ['tableta horizontal', 1280, 800],
];
const day = (offset: number) => new Date(Date.now() - 5 * 3600e3 + offset * 864e5).toISOString().slice(0, 10);

/** Nada sobresale de la pantalla y todo control suelto mide al menos 44 px de alto. */
async function fits(page: Page) {
  const problems = await page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const visible = (e: Element) => e.getBoundingClientRect().width > 1 && !e.closest('svg');
    const name = (e: Element) => `${e.tagName} ${(e.textContent ?? '').trim().slice(0, 30)}`;
    const outside = [...document.querySelectorAll('body *')].filter((e) => {
      const box = e.getBoundingClientRect();
      return visible(e) && (box.right > width + 1 || box.left < -1);
    });
    const small = [...document.querySelectorAll('header a, nav a, button, input, select, textarea')].filter(
      (e) => visible(e) && (e.closest('label') ?? e).getBoundingClientRect().height < 44,
    );
    return [
      ...(document.documentElement.scrollWidth > width ? ['desplazamiento horizontal'] : []),
      ...outside.map((e) => `fuera: ${name(e)}`),
      ...small.map((e) => `pequeño: ${name(e)}`),
    ];
  });
  expect(problems).toEqual([]);
}

for (const [name, width, height] of DEVICES) {
  test.describe(name, () => {
    test.use({ viewport: { width, height }, isMobile: true, hasTouch: true });

    test(`E2E-09 se usa con el dedo en ${name}`, async ({ page }) => {
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('console', (m) => {
        // El 401 inicial es la consulta de sesión de quien aún no ha entrado.
        if (['error', 'warning'].includes(m.type()) && !m.text().includes('401')) errors.push(m.text());
      });

      await page.goto('/');
      await expect(page.getByLabel('Correo')).toBeInViewport({ ratio: 1 });
      const text = await page.getByText('Elige un destino, fechas y presupuesto.').boundingBox();
      const landscape = await page.locator('section > svg').boundingBox();
      expect(text!.y + text!.height).toBeLessThanOrEqual(landscape!.y + landscape!.height * 0.08);
      await fits(page);

      await page.getByRole('button', { name: 'Crea una cuenta' }).tap();
      await page.getByLabel('Nombre').fill('Maximiliana Fernández-Huamán de la Torre');
      await page.getByLabel('Correo').fill(`movil-${Date.now()}-${width}x${height}@example.com`);
      await page.getByLabel('Contraseña').fill('una-clave-larga-1');
      await fits(page);
      await page.getByRole('button', { name: 'Crear cuenta' }).tap();

      await page.getByLabel('Destino').selectOption({ label: 'Cusco' });
      await expect(page.getByText('Por la altitud, el primer día será suave.').filter({ visible: true })).toHaveCount(1);
      await page.getByRole('button', { name: 'Planificar viaje' }).tap();
      await expect(page.getByLabel('Inicio')).toBeFocused();
      await fits(page);
      await page.getByLabel('Inicio').fill(day(2));
      await page.getByLabel('Regreso').fill(day(5));
      await page.getByLabel('Presupuesto total').fill('900');
      await page.getByText('Confort', { exact: true }).tap();
      await page.getByText('Historia', { exact: true }).tap();
      await expect(page.getByRole('radio', { name: 'Confort' })).toBeChecked();
      await expect(page.getByRole('checkbox', { name: 'Historia' })).toBeChecked();
      await page.getByRole('button', { name: 'Planificar viaje' }).tap();

      const budget = page.getByRole('heading', { name: 'Presupuesto estimado' });
      await expect(budget).toBeVisible();
      await fits(page);
      const shortcuts = page.getByRole('navigation', { name: 'Secciones del plan' });
      if (width < 768) {
        await shortcuts.getByRole('link', { name: 'Presupuesto' }).tap();
        await expect(budget).toBeInViewport({ ratio: 1 });
        // La barra fija no debe tapar el título, y debe seguir a mano para volver.
        const bar = (await shortcuts.boundingBox())!;
        expect((await budget.boundingBox())!.y).toBeGreaterThanOrEqual(bar.y + bar.height);
        await shortcuts.getByRole('link', { name: 'Itinerario' }).tap();
        await expect(page.getByRole('heading', { name: 'Itinerario' })).toBeInViewport({ ratio: 1 });
      } else {
        await expect(shortcuts).toBeHidden();
      }

      await page.getByRole('link', { name: 'Mis viajes' }).tap();
      await expect(page.getByRole('link', { name: 'Lima → Cusco' })).toBeVisible();
      await fits(page);
      await page.getByRole('link', { name: 'Lima → Cusco' }).tap();
      await expect(budget).toBeVisible();
      await page.getByRole('button', { name: 'Cerrar sesión' }).tap();
      await expect(page.getByRole('heading', { name: 'Inicia sesión' })).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}

test.describe('historial largo', () => {
  test.use({ viewport: { width: 320, height: 640 }, isMobile: true, hasTouch: true });

  test('E2E-10 al cambiar de página vuelve arriba', async ({ page }) => {
    // Los viajes son de prueba y se fabrican en el navegador, para no gastar el límite diario.
    await page.route('**/api/v1/auth/me', (r) => r.fulfill({ json: { id: 'u', name: 'Ana', email: 'ana@example.com' } }));
    await page.route('**/api/v1/trips?*', (r) =>
      r.fulfill({
        json: {
          total: 20, size: 10, page: 1,
          items: Array.from({ length: 10 }, (_, i) => ({
            id: `v${i}`, origin_name: 'Lima', destination_name: 'Tingo María', start_date: '2027-01-01', end_date: '2027-01-04',
            days: 4, travelers: 2, status: 'COMPLETADO', budget_status: 'DENTRO', estimated_total_pen: '1615.12',
          })),
        },
      }),
    );
    await page.goto('/viajes');
    await fits(page);
    await page.getByRole('button', { name: 'Siguiente' }).tap();
    await expect(page.getByText('Página 2 de 2')).toBeVisible();
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
  });
});
