// Stored records for each mission, gathered from the existing endpoints. Used by the planning
// status and the timeline. Everything returned was written by a real action in this app.
import type { Analysis, Assignment, ScopeRequest, Team } from '../../shared/schemas.ts';
import { get } from '../api.ts';
import { useData } from '../ui.tsx';

export interface MissionRecord { mission: Assignment; analyses: Analysis[]; requests: ScopeRequest[]; team: Team }

export function useMissionRecords(projectId: string) {
  return useData(async (): Promise<MissionRecord[]> => {
    const missions = (await get<Assignment[]>('/assignments')).filter((a) => !projectId || a.projectId === projectId).slice(0, 25);
    return Promise.all(missions.map(async (mission) => {
      const [analyses, requests, team] = await Promise.all([
        get<Analysis[]>(`/assignments/${mission.id}/analyses`), get<ScopeRequest[]>(`/assignments/${mission.id}/scope-requests`), get<Team>(`/assignments/${mission.id}/team`),
      ]);
      return { mission, analyses, requests, team };
    }));
  }, [projectId]);
}

export const itemsOf = (a: Assignment, source: 'user' | 'mission-control') => Object.values(a.structure.sections).flat().filter((i) => i!.source === source).length;
