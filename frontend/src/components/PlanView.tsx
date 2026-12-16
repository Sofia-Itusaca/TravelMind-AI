import type { Budget, Category, Plan, PlannedActivity, Weather } from '../api';
import { dateTime, INTERESTS, longDate, pen, plural, sentence, shortDate, STYLE } from '../format';
import { BudgetTag, Notice } from './ui';

const SLOT: Record<PlannedActivity['slot'], string> = {
  MANANA: 'Mañana',
  TARDE: 'Tarde',
  NOCHE: 'Noche',
  DIA_COMPLETO: 'Todo el día',
};
const CATEGORY: [Category, string, string][] = [
  ['transport', 'Transporte', 'bg-cobalt'],
  ['lodging', 'Alojamiento', 'bg-[#5b7cfa]'],
  ['food', 'Alimentación', 'bg-sun'],
  ['activities', 'Actividades', 'bg-leaf'],
];
/** Atajos para teléfonos, donde el plan ocupa una sola columna muy larga. */
const SECTIONS = [
  ['itinerario', 'Itinerario'],
  ['presupuesto', 'Presupuesto'],
  ['clima', 'Clima'],
  ['recomendaciones', 'Consejos'],
];
const SOURCE: Record<string, string> = {
  clima: 'Según el clima',
  presupuesto: 'Según el presupuesto',
  preferencias: 'Según tus preferencias',
  catalogo: 'Según el destino',
};

