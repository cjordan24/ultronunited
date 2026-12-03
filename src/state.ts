// Small cross-view state: the selected project and mission live in localStorage (as they did in
// Phase 1), with an event so the project switcher and the open view stay in step.
import { useEffect, useState } from 'react';

const read = (key: string) => localStorage.getItem(key) ?? '';

function useStored(key: string): [string, (value: string) => void] {
  const [value, setValue] = useState(() => read(key));
  useEffect(() => {
    const sync = () => setValue(read(key));
    window.addEventListener(`mc:${key}`, sync);
    return () => window.removeEventListener(`mc:${key}`, sync);
  }, [key]);
  return [value, (next) => { store(key, next); }];
}

export function store(key: string, value: string) {
  if (value) localStorage.setItem(key, value); else localStorage.removeItem(key);
  window.dispatchEvent(new Event(`mc:${key}`));
}

export const useProjectId = () => useStored('mc.project');
export const useMissionId = () => useStored('mc.assignment');
export const go = (path: string) => { window.location.hash = `#/${path}`; };
