import { type FormEvent, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, api, type Place, type Style, type TripRequest } from '../api';
import { useExpire } from '../App';
import { Field, Loading, Notice } from '../components/ui';
import { addDays, countDays, INTERESTS, plural, todayInLima } from '../format';

const STYLES: [Style, string, string][] = [
  ['economico', 'Económico', 'Bus, hospedaje sencillo y menús'],
  ['estandar', 'Estándar', 'Hotel de gama media y restaurantes'],
  ['confort', 'Confort', 'Vuelo en rutas largas y mejor hotel'],
];

/** Mismas reglas que el servidor, para avisar antes de enviar. */
export function validate(f: TripRequest, today: string): Record<string, string> {
  const errors: Record<string, string> = {};
  const days = countDays(f.start_date, f.end_date);
  const budget = Number(f.budget_pen);
  if (!f.destination) errors.destination = 'Elige un destino.';
  else if (f.destination === f.origin) errors.destination = 'El destino debe ser distinto del origen.';
  if (!f.start_date) errors.start_date = 'Elige la fecha de inicio.';
  else if (f.start_date < today) errors.start_date = 'La fecha de inicio ya pasó.';
  else if (f.start_date > addDays(today, 365)) errors.start_date = 'Elige una fecha dentro de los próximos 365 días.';
  if (!f.end_date) errors.end_date = 'Elige la fecha de regreso.';
  else if (f.start_date && days < 1) errors.end_date = 'El regreso no puede ser antes del inicio.';
  else if (days > 14) errors.end_date = 'El viaje puede durar hasta 14 días.';
  if (!/^\d+(\.\d{1,2})?$/.test(f.budget_pen) || budget < 50 || budget > 200_000)
    errors.budget_pen = 'Escribe un monto entre 50 y 200 000 soles.';
  if (!Number.isInteger(f.travelers) || f.travelers < 1 || f.travelers > 10)
    errors.travelers = 'Puedes planificar para 1 a 10 viajeros.';
  return errors;
}

function DestinationInfo({ place }: { place?: Place }) {
  return place ? (
    <>
      <h2 className="text-2xl font-bold lg:text-3xl">{place.name}</h2>
      <p className="mt-1 text-white/85 lg:mt-2 lg:text-lg">{place.summary}.</p>
      <dl className="mt-3 grid grid-cols-2 gap-4 border-t border-white/25 pt-3 lg:mt-5 lg:pt-4">
        <div>
          <dt className="text-sm text-white/80">Región</dt>
          <dd className="font-semibold">{place.region}</dd>
        </div>
        <div>
          <dt className="text-sm text-white/80">Altitud</dt>
          <dd className="font-semibold">{place.altitude_m.toLocaleString('es-PE')} m</dd>
        </div>
      </dl>
      {place.altitude_m >= 3000 && (
        <p className="mt-3 rounded-lg bg-cobalt-deep px-3 py-2 lg:mt-4">Por la altitud, el primer día será suave.</p>
      )}
    </>
  ) : (
    <>
      <h2 className="text-xl font-bold lg:text-2xl">12 destinos, de la costa a la selva</h2>
      <p className="mt-2 text-white/85">
        El pronóstico del clima está disponible para los próximos 16 días. Si viajas después, te avisaremos que aún no
        hay datos.
      </p>
    </>
  );
}

