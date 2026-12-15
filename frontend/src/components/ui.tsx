import { type ReactNode, useId } from 'react';
import type { BudgetStatus, Status } from '../api';
import { BUDGET, STATUS } from '../format';

interface FieldProps {
  label: string;
  error?: string;
  hint?: string;
  children: (props: { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }) => ReactNode;
}

export function Field({ label, error, hint, children }: FieldProps) {
  const id = useId();
  const note = `${id}-note`;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block font-semibold">
        {label}
      </label>
      {children({ id, 'aria-invalid': Boolean(error), 'aria-describedby': error || hint ? note : undefined })}
      {(error || hint) && (
        <p id={note} className={`mt-1.5 text-sm ${error ? 'font-medium text-brick' : 'text-muted'}`}>
          {error ?? hint}
        </p>
      )}
    </div>
  );
}

const TONES = {
  info: 'border-cobalt/30 bg-cobalt-soft',
  warn: 'border-sun bg-sun-soft',
  error: 'border-brick/40 bg-brick-soft',
};

export function Notice({ tone = 'info', title, children }: { tone?: keyof typeof TONES; title?: string; children: ReactNode }) {
  return (
    <div role={tone === 'error' ? 'alert' : undefined} className={`rounded-xl border px-4 py-3 ${TONES[tone]}`}>
      {title && <p className="font-semibold">{title}</p>}
      <div className="text-pretty">{children}</div>
    </div>
  );
}

const STATUS_TONE: Record<Status, string> = {
  EN_PROCESO: 'bg-cobalt-soft text-cobalt-deep',
  COMPLETADO: 'bg-leaf-soft text-leaf',
  COMPLETADO_CON_ADVERTENCIAS: 'bg-sun-soft text-ink',
  FALLIDO: 'bg-brick-soft text-brick',
};
const BUDGET_TONE: Record<BudgetStatus, string> = {
  DENTRO: 'bg-leaf-soft text-leaf',
  AJUSTADO: 'bg-sun-soft text-ink',
  EXCEDIDO: 'bg-brick-soft text-brick',
};
const tag = 'inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-sm font-semibold';

export const StatusTag = ({ value }: { value: Status }) => (
  <span className={`${tag} ${STATUS_TONE[value]}`}>{STATUS[value]}</span>
);
export const BudgetTag = ({ value }: { value: BudgetStatus }) => (
  <span className={`${tag} ${BUDGET_TONE[value]}`}>{BUDGET[value]}</span>
);

export function Loading({ label }: { label: string }) {
  return (
    <p role="status" className="flex items-center gap-3 py-10 text-muted">
      <span className="size-5 animate-spin rounded-full border-2 border-line border-t-cobalt" aria-hidden="true" />
      {label}
    </p>
  );
}
