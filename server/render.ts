// Markdown exports. Pure functions of recorded data: nothing here infers or invents content.
import { RESOURCE_PROFILE_DEFS } from '../shared/features.ts';
import { ASSIGNMENT_SECTIONS, HANDOFF_TEMPLATES, type Assignment, type Handoff, type Policy, type Project, type ScopeRequest } from '../shared/schemas.ts';

// A fence longer than any backtick run inside the text, so the prompt can never break out of its block.
function fenced(text: string): string {
  const longest = Math.max(2, ...(text.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  return `${fence}text\n${text}\n${fence}`;
}

export function assignmentMarkdown(a: Assignment, project: Project | null, policies: Policy[], scopeRequests: ScopeRequest[] = []): string {
  const profile = RESOURCE_PROFILE_DEFS.find((p) => p.key === a.structure.resourceProfile)!;
  const out: string[] = [
    `# Assignment: ${a.title}`,
    [
      `- Project: ${project ? `${project.name} (\`${project.path}\`)` : 'none selected'}`,
      `- State: ${a.state}`,
      `- Created: ${a.createdAt}`,
      `- Assignment ID: ${a.id}`,
    ].join('\n'),
    '## Original prompt (verbatim)',
    fenced(a.originalPrompt),
    '## Original user intent',
    a.structure.intent || '_Not recorded._',
  ];

  for (const section of ASSIGNMENT_SECTIONS) {
    const items = a.structure.sections[section.key] ?? [];
    const line = (i: (typeof items)[number]) =>
      `- ${i.text}${section.key === 'relevantFiles' ? (i.verified ? ' — verified in repository' : ' — NOT verified in repository') : ''}${i.scopeRequestId ? ` (added by approved scope-change request ${i.scopeRequestId.slice(0, 8)})` : ''}`;
    const user = items.filter((i) => i.source === 'user');
    const mc = items.filter((i) => i.source === 'mission-control');
    out.push(`## ${section.label}`);
    if (items.length === 0) out.push('_None recorded._');
    if (user.length) out.push(`**Stated by the user**\n${user.map(line).join('\n')}`);
    if (mc.length) out.push(`**Recommended by Mission Control** (not mandatory unless the user accepts)\n${mc.map(line).join('\n')}`);
  }

  out.push('## Scope-change requests');
  if (scopeRequests.length === 0) out.push('_None raised._');
  for (const r of scopeRequests) {
    out.push([
      `**${r.status.toUpperCase()}** · request ${r.id.slice(0, 8)} · raised ${r.createdAt}${r.decidedAt ? ` · decided ${r.decidedAt}` : ''}`,
      `- Requested work: ${r.description}`,
      `- Reason: ${r.reason}`,
      `- Estimated cost: ${r.estimatedCost || 'not given'}`,
      r.status === 'approved' ? `- Outcome: added to "${ASSIGNMENT_SECTIONS.find((x) => x.key === r.section)!.label}". The original prompt is unchanged.` : r.status === 'declined' ? '- Outcome: declined. This work is not part of the assignment.' : '- Outcome: awaiting the user\'s decision. This work is not part of the assignment.',
    ].join('\n'));
  }
  if (a.structure.suggestions.length) {
    out.push('## Optional improvements (not part of the assignment)', a.structure.suggestions.map((x) => `- ${x}`).join('\n'));
  }

  out.push(
    '## Resource budget',
    `Profile: **${profile.label}** (advisory; not enforced in this version)\n- Agents: up to ${profile.maxAgents}\n- Retry limit per failing command: ${profile.retryLimit}\n- Testing: ${profile.testing}\n- Models: ${profile.models}`,
    '## Standing rules',
    policies.map((p) => `- ${p.rule}${p.scope === 'project' ? ' (project rule)' : ''}`).join('\n') || '_No rules enabled._',
    '---',
    '_Exported by CodeStar Mission Control. This document defines work; it does not show that any work, agent, or test has been run._',
  );
  return out.join('\n\n') + '\n';
}

export function handoffMarkdown(h: Handoff, project: Project, assignment: Assignment | null): string {
  const out: string[] = [
    `# ${h.kind === 'initial' ? 'Initial assignment handoff' : 'Final execution handoff'}: ${h.title}`,
    [
      `- Project: ${project.name} (\`${project.path}\`)`,
      `- Repository HEAD at last scan: ${project.scan?.gitHead ?? 'unknown'}${project.scan?.gitBranch ? ` on ${project.scan.gitBranch}` : ''}`,
      `- Assignment: ${assignment ? `${assignment.title} (${assignment.id})` : 'none linked'}`,
      `- Created: ${h.createdAt}`,
      `- Updated: ${h.updatedAt}`,
    ].join('\n'),
  ];
  for (const section of HANDOFF_TEMPLATES[h.kind]) {
    out.push(`## ${section.label}`, h.sections[section.key]?.trim() || '_Not recorded._');
  }
  out.push('---', '_Entered manually in CodeStar Mission Control. Sections are not yet populated from recorded execution evidence._');
  return out.join('\n\n') + '\n';
}
