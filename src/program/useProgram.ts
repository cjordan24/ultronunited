// The program model as the interface holds it: one graph and its proposals for the selected project, read from the server.
// Opening the program view checks the repository for changes first (one stat call per unchanged file), so what is shown is current.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ProgramGraph, ProgramNode, Proposal, RefreshResult, ScreensView } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';

export interface ProgramState {
  graph: ProgramGraph | null;
  proposals: Proposal[];
  screens: ScreensView | null; // the captured screens and how far the code has moved since; null until read
  error: string | null;
  busy: boolean;
  checked: RefreshResult | null; // the last refresh: what it read and what it reused
  selected: string[]; // node keys the user ticked, to analyse or to propose a change to
  toggle: (key: string) => void;
  clear: () => void;
  refresh: () => Promise<void>;
  reload: () => Promise<void>;
  byKey: Map<string, ProgramNode>;
  byId: Map<string, ProgramNode>;
}

export function useProgram(projectId: string, enabled: boolean): ProgramState {
  const [graph, setGraph] = useState<ProgramGraph | null>(null);
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [screens, setScreens] = useState<ScreensView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<RefreshResult | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const checkedFor = useRef('');

  const reload = useCallback(async () => {
    if (!projectId) return;
    try {
      const [g, p, sc] = await Promise.all([get<ProgramGraph>(`/projects/${projectId}/program`), get<Proposal[]>(`/projects/${projectId}/proposals`), get<ScreensView>(`/projects/${projectId}/screens`).catch(() => null)]);
      setGraph(g); setProposals(p); setScreens(sc); setError(null);
    } catch (e) { setError((e as Error).message); }
  }, [projectId]);

  const refresh = useCallback(async () => {
    if (!projectId) return;
    setBusy(true);
    try { setChecked(await api<RefreshResult>('POST', `/projects/${projectId}/program/refresh`)); await reload(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }, [projectId, reload]);

  useEffect(() => {
    if (!enabled || !projectId) { checkedFor.current = ''; return; } // leaving the view forgets the check, so entering it again reads what changed
    setGraph(null); setProposals([]); setScreens(null); setSelected([]);
    if (checkedFor.current !== projectId) { checkedFor.current = projectId; void refresh(); } else void reload();
  }, [enabled, projectId]); // eslint-disable-line react-hooks/exhaustive-deps

  const byKey = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.key, n])), [graph]);
  const byId = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  return {
    graph, proposals, screens, error, busy, checked, selected, byKey, byId, refresh, reload,
    toggle: (key) => setSelected((s) => (s.includes(key) ? s.filter((k) => k !== key) : [...s, key])),
    clear: () => setSelected([]),
  };
}
