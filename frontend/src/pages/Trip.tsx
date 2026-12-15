import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { type ApiError, api, type Trip } from '../api';
import { useExpire } from '../App';
import { PlanView } from '../components/PlanView';
import { Loading, Notice } from '../components/ui';
import { dateRange, pen, plural, STYLE } from '../format';

const REASONS: Record<string, string> = {
  INTERRUPTED: 'La preparación se interrumpió.',
  EXECUTION_TIMEOUT: 'La preparación tardó más de lo permitido.',
  LLM_TIMEOUT: 'La preparación tardó más de lo permitido.',
  LLM_DAILY_LIMIT: 'El servicio alcanzó su límite de planes por hoy. Intenta mañana.',
  ITINERARY_INVALID: 'No logramos armar un itinerario que cumpla todas las condiciones.',
};

export function TripPage() {
  const { id = '' } = useParams();
  const expire = useExpire();
  const [trip, setTrip] = useState<Trip | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [round, setRound] = useState(0);

  const refresh = useCallback(() => setRound((n) => n + 1), []);

  useEffect(() => {
    let active = true;
    let timer: number | undefined;
    const load = async () => {
      try {
        const data = await api.trip(id);
        if (!active) return;
        setTrip(data);
        setError(null);
        if (data.status === 'EN_PROCESO') timer = window.setTimeout(load, 2000);
      } catch (e) {
        if (!active) return;
        const failure = e as ApiError;
        expire(failure);
        setError(failure);
        // Un corte momentáneo no detiene la consulta.
        if (failure.status === 0 || failure.status >= 500) timer = window.setTimeout(load, 5000);
      }
    };
    load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, round]);

  const retry = async () => {
    setRetrying(true);
    try {
      await api.retry(id);
      refresh();
    } catch (e) {
      expire(e);
      setError(e as ApiError);
    }
    setRetrying(false);
  };

  if (error?.status === 404 || error?.status === 422)
    return (
      <>
        <h1 className="text-3xl font-bold">No encontramos ese viaje</h1>
        <p className="mt-2 text-muted">Puede que el enlace esté incompleto o que pertenezca a otra cuenta.</p>
        <Link to="/viajes" className="btn-primary mt-5">
          Ver mis viajes
        </Link>
      </>
    );
  if (!trip) return error ? <Notice tone="error">{error.message}</Notice> : <Loading label="Abriendo tu viaje…" />;

  return (
    <>
      <header>
        <h1 className="text-3xl font-bold sm:text-5xl">
          {trip.origin_name} → {trip.destination_name}
        </h1>
        <p className="mt-2 text-lg text-muted">
          {dateRange(trip.start_date, trip.end_date)}, {plural(trip.days, 'día', 'días')},{' '}
          {plural(trip.travelers, 'viajero', 'viajeros')}. Estilo {STYLE[trip.style].toLowerCase()}, presupuesto de{' '}
          {pen(trip.budget_pen)}.
        </p>
      </header>
      {error && (
        <div className="mt-5">
          <Notice tone="error">{error.message}</Notice>
        </div>
      )}

      {trip.status === 'EN_PROCESO' && (
        <div className="card mt-7 p-6 sm:p-8">
          <Loading label="Estamos preparando tu plan…" />
          <p className="text-muted">
            Revisamos el clima y el presupuesto al mismo tiempo, y con eso armamos el itinerario. Puedes salir de esta página: el
            plan se guardará en Mis viajes.
          </p>
        </div>
      )}

      {trip.status === 'FALLIDO' && (
        <div className="card mt-7 p-6 sm:p-8">
          <h2 className="text-2xl font-bold">No pudimos completar tu plan</h2>
          <p className="mt-2 text-muted">
            {REASONS[trip.error_code ?? ''] ?? 'Uno de los servicios no respondió.'} Tus datos están guardados. Cada intento cuenta
            para el límite diario.
          </p>
          <button type="button" className="btn-primary mt-5" onClick={retry} disabled={retrying}>
            {retrying ? 'Reintentando…' : 'Reintentar'}
          </button>
        </div>
      )}

      {trip.plan && <PlanView plan={trip.plan} />}
    </>
  );
}
