import { createContext, useContext, useEffect, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, Route, Routes, useLocation, useNavigate } from 'react-router';
import { ApiError, api, type User } from './api';
import { Loading, Notice } from './components/ui';
import { AuthPage } from './pages/Auth';
import { HistoryPage } from './pages/History';
import { NewTripPage } from './pages/NewTrip';
import { TripPage } from './pages/Trip';

interface AuthState {
  user: User;
  expire: () => void;
}
const AuthContext = createContext<AuthState | null>(null);

/** Devuelve un manejador que cierra la sesión local cuando el servidor responde 401. */
export function useExpire() {
  const auth = useContext(AuthContext);
  return (error: unknown) => {
    if (error instanceof ApiError && error.status === 401) auth?.expire();
  };
}

function Brand() {
  return (
    <Link to="/" className="flex min-h-11 items-center gap-2.5 font-display text-lg font-bold sm:text-xl">
      <img src="/icon.svg" alt="" className="size-8" />
      TravelMind AI
    </Link>
  );
}

function Layout({ user, onLogout }: { user: User; onLogout: () => void }) {
  const location = useLocation();
  useEffect(() => {
    // Con llaves: en Chrome scrollTo devuelve una promesa, que React tomaría como función de limpieza.
    window.scrollTo(0, 0);
  }, [location.pathname, location.search]);
  const link = ({ isActive }: { isActive: boolean }) =>
    `inline-flex min-h-11 items-center rounded-lg px-3 font-semibold ${isActive ? 'bg-cobalt-soft text-cobalt-deep' : 'text-muted hover:text-ink'}`;
  return (
    <>
      <a href="#contenido" className="sr-only focus:not-sr-only focus:absolute focus:m-2 focus:bg-white focus:p-3">
        Saltar al contenido
      </a>
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center gap-x-2 gap-y-1 px-4 py-2.5 sm:gap-x-4">
          <Brand />
          <nav aria-label="Principal" className="order-last flex w-full gap-1 sm:order-none sm:w-auto sm:flex-1">
            <NavLink to="/" end className={link}>
              Nuevo viaje
            </NavLink>
            <NavLink to="/viajes" className={link}>
              Mis viajes
            </NavLink>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <span className="hidden max-w-40 truncate text-muted sm:block">{user.name}</span>
            <button type="button" onClick={onLogout} className="min-h-11 cursor-pointer font-semibold underline sm:px-2">
              Cerrar sesión
            </button>
          </div>
        </div>
      </header>
      <main id="contenido" className="mx-auto max-w-5xl px-4 py-8 sm:py-10">
        <Outlet />
      </main>
      <footer className="mx-auto max-w-5xl px-4 pb-10 text-sm text-muted">
        Proyecto académico. Los costos son estimaciones, no precios de venta. Clima de{' '}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noreferrer">
          Open-Meteo
        </a>{' '}
        (CC BY 4.0).
      </footer>
    </>
  );
}

export function App() {
  const [user, setUser] = useState<User | null | undefined>();
  const [problem, setProblem] = useState('');
  const navigate = useNavigate();

  useEffect(() => {
    api.me().then(setUser, (e: ApiError) => {
      if (e.status !== 401) setProblem(e.message);
      setUser(null);
    });
  }, []);

  if (user === undefined) return <div className="px-6"><Loading label="Abriendo TravelMind…" /></div>;
  if (!user) {
    return (
      <>
        {problem && <div className="p-4"><Notice tone="error">{problem}</Notice></div>}
        <AuthPage onAuth={(u) => { setProblem(''); setUser(u); }} />
      </>
    );
  }

  const logout = async () => {
    try {
      await api.logout();
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 401)) return window.alert('No se pudo cerrar la sesión. Intenta de nuevo.');
    }
    setUser(null);
    navigate('/');
  };

  return (
    <AuthContext value={{ user, expire: () => setUser(null) }}>
      <Routes>
        <Route element={<Layout user={user} onLogout={logout} />}>
          <Route index element={<NewTripPage />} />
          <Route path="viajes" element={<HistoryPage />} />
          <Route path="viajes/:id" element={<TripPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </AuthContext>
  );
}
