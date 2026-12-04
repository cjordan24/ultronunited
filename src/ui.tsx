import { cloneElement, useCallback, useEffect, useId, useState, type ReactElement, type ReactNode } from 'react';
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

// The honest capability ledger, opened on request from Settings. It is never shown by default.
export function Ledger() {
  return (
    <details className="more">
      <summary>What is implemented · {FEATURES.filter((f) => f.status === 'implemented').length} of {FEATURES.length}</summary>
      {MODULES.map((m) => (
        <div key={m.key} role="group" aria-label={m.label}>
          <h3>{m.label}</h3>
          <ul className="tight small">
            {FEATURES.filter((f) => f.module === m.key).map((f) => <li key={f.name}><span className={`badge ${f.status === 'implemented' ? 'ok' : 'planned'}`}>{f.status === 'implemented' ? 'Implemented' : `Planned · Phase ${f.phase}`}</span> {f.name}</li>)}
          </ul>
        </div>
      ))}
    </details>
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

// One page of a list at a time, so an inspector never becomes a long document.
export function usePage<T>(items: T[], size: number) {
  const [at, setAt] = useState(0);
  const pages = Math.max(1, Math.ceil(items.length / size));
  const page = Math.min(at, pages - 1);
  return { shown: items.slice(page * size, page * size + size), page, pages, setPage: setAt, total: items.length };
}

export function Pager({ page, pages, setPage, label, total }: { page: number; pages: number; setPage: (n: number) => void; label: string; total?: number }) {
  if (pages <= 1) return null;
  return (
    <div className="pager" role="group" aria-label={`${label} pages`}>
      <button type="button" className="btn small" disabled={page === 0} onClick={() => setPage(page - 1)} aria-label={`Previous ${label}`}>‹</button>
      <span aria-live="polite">{page + 1} of {pages}{total === undefined ? '' : ` · ${total} in all`}</span>
      <button type="button" className="btn small" disabled={page >= pages - 1} onClick={() => setPage(page + 1)} aria-label={`Next ${label}`}>›</button>
    </div>
  );
}

// A small menu for infrequent actions. Native <details>, so it works with a keyboard and no script.
export function Menu({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="menu" onKeyDown={(e) => { if (e.key === 'Escape' && e.currentTarget.open) { e.stopPropagation(); e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); } }}
      onClick={(e) => { if ((e.target as HTMLElement).closest('a')) e.currentTarget.open = false; }}>
      <summary className="btn">{label}</summary>
      <div className="menu-items">{children}</div>
    </details>
  );
}

// A row that opens one thing: a label, an optional count or state, and where it leads.
export function Rows({ label, rows }: { label: string; rows: { href: string; title: string; note?: ReactNode; current?: boolean }[] }) {
  return (
    <ul className="rows" aria-label={label}>
      {rows.map((r) => <li key={r.href + r.title}><a href={r.href} aria-current={r.current ? 'true' : undefined}><span>{r.title}</span>{r.note !== undefined && <small>{r.note}</small>}<span aria-hidden="true">›</span></a></li>)}
    </ul>
  );
}
