import { type FormEvent, useState } from 'react';
import { ApiError, api, type User } from '../api';
import { Field, Notice } from '../components/ui';

export function AuthPage({ onAuth }: { onAuth: (user: User) => void }) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const isNew = mode === 'register';

  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (k: string) => String(data.get(k) ?? '');
    const email = text('email');
    const password = text('password');
    if (isNew && password.length < 12) {
      setError(new ApiError(422, 'LOCAL', '', { password: 'Usa al menos 12 caracteres.' }));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      onAuth(isNew ? await api.register({ name: text('name'), email, password }) : await api.login({ email, password }));
    } catch (e) {
      setError(e as ApiError);
      setBusy(false);
    }
  };

  const fields = error?.fields ?? {};
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.1fr_1fr]">
      <section className="relative isolate flex flex-col justify-between gap-10 overflow-hidden bg-cobalt px-6 py-8 text-white sm:px-12 lg:py-12">
        <p className="font-display text-xl font-bold">TravelMind AI</p>
        <div className="pb-24 sm:pb-36 lg:pb-56">
          <h1 className="max-w-lg text-4xl leading-[1.05] font-bold sm:text-6xl">Tu viaje por el Perú, día por día</h1>
          <p className="mt-5 max-w-md text-lg text-white/85">
            Elige un destino, fechas y presupuesto. Recibe un itinerario con el clima previsto y el costo estimado.
          </p>
        </div>
        <svg
          aria-hidden="true"
          viewBox="0 0 800 260"
          preserveAspectRatio="xMidYMax slice"
          className="absolute inset-x-0 bottom-0 -z-10 h-40 w-full sm:h-64"
        >
          <circle cx="610" cy="70" r="38" fill="#f5b81c" />
          <path d="M0 190 130 80l70 60 110-120 130 150 90-70 120 100 150-90v150H0z" fill="#3148b8" />
          <path d="m310 20-46 50 30-8 22 16 20-14 24 10z" fill="#fff" />
          <path d="m130 80-28 24 22-4 14 10 18-8z" fill="#fff" />
          <path d="M0 235c120-60 230-50 340-20s230 20 460-35v80H0z" fill="#142169" />
        </svg>
      </section>

      <main className="flex items-center bg-white px-6 py-10 sm:px-12">
        <form onSubmit={submit} noValidate className="mx-auto w-full max-w-sm space-y-5" key={mode}>
          <h2 className="text-2xl font-bold">{isNew ? 'Crea tu cuenta' : 'Inicia sesión'}</h2>
          {error && error.message && Object.keys(fields).length === 0 && <Notice tone="error">{error.message}</Notice>}
          {isNew && (
            <Field label="Nombre" error={fields.name}>
              {(p) => <input {...p} name="name" className="input" autoComplete="name" maxLength={80} required />}
            </Field>
          )}
          <Field label="Correo" error={fields.email}>
            {(p) => <input {...p} name="email" type="email" className="input" autoComplete="email" required />}
          </Field>
          <Field label="Contraseña" error={fields.password} hint={isNew ? 'Al menos 12 caracteres.' : undefined}>
            {(p) => (
              <input
                {...p}
                name="password"
                type="password"
                className="input"
                autoComplete={isNew ? 'new-password' : 'current-password'}
                maxLength={128}
                required
              />
            )}
          </Field>
          <button type="submit" className="btn-primary w-full" disabled={busy}>
            {busy ? 'Un momento…' : isNew ? 'Crear cuenta' : 'Iniciar sesión'}
          </button>
          <p className="text-muted">
            {isNew ? '¿Ya tienes cuenta?' : '¿Es tu primera vez?'}{' '}
            <button
              type="button"
              className="min-h-11 cursor-pointer font-semibold text-cobalt underline"
              onClick={() => {
                setMode(isNew ? 'login' : 'register');
                setError(null);
              }}
            >
              {isNew ? 'Inicia sesión' : 'Crea una cuenta'}
            </button>
          </p>
        </form>
      </main>
    </div>
  );
}
