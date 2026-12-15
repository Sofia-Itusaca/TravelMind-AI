import type { BudgetStatus, Status, Style } from './api';

const money = new Intl.NumberFormat('es-PE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const pen = (value: string | number) => `S/\u00a0${money.format(Number(value))}`;

// Las fechas sin hora se interpretan en UTC para que no cambien de día según la zona horaria.
const asDate = (iso: string) => new Date(`${iso}T00:00:00Z`);
const dateFormat = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('es-PE', { timeZone: 'UTC', ...options });
const long = dateFormat({ weekday: 'long', day: 'numeric', month: 'long' });
const short = dateFormat({ day: 'numeric', month: 'short' });
const withYear = dateFormat({ day: 'numeric', month: 'short', year: 'numeric' });

export const longDate = (iso: string) => long.format(asDate(iso));
export const shortDate = (iso: string) => short.format(asDate(iso));
export const dateRange = (start: string, end: string) =>
  start === end ? withYear.format(asDate(start)) : `${shortDate(start)} – ${withYear.format(asDate(end))}`;
/** Punto final de una frase; evita duplicarlo tras abreviaturas como «dic.» o «p. m.». */
export const sentence = (text: string) => (text.endsWith('.') ? text : `${text}.`);
export const dateTime = (iso: string) =>
  new Intl.DateTimeFormat('es-PE', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Lima' }).format(
    new Date(iso),
  );

export const addDays = (iso: string, days: number) => {
  const d = asDate(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};
export const countDays = (start: string, end: string) =>
  start && end ? Math.round((asDate(end).getTime() - asDate(start).getTime()) / 86_400_000) + 1 : 0;
export const todayInLima = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const STYLE: Record<Style, string> = { economico: 'Económico', estandar: 'Estándar', confort: 'Confort' };
export const STATUS: Record<Status, string> = {
  EN_PROCESO: 'En preparación',
  COMPLETADO: 'Listo',
  COMPLETADO_CON_ADVERTENCIAS: 'Listo con avisos',
  FALLIDO: 'No se completó',
};
export const BUDGET: Record<BudgetStatus, string> = {
  DENTRO: 'Dentro del presupuesto',
  AJUSTADO: 'Ajustado al presupuesto',
  EXCEDIDO: 'Supera el presupuesto',
};
export const INTERESTS: Record<string, string> = {
  historia: 'Historia',
  naturaleza: 'Naturaleza',
  aventura: 'Aventura',
  gastronomia: 'Gastronomía',
  cultura: 'Cultura',
  relajacion: 'Descanso',
};