export function NewTripPage() {
  const navigate = useNavigate();
  const expire = useExpire();
  const today = todayInLima();
  const formRef = useRef<HTMLFormElement>(null);
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState<TripRequest>({
    origin: 'lima',
    destination: '',
    start_date: '',
    end_date: '',
    budget_pen: '',
    travelers: 2,
    style: 'estandar',
    interests: [],
    note: '',
  });

  useEffect(() => {
    setLoadError('');
    api.destinations().then(setPlaces, (e: ApiError) => {
      expire(e);
      setLoadError(e.message);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reload]);

  useEffect(() => {
    if (Object.keys(errors).length) formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [errors]);

  const set = <K extends keyof TripRequest>(key: K, value: TripRequest[K]) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors(({ [key]: _, ...rest }) => rest);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFailure('');
    const found = validate(form, today);
    setErrors(found);
    if (Object.keys(found).length) return;
    setBusy(true);
    try {
      const { id } = await api.createTrip(form);
      navigate(`/viajes/${id}`);
    } catch (e) {
      const error = e as ApiError;
      expire(error);
      setErrors(error.fields);
      setFailure(error.message);
      setBusy(false);
    }
  };

  if (loadError)
    return (
      <Notice tone="error" title="No pudimos cargar los destinos">
        {loadError}{' '}
        <button type="button" className="cursor-pointer font-semibold underline" onClick={() => setReload((n) => n + 1)}>
          Reintentar
        </button>
      </Notice>
    );
  if (!places) return <Loading label="Cargando destinos…" />;

  const chosen = places.find((p) => p.slug === form.destination);
  const days = countDays(form.start_date, form.end_date);

  return (
    <form ref={formRef} onSubmit={submit} noValidate>
      <h1 className="text-3xl font-bold sm:text-4xl">¿A dónde quieres ir?</h1>
      {failure && (
        <div className="mt-5">
          <Notice tone="error">{failure}</Notice>
        </div>
      )}

      <div className="mt-7 grid items-start gap-6 lg:grid-cols-[1.5fr_1fr]">
        <div className="card space-y-6 p-5 sm:p-7">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Origen" error={errors.origin}>
              {(p) => (
                <select {...p} className="input" value={form.origin} onChange={(e) => set('origin', e.target.value)}>
                  {places.map((x) => (
                    <option key={x.slug} value={x.slug}>
                      {x.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Destino" error={errors.destination}>
              {(p) => (
                <select {...p} className="input" value={form.destination} onChange={(e) => set('destination', e.target.value)}>
                  <option value="">Elige un destino</option>
                  {places
                    .filter((x) => x.is_destination)
                    .map((x) => (
                      <option key={x.slug} value={x.slug}>
                        {x.name}
                      </option>
                    ))}
                </select>
              )}
            </Field>
            {/* En teléfonos y tabletas la ficha va junto al destino; en escritorio, en la columna lateral. */}
            <div className="rounded-xl bg-cobalt p-4 text-white sm:col-span-2 lg:hidden" aria-live="polite">
              <DestinationInfo place={chosen} />
            </div>
            <Field label="Inicio" error={errors.start_date}>
              {(p) => (
                <input
                  {...p}
                  type="date"
                  className="input"
                  min={today}
                  max={addDays(today, 365)}
                  value={form.start_date}
                  onChange={(e) => set('start_date', e.target.value)}
                />
              )}
            </Field>
            <Field
              label="Regreso"
              error={errors.end_date}
              hint={days >= 1 ? `Duración: ${plural(days, 'día', 'días')}` : undefined}
            >
              {(p) => (
                <input
                  {...p}
                  type="date"
                  className="input"
                  min={form.start_date || today}
                  max={form.start_date ? addDays(form.start_date, 13) : undefined}
                  value={form.end_date}
                  onChange={(e) => set('end_date', e.target.value)}
                />
              )}
            </Field>
            <Field label="Presupuesto total (S/)" error={errors.budget_pen} hint="Para todo el grupo">
              {(p) => (
                <input
                  {...p}
                  className="input"
                  inputMode="decimal"
                  autoComplete="off"
                  value={form.budget_pen}
                  onChange={(e) => set('budget_pen', e.target.value.replace(',', '.').trim())}
                />
              )}
            </Field>
            <Field label="Viajeros" error={errors.travelers}>
              {(p) => (
                <input
                  {...p}
                  type="number"
                  className="input"
                  min={1}
                  max={10}
                  value={Number.isNaN(form.travelers) ? '' : form.travelers}
                  onChange={(e) => set('travelers', e.target.valueAsNumber)}
                />
              )}
            </Field>
          </div>

          <fieldset>
            <legend className="mb-2 font-semibold">Estilo de viaje</legend>
            <div className="grid gap-2.5 sm:grid-cols-3">
              {STYLES.map(([value, name, text]) => (
                <label
                  key={value}
                  className="cursor-pointer rounded-xl border border-field p-3 has-checked:border-cobalt has-checked:bg-cobalt-soft has-checked:ring-1 has-checked:ring-cobalt has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-sun"
                >
                  <input
                    type="radio"
                    name="style"
                    className="mr-2 accent-cobalt"
                    checked={form.style === value}
                    onChange={() => set('style', value)}
                  />
                  <span className="font-semibold">{name}</span>
                  <span className="mt-1 block text-sm text-muted">{text}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <fieldset>
            <legend className="mb-2 font-semibold">¿Qué te interesa?</legend>
            <div className="flex flex-wrap gap-2">
              {Object.entries(INTERESTS).map(([value, name]) => (
                <label
                  key={value}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-field px-3.5 has-checked:border-cobalt has-checked:bg-cobalt-soft has-checked:font-semibold"
                >
                  <input
                    type="checkbox"
                    className="accent-cobalt"
                    checked={form.interests.includes(value)}
                    onChange={(e) =>
                      set('interests', e.target.checked ? [...form.interests, value] : form.interests.filter((i) => i !== value))
                    }
                  />
                  {name}
                </label>
              ))}
            </div>
          </fieldset>

          <Field label="Algo más que debamos saber (opcional)" error={errors.note} hint={`${form.note.length} de 500 caracteres`}>
            {(p) => (
              <textarea
                {...p}
                className="input min-h-24"
                maxLength={500}
                placeholder="Por ejemplo: viajo con un adulto mayor y preferimos evitar caminatas largas."
                value={form.note}
                onChange={(e) => set('note', e.target.value)}
              />
            )}
          </Field>

          <button type="submit" className="btn-primary w-full sm:w-auto" disabled={busy}>
            {busy ? 'Enviando…' : 'Planificar viaje'}
          </button>
        </div>

        <aside className="sticky top-6 hidden rounded-2xl bg-cobalt p-6 text-white lg:block" aria-live="polite">
          <DestinationInfo place={chosen} />
        </aside>
      </div>
    </form>
  );
}
