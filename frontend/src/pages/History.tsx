import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { type ApiError, api, type TripPage } from '../api';
import { useExpire } from '../App';
import { BudgetTag, Loading, Notice, StatusTag } from '../components/ui';
import { dateRange, pen, plural } from '../format';

export function HistoryPage() {
  const expire = useExpire();
  const [params, setParams] = useSearchParams();
  const page = Math.max(1, Number(params.get('pagina')) || 1);
  const [data, setData] = useState<TripPage | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    setError('');
    api.trips(page).then(
      (d) => active && setData(d),
      (e: ApiError) => {
        if (!active) return;
        expire(e);
        setError(e.message);
      },
    );
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  if (error) return <Notice tone="error" title="No pudimos cargar tus viajes">{error}</Notice>;
  if (!data) return <Loading label="Cargando tus viajes…" />;
  const pages = Math.max(1, Math.ceil(data.total / data.size));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-3xl font-bold sm:text-4xl">Mis viajes</h1>
        {data.total > 0 && (
          <Link to="/" className="btn-primary">
            Nuevo viaje
          </Link>
        )}
      </div>

      {data.total === 0 ? (
        <div className="card mt-7 p-8">
          <h2 className="text-xl font-bold">Todavía no tienes viajes</h2>
          <p className="mt-1 text-muted">Cuando planifiques uno, quedará guardado aquí.</p>
          <Link to="/" className="btn-primary mt-5">
            Planificar mi primer viaje
          </Link>
        </div>
      ) : (
        <ul className="card mt-7 divide-y divide-line overflow-hidden">
          {data.items.map((t) => (
            <li key={t.id} className="relative grid gap-x-6 gap-y-2 p-5 hover:bg-mist sm:grid-cols-[1fr_auto]">
              <div>
                <h2 className="text-xl font-bold">
                  <Link to={`/viajes/${t.id}`} className="after:absolute after:inset-0">
                    {t.origin_name} → {t.destination_name}
                  </Link>
                </h2>
                <p className="text-muted">
                  {dateRange(t.start_date, t.end_date)}, {plural(t.days, 'día', 'días')}, {plural(t.travelers, 'viajero', 'viajeros')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-end sm:justify-center">
                {t.estimated_total_pen && <span className="font-semibold tabular-nums">{pen(t.estimated_total_pen)} estimado</span>}
                {t.budget_status ? <BudgetTag value={t.budget_status} /> : <StatusTag value={t.status} />}
              </div>
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <nav aria-label="Páginas" className="mt-6 grid grid-cols-2 items-center gap-3 sm:flex sm:justify-center sm:gap-4">
          <button type="button" className="btn-quiet" disabled={page <= 1} onClick={() => setParams({ pagina: String(page - 1) })}>
            Anterior
          </button>
          <span className="order-first col-span-2 text-center sm:order-none">
            Página {page} de {pages}
          </span>
          <button type="button" className="btn-quiet" disabled={page >= pages} onClick={() => setParams({ pagina: String(page + 1) })}>
            Siguiente
          </button>
        </nav>
      )}
    </>
  );
}