export function BudgetSection({ budget }: { budget: Budget }) {
  const total = Number(budget.total);
  const available = Number(budget.available);
  const scale = Math.max(total, available);
  return (
    <section aria-labelledby="presupuesto" className="card p-5 lg:p-7">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="presupuesto" className="scroll-mt-18 text-2xl font-bold">
          Presupuesto estimado
        </h2>
        <BudgetTag value={budget.status} />
      </div>
      <p className="mt-3 font-display text-4xl font-bold tabular-nums">{pen(total)}</p>
      <p className="text-muted">
        de {pen(available)} disponibles.{' '}
        {Number(budget.difference) >= 0 ? `Te quedarían ${pen(budget.difference)}.` : `Faltarían ${pen(Math.abs(Number(budget.difference)))}.`}
      </p>

      <div className="relative mt-5" aria-hidden="true">
        <div className="flex h-4 gap-0.5 overflow-hidden rounded-md bg-line">
          {CATEGORY.map(([key, , color]) => (
            <span key={key} className={color} style={{ width: `${(Number(budget.categories[key]) / scale) * 100}%` }} />
          ))}
        </div>
        {total > available && (
          <span className="absolute -top-1 h-6 w-0.5 bg-ink" style={{ left: `${(available / scale) * 100}%` }} />
        )}
      </div>
      {total > available && <p className="mt-2 text-sm text-muted">La línea vertical marca tu presupuesto.</p>}

      <dl className="mt-4 divide-y divide-line">
        {CATEGORY.map(([key, name, color]) => (
          <div key={key} className="grid grid-cols-[1fr_auto] gap-x-4 py-2.5">
            <dt className="flex items-center gap-2.5 font-semibold">
              <span className={`size-3 rounded-sm ${color}`} aria-hidden="true" />
              {name}
              {key === 'transport' && (budget.transport_mode === 'aereo' ? ' (avión)' : ' (bus)')}
            </dt>
            <dd className="text-right font-semibold tabular-nums">{pen(budget.categories[key])}</dd>
            <dd className="col-span-2 text-sm text-pretty text-muted">{budget.formula[key]}</dd>
          </div>
        ))}
      </dl>

      {budget.summary && <p className="mt-4 text-pretty">{budget.summary}</p>}
      {budget.alternatives.length > 0 && (
        <>
          <h3 className="mt-5 text-lg font-bold">Formas de gastar menos</h3>
          <ul className="mt-2 space-y-2.5">
            {budget.alternatives.map((a) => (
              <li key={`${a.style}-${a.days}`} className="rounded-xl bg-mist p-3.5">
                <p className="flex flex-wrap justify-between gap-x-4 font-semibold">
                  <span>
                    {STYLE[a.style]}, {plural(a.days, 'día', 'días')}
                  </span>
                  <span className="tabular-nums">{pen(a.total)} estimado</span>
                </p>
                <p className="text-muted">{a.reason}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      <p className="mt-5 text-sm text-pretty text-muted">
        {budget.rates_notice} {sentence(`Tarifas del ${shortDate(budget.rates_as_of)}`)}
      </p>
    </section>
  );
}

export function WeatherSection({ weather }: { weather: Weather | null }) {
  return (
    <section aria-labelledby="clima" className="card p-5 lg:p-7">
      <h2 id="clima" className="scroll-mt-18 text-2xl font-bold">
        Clima
      </h2>
      {!weather ? (
        <p className="mt-3 text-muted">No pudimos obtener información del clima para este plan.</p>
      ) : (
        <>
          {weather.coverage === 'SIN_PRONOSTICO' ? (
            <div className="mt-4">
              <Notice tone="warn" title="Aún no hay pronóstico para tus fechas">
                Estará disponible unos 15 días antes del viaje. No mostramos valores inventados.
              </Notice>
            </div>
          ) : (
            <ul className="mt-4 divide-y divide-line">
              {weather.days.map((d) => (
                <li key={d.date} className="grid grid-cols-[4.5rem_1fr_auto] items-baseline gap-3 py-2">
                  <span className="font-semibold">{shortDate(d.date)}</span>
                  <span>
                    {d.description}
                    {d.rain_probability_pct !== null && (
                      <span className="block text-sm text-muted">Lluvia: {Math.round(d.rain_probability_pct)} %</span>
                    )}
                  </span>
                  <span className="tabular-nums">
                    {d.temp_min_c !== null && `${Math.round(d.temp_min_c)}°`} – {d.temp_max_c !== null && `${Math.round(d.temp_max_c)}°`}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {weather.coverage === 'PARCIAL' && (
            <div className="mt-4">
              <Notice tone="warn" title="Pronóstico parcial">
                Aún no hay datos para: {sentence(weather.missing_dates.map(shortDate).join(', '))}
              </Notice>
            </div>
          )}
          {weather.summary && weather.coverage !== 'SIN_PRONOSTICO' && <p className="mt-4 text-pretty">{weather.summary}</p>}
          <p className="mt-4 text-sm text-pretty text-muted">
            Al crear el plan, el destino estaba a {Math.round(weather.current.temperature_c)} °C (
            {weather.current.description.toLowerCase()}). {sentence(`Datos de Open-Meteo, consultados el ${dateTime(weather.fetched_at)}`)}
          </p>
        </>
      )}
    </section>
  );
}

export function PlanView({ plan }: { plan: Plan }) {
  return (
    <div className="mt-7 space-y-6">
      {plan.ai.simulated && (
        <Notice title="Plan generado en modo simulado">
          Los textos y la selección de actividades provienen de un modelo simulado, no de una IA real. El clima sí es real y el
          presupuesto se calcula con tarifas de referencia.
        </Notice>
      )}
      {plan.warnings.map((w) => (
        <Notice key={w.code} tone="warn">
          {w.message}
        </Notice>
      ))}
      <p className="max-w-3xl text-xl text-pretty">{plan.overview}</p>

      <nav
        aria-label="Secciones del plan"
        className="sticky top-0 z-10 -mx-4 flex justify-between border-y border-line bg-white px-2 md:hidden short:static"
      >
        {SECTIONS.filter(([id]) => id !== 'recomendaciones' || plan.recommendations.length > 0).map(([id, name]) => (
          <a key={id} href={`#${id}`} className="inline-flex min-h-11 items-center px-1.5 text-sm font-semibold text-cobalt">
            {name}
          </a>
        ))}
      </nav>

      <div className="grid items-start gap-6 md:grid-cols-[1.35fr_1fr]">
        <section aria-labelledby="itinerario" className="card p-5 lg:p-7">
          <h2 id="itinerario" className="scroll-mt-18 text-2xl font-bold">
            Itinerario
          </h2>
          <ol className="mt-5 space-y-8">
            {plan.itinerary.map((day) => (
              <li key={day.day} data-testid="dia">
                <div className="flex items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-cobalt font-display text-lg font-bold text-white">
                    <span className="sr-only">Día </span>
                    {day.day}
                  </span>
                  <div>
                    <h3 className="text-lg leading-tight font-bold">{day.theme}</h3>
                    <p className="text-muted first-letter:uppercase">{longDate(day.date)}</p>
                  </div>
                </div>
                <ul className="mt-3 space-y-4 border-l-2 border-line pl-5 sm:ml-5">
                  {day.activities.map((a) => (
                    <li key={a.id}>
                      <p className="text-sm font-semibold text-cobalt">
                        {SLOT[a.slot]}, {a.hours} h
                      </p>
                      <h4 className="font-semibold">{a.name}</h4>
                      <p className="text-pretty text-muted">{a.reason}</p>
                      <p className="text-sm text-muted">
                        {INTERESTS[a.category] ?? a.category}, esfuerzo {a.effort},{' '}
                        {Number(a.cost_pen) === 0 ? 'sin costo de entrada estimado' : `${pen(a.cost_pen)} por persona (estimado)`}
                      </p>
                    </li>
                  ))}
                  <li className="text-pretty">
                    <span className="font-semibold">Consejo:</span> {day.tip}
                  </li>
                </ul>
              </li>
            ))}
          </ol>
        </section>

        <div className="space-y-6">
          <BudgetSection budget={plan.budget} />
          <WeatherSection weather={plan.weather} />
          {plan.recommendations.length > 0 && (
            <section aria-labelledby="recomendaciones" className="card p-5 lg:p-7">
              <h2 id="recomendaciones" className="scroll-mt-18 text-2xl font-bold">
                Recomendaciones
              </h2>
              <ul className="mt-3 divide-y divide-line">
                {plan.recommendations.map((r) => (
                  <li key={r.text} className="py-3">
                    <p className="font-semibold text-pretty">{r.text}</p>
                    <p className="text-pretty text-muted">{r.reason}</p>
                    <p className="text-sm text-muted">{SOURCE[r.source] ?? r.source}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
