import { useEffect, useState } from 'react';

// Every view is a state of the one inspector, with an address. The Phase 7.0 addresses
// (#/home, #/discover, #/agents, #/new, #/settings) still resolve.
export type Route =
  | { panel: 'core' }
  | { panel: 'repo'; repo: string; handoff: string | null }
  | { panel: 'tools' }
  | { panel: 'tool'; id: string }
  | { panel: 'agents' }
  | { panel: 'agent'; id: string; view: 'view' | 'edit' | 'file' }
  | { panel: 'agent-new' }
  | { panel: 'kits' }
  | { panel: 'kit'; id: string; step: KitStep }
  | { panel: 'settings' };

export const KIT_STEPS = ['brief', 'tools', 'agents', 'export'] as const;
export type KitStep = (typeof KIT_STEPS)[number];

const dec = (s: string | undefined) => (s ? decodeURIComponent(s) : '');

export function parse(hash: string): Route {
  const p = hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  switch (p[0]) {
    case undefined: case 'home': return { panel: 'core' };
    case 'repo': return p[1] && p[2] ? { panel: 'repo', repo: `${dec(p[1])}/${dec(p[2])}`, handoff: p[3] === 'handoff' && p[4] ? dec(p[4]) : null } : { panel: 'core' };
    case 'tools': case 'discover': return { panel: 'tools' };
    case 'tool': return p[1] ? { panel: 'tool', id: dec(p[1]) } : { panel: 'tools' };
    case 'agents': return { panel: 'agents' };
    case 'agent':
      if (p[1] === 'new') return { panel: 'agent-new' };
      return p[1] ? { panel: 'agent', id: dec(p[1]), view: p[2] === 'edit' ? 'edit' : p[2] === 'file' ? 'file' : 'view' } : { panel: 'agents' };
    case 'kits': case 'new': return { panel: 'kits' };
    case 'kit': return p[1] ? { panel: 'kit', id: dec(p[1]), step: (KIT_STEPS as readonly string[]).includes(p[2]) ? (p[2] as KitStep) : 'brief' } : { panel: 'kits' };
    case 'settings': return { panel: 'settings' };
    default: return { panel: 'core' };
  }
}

export const href = (...parts: string[]) => `#/${parts.map(encodeURIComponent).join('/')}`;
export const go = (...parts: string[]) => { location.hash = href(...parts); };
export const repoHref = (repo: string, ...rest: string[]) => href('repo', ...repo.split('/'), ...rest);

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parse(location.hash));
  useEffect(() => {
    const on = () => setRoute(parse(location.hash));
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return route;
}

// Which station on the ring a route belongs to.
export type Station = 'monitor' | 'discover' | 'farm' | 'kits';
export function stationOf(r: Route): Station | null {
  switch (r.panel) {
    case 'core': case 'repo': return 'monitor';
    case 'tools': case 'tool': return 'discover';
    case 'agents': case 'agent': case 'agent-new': return 'farm';
    case 'kits': case 'kit': return 'kits';
    default: return null;
  }
}
