export type Status = 'EN_PROCESO' | 'COMPLETADO' | 'COMPLETADO_CON_ADVERTENCIAS' | 'FALLIDO';
export type Style = 'economico' | 'estandar' | 'confort';
export type BudgetStatus = 'DENTRO' | 'AJUSTADO' | 'EXCEDIDO';

export interface User {
  id: string;
  name: string;
  email: string;
}

export interface Place {
  slug: string;
  name: string;
  region: string;
  altitude_m: number;
  is_destination: boolean;
  summary: string;
}

export interface TripRequest {
  origin: string;
  destination: string;
  start_date: string;
  end_date: string;
  budget_pen: string;
  travelers: number;
  style: Style;
  interests: string[];
  note: string;
}

export interface TripSummary {
  id: string;
  origin_name: string;
  destination_name: string;
  start_date: string;
  end_date: string;
  days: number;
  travelers: number;
  budget_pen: string;
  style: Style;
  status: Status;
  error_code: string | null;
  estimated_total_pen: string | null;
  budget_status: BudgetStatus | null;
  simulated: boolean | null;
  created_at: string;
}

export interface Forecast {
  date: string;
  description: string;
  temp_max_c: number | null;
  temp_min_c: number | null;
  rain_probability_pct: number | null;
}

export interface Weather {
  coverage: 'COMPLETA' | 'PARCIAL' | 'SIN_PRONOSTICO';
  fetched_at: string;
  current: { temperature_c: number; humidity_pct: number; wind_kmh: number; description: string };
  days: Forecast[];
  missing_dates: string[];
  summary: string | null;
}

export type Category = 'transport' | 'lodging' | 'food' | 'activities';

export interface Budget {
  categories: Record<Category, string>;
  formula: Record<Category, string>;
  total: string;
  available: string;
  difference: string;
  status: BudgetStatus;
  transport_mode: 'terrestre' | 'aereo';
  rates_as_of: string;
  rates_notice: string;
  summary: string | null;
  alternatives: { style: Style; days: number; total: string; status: BudgetStatus; reason: string }[];
}

export interface PlannedActivity {
  id: string;
  name: string;
  category: string;
  hours: number;
  cost_pen: string;
  setting: string;
  effort: string;
  slot: 'MANANA' | 'TARDE' | 'NOCHE' | 'DIA_COMPLETO';
  reason: string;
}

export interface Plan {
  ai: { simulated: boolean; provider: string; model: string };
  overview: string;
  destination: { name: string; region: string; altitude_m: number; summary: string };
  weather: Weather | null;
  budget: Budget;
  recommendations: { text: string; reason: string; source: string }[];
  itinerary: { day: number; date: string; theme: string; activities: PlannedActivity[]; tip: string }[];
  warnings: { code: string; message: string }[];
}

export interface Trip extends TripSummary {
  interests: string[];
  note: string;
  attempts: number;
  plan: Plan | null;
}

export interface TripPage {
  items: TripSummary[];
  page: number;
  size: number;
  total: number;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: Record<string, string> = {},
  ) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'OFFLINE', 'No pudimos conectar. Revisa tu conexión e intenta de nuevo.');
  }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const fields: Record<string, string> = {};
    for (const e of data?.errors ?? []) fields[String(e.field).split('.')[0] ?? ''] ??= e.message;
    const fallback = 'El servicio no está disponible. Intenta de nuevo en unos minutos.';
    throw new ApiError(response.status, data?.code ?? 'ERROR', data?.title ?? fallback, fields);
  }
  return data as T;
}

export const api = {
  me: () => call<User>('GET', '/auth/me'),
  register: (body: { name: string; email: string; password: string }) => call<User>('POST', '/auth/register', body),
  login: (body: { email: string; password: string }) => call<User>('POST', '/auth/login', body),
  logout: () => call<void>('POST', '/auth/logout'),
  destinations: () => call<Place[]>('GET', '/destinations'),
  createTrip: (body: TripRequest) => call<{ id: string }>('POST', '/trips', body),
  trips: (page: number) => call<TripPage>('GET', `/trips?page=${page}&size=10`),
  trip: (id: string) => call<Trip>('GET', `/trips/${encodeURIComponent(id)}`),
  retry: (id: string) => call<{ id: string }>('POST', `/trips/${encodeURIComponent(id)}/retry`),
};
