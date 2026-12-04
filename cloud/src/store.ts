import { useCallback, useEffect, useState } from 'react';
import type { AgentDefinition } from '../../shared/schemas.ts';
import { PERMANENT_AGENTS } from '../../server/agents.ts';
import type { Kit } from './generate.ts';

// Your agents, kits and saved tools live in this browser only (localStorage). Export and Import move
// them between browsers. Nothing is sent to the server.

const KEY = 'mc-cloud/v1';

export interface Saved {
  agents: AgentDefinition[];
  kits: Kit[];
  savedTools: string[];
}

const EMPTY: Saved = { agents: [], kits: [], savedTools: [] };

export const STANDARD_AGENTS: AgentDefinition[] = PERMANENT_AGENTS;
export const isStandard = (id: string) => STANDARD_AGENTS.some((a) => a.id === id);

function load(): Saved {
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? parseSaved(JSON.parse(raw)) : EMPTY;
  } catch {
    return EMPTY;
  }
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
const s = (v: unknown) => (typeof v === 'string' ? v : '');

// Accepts anything and keeps only well-formed records, so a hand-edited or old export can't break the app.
export function parseSaved(v: unknown): Saved {
  const o = (v ?? {}) as Record<string, unknown>;
  const agents = (Array.isArray(o.agents) ? o.agents : []).flatMap((x): AgentDefinition[] => {
    const a = (x ?? {}) as Record<string, unknown>;
    if (!s(a.id)) return [];
    const model = ['haiku', 'sonnet', 'opus', 'inherit'].includes(s(a.model)) ? (a.model as AgentDefinition['model']) : 'sonnet';
    return [{
      id: s(a.id), title: s(a.title), description: s(a.description), purpose: s(a.purpose), tools: strs(a.tools),
      readOnly: a.readOnly !== false, model, activation: strs(a.activation), responsibilities: strs(a.responsibilities),
      exclusions: strs(a.exclusions), reportFormat: strs(a.reportFormat), completionCriteria: strs(a.completionCriteria),
      deterministicFirst: typeof a.deterministicFirst === 'string' ? a.deterministicFirst : null,
    }];
  });
  const kits = (Array.isArray(o.kits) ? o.kits : []).flatMap((x): Kit[] => {
    const k = (x ?? {}) as Record<string, unknown>;
    if (!s(k.id)) return [];
    return [{
      id: s(k.id), name: s(k.name), goal: s(k.goal), stack: s(k.stack), repo: s(k.repo), rules: strs(k.rules),
      acceptance: strs(k.acceptance), firstPhase: s(k.firstPhase), toolIds: strs(k.toolIds), agentIds: strs(k.agentIds),
      createdAt: s(k.createdAt), updatedAt: s(k.updatedAt),
    }];
  });
  return { agents, kits, savedTools: strs(o.savedTools) };
}

export function useSaved() {
  const [saved, setSaved] = useState<Saved>(load);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === KEY) setSaved(load()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const update = useCallback((fn: (s: Saved) => Saved) => {
    setSaved((prev) => {
      const next = fn(prev);
      try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage full or blocked: keep in memory */ }
      return next;
    });
  }, []);
  return [saved, update] as const;
}

export function newId(): string {
  return crypto.randomUUID();
}

export function download(name: string, content: string, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
