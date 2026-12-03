import { cloneElement, useCallback, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
import type { Feature, ModuleKey } from '../shared/features.ts';
import { FEATURES, MODULES } from '../shared/features.ts';

// Loads data on mount and whenever `reload` is called. Errors are shown, never swallowed.
export function useData<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loader().then((d) => { setData(d); setError(null); }, (e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(reload, [reload]);
  return { data, error, reload, setData };
}

export function StatusBadge({ feature }: { feature: Pick<Feature, 'status' | 'phase'> }) {
  return feature.status === 'implemented'
    ? <span className="badge ok">Implemented</span>
    : <span className="badge planned">Planned · Phase {feature.phase}</span>;
}

// Every module opens with its name, what it is for, and an honest list of what works today.
export function ModuleHeader({ module, actions }: { module: ModuleKey; actions?: ReactNode }) {
  const meta = MODULES.find((m) => m.key === module)!;
  const features = FEATURES.filter((f) => f.module === module);
  const done = features.filter((f) => f.status === 'implemented').length;
  return (
    <header className="module-header">
      <div className="module-title">
        <div>
          <h1>{meta.label}</h1>
          <p className="muted">{meta.summary}</p>
        </div>
        {actions}
      </div>
      <details className="capabilities" open={done === 0}>
        <summary>
          {done > 0 ? `${done} implemented` : 'Not implemented yet'} · {features.length - done} planned
        </summary>
        <ul>
          {features.map((f) => (
            <li key={f.name}><StatusBadge feature={f} /> <span>{f.name}</span></li>
          ))}
        </ul>
      </details>
    </header>
  );
}

export function ErrorNote({ error }: { error: string | null | undefined }) {
  return error ? <p className="error" role="alert">{error}</p> : null;
}

// The label names the control; the hint describes it (aria-describedby) rather than joining its name.
export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactElement<{ id?: string; 'aria-describedby'?: string }> }) {
  const id = useId();
  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>{label}</label>
      {hint && <span className="field-hint" id={`${id}-hint`}>{hint}</span>}
      {cloneElement(children, { id, 'aria-describedby': hint ? `${id}-hint` : undefined })}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <strong>{title}</strong>
      {children && <p>{children}</p>}
    </div>
  );
}

export const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : 'never');
