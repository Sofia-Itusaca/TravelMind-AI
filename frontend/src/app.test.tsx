import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { Budget, TripRequest, Weather } from './api';
import { BudgetSection, WeatherSection } from './components/PlanView';
import { addDays, countDays, longDate, pen } from './format';
import { validate } from './pages/NewTrip';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const TODAY = '2026-12-15';
const trip = (change: Partial<TripRequest> = {}): TripRequest => ({
  origin: 'lima', destination: 'cusco', start_date: '2026-12-20', end_date: '2026-12-23', budget_pen: '2500',
  travelers: 2, style: 'estandar', interests: [], note: '', ...change,
});

describe('formato', () => {
  it('no cambia de día por la zona horaria', () => {
    expect(longDate('2026-12-20')).toMatch(/domingo.*20/);
    expect(countDays('2026-12-30', '2027-01-02')).toBe(4);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(pen('2500')).toMatch(/^S\/\u00a02[,.\s]?500\.00$/);
  });
});

describe('validación del formulario', () => {
  it.each([
    [{}, []],
    [{ end_date: '2027-01-02', travelers: 10, budget_pen: '50' }, []],
    [{ end_date: '2026-12-19' }, ['end_date']],
    [{ end_date: '2027-01-03' }, ['end_date']],
    [{ start_date: '2026-12-14' }, ['start_date']],
    [{ travelers: 11 }, ['travelers']],
    [{ travelers: Number.NaN }, ['travelers']],
    [{ budget_pen: '49.99' }, ['budget_pen']],
    [{ budget_pen: '1e5' }, ['budget_pen']],
    [{ origin: 'cusco' }, ['destination']],
  ])('%j', (change, fields) => {
    expect(Object.keys(validate(trip(change), TODAY))).toEqual(fields);
  });
});

const weather = (change: Partial<Weather>): Weather => ({
  coverage: 'COMPLETA', fetched_at: '2026-12-15T18:00:00Z', missing_dates: [], summary: null,
  current: { temperature_c: 21.6, humidity_pct: 37, wind_kmh: 9, description: 'Despejado' },
  days: [{ date: '2026-12-20', description: 'Lluvia ligera', temp_max_c: 20, temp_min_c: 7, rain_probability_pct: 70 }],
  ...change,
});

describe('clima', () => {
  it('avisa cuando no hay pronóstico y no muestra valores para el viaje', () => {
    render(<WeatherSection weather={weather({ coverage: 'SIN_PRONOSTICO', days: [], missing_dates: ['2027-03-01'] })} />);
    expect(screen.getByText('Aún no hay pronóstico para tus fechas')).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });
  it('lista las fechas sin datos', () => {
    render(<WeatherSection weather={weather({ coverage: 'PARCIAL', missing_dates: ['2026-12-31'] })} />);
    expect(screen.getByText(/Aún no hay datos para: 31/)).toBeInTheDocument();
  });
  it('tolera la falta total de clima', () => {
    render(<WeatherSection weather={null} />);
    expect(screen.getByText(/No pudimos obtener/)).toBeInTheDocument();
  });
});

it('el presupuesto excedido muestra la diferencia y el carácter estimado', () => {
  const each = { transport: '400.00', lodging: '300.00', food: '200.00', activities: '100.00' };
  const budget: Budget = {
    categories: each, formula: each, total: '1000.00', available: '800.00', difference: '-200.00', status: 'EXCEDIDO',
    transport_mode: 'terrestre', rates_as_of: '2026-12-15', rates_notice: 'Supuestos del proyecto.', summary: null,
    alternatives: [{ style: 'economico', days: 3, total: '700.00', status: 'DENTRO', reason: 'Entra.' }],
  };
  render(<BudgetSection budget={budget} />);
  expect(screen.getByRole('heading', { name: 'Presupuesto estimado' })).toBeInTheDocument();
  expect(screen.getByText(/Faltarían S\/ 200\.00/)).toBeInTheDocument();
  expect(screen.getByText(/S\/ 700\.00 estimado/)).toBeInTheDocument();
});

function server(routes: Record<string, [number, unknown]>) {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    const [status, body] = routes[`${init.method} ${url.replace('/api/v1', '')}`] ?? [404, { title: 'x' }];
    return new Response(status === 204 ? null : JSON.stringify(body), { status });
  });
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
const start = (path = '/') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>);
const USER = { id: '1', name: 'Ana', email: 'ana@example.com' };

it('muestra el error de credenciales', async () => {
  server({ 'GET /auth/me': [401, {}], 'POST /auth/login': [401, { title: 'Correo o contraseña incorrectos.' }] });
  start();
  await userEvent.type(await screen.findByLabelText('Correo'), 'ana@example.com');
  await userEvent.type(screen.getByLabelText('Contraseña'), 'incorrecta');
  await userEvent.click(screen.getByRole('button', { name: 'Iniciar sesión' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Correo o contraseña incorrectos.');
});

it('enfoca el primer campo con error y no envía', async () => {
  const fetcher = server({
    'GET /auth/me': [200, USER],
    'GET /destinations': [200, [{ slug: 'lima', name: 'Lima', region: 'Lima', altitude_m: 154, is_destination: false, summary: '' }]],
  });
  start();
  await userEvent.click(await screen.findByRole('button', { name: 'Planificar viaje' }));
  await waitFor(() => expect(screen.getByLabelText('Destino')).toHaveFocus());
  expect(screen.getByText('Elige un destino.')).toBeInTheDocument();
  expect(fetcher.mock.calls.filter(([, i]) => i.method === 'POST')).toHaveLength(0);
});

it('permite reintentar un plan fallido', async () => {
  const failed = {
    ...trip(), id: 'x', origin_name: 'Lima', destination_name: 'Cusco', days: 4, status: 'FALLIDO',
    error_code: 'INTERRUPTED', plan: null,
  };
  const fetcher = server({
    'GET /auth/me': [200, USER], 'GET /trips/x': [200, failed], 'POST /trips/x/retry': [202, { id: 'x' }],
  });
  start('/viajes/x');
  await userEvent.click(await screen.findByRole('button', { name: 'Reintentar' }));
  await waitFor(() => expect(fetcher.mock.calls.filter(([u]) => u.endsWith('/trips/x')).length).toBe(2));
});

it('vuelve al acceso si la sesión venció', async () => {
  server({ 'GET /auth/me': [200, USER], 'GET /trips?page=1&size=10': [401, { title: 'Inicia sesión para continuar.' }] });
  start('/viajes');
  expect(await screen.findByRole('heading', { name: 'Inicia sesión' })).toBeInTheDocument();
});

it('cambia de página aunque scrollTo devuelva una promesa', async () => {
  vi.stubGlobal('scrollTo', () => Promise.resolve());
  server({ 'GET /auth/me': [200, USER], 'GET /destinations': [200, []], 'GET /trips?page=1&size=10': [200, { items: [], page: 1, size: 10, total: 0 }] });
  start();
  await userEvent.click(await screen.findByRole('link', { name: 'Mis viajes' }));
  expect(await screen.findByText('Todavía no tienes viajes')).toBeInTheDocument();
});
