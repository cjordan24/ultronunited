import { useState } from 'react';
import { AgentOrb, BotGrid } from '../AgentOrb.tsx';
import { CATALOG, type Kind } from '../catalog.ts';
import { kitFiles, kitNotes, setupPrompt, type Kit } from '../generate.ts';
import { go, href, KIT_STEPS, type KitStep } from '../route.ts';
import { download, newId } from '../store.ts';
import { CopyButton, Lines, Text } from '../ui.tsx';
import { Frame, usePager, useWorkspace } from '../workspace.tsx';

const HUE = 'rgb(250 232 190)';
const KITS = { to: ['kits'], label: 'Projects' };
const STEP_LABEL: Record<KitStep, string> = { brief: 'Brief', tools: 'Tools', agents: 'Agents', export: 'Export' };
const SHORT: Record<Kind, string> = { 'mcp-server': 'MCP', 'claude-code': 'Claude Code', 'claude-api': 'API', resource: 'Directory' };

export function blankKit(toolIds: string[] = []): Kit {
  const now = new Date().toISOString();
  return {
    id: newId(), name: '', goal: '', stack: '', repo: '', firstPhase: '',
    rules: ['Stay inside the approved brief (BRIEF.md). A new capability needs a new brief and my approval.', 'Run only the tests a change can affect, and never weaken a test to make it pass.'],
    acceptance: [], toolIds, agentIds: ['project-manager', 'regression-controller', 'scope-controller'], createdAt: now, updatedAt: now,
  };
}

export function KitsPanel() {
  const { saved, update } = useWorkspace();
  const { items, pager } = usePager(saved.kits, 6, 'kits');
  const create = () => {
    const k = blankKit();
    update((s) => ({ ...s, kits: [k, ...s.kits] }));
    go('kit', k.id, 'brief');
  };
  return (
    <Frame title="New project" eyebrow={`${saved.kits.length} kits`} hue={HUE}
      foot={<button type="button" className="btn primary" onClick={create}>New kit</button>}>
      <ul className="rows" aria-label="Kits">
        {items.map((k) => (
          <li key={k.id}>
            <a href={href('kit', k.id, 'export')}>
              <span>{k.name || 'Untitled'}</span>
              <small>{k.toolIds.length} tools · {k.agentIds.length} agents</small>
            </a>
          </li>
        ))}
      </ul>
      {pager}
    </Frame>
  );
}

export function KitPanel({ id, step }: { id: string; step: KitStep }) {
  const { saved, update, agents } = useWorkspace();
  const kit = saved.kits.find((k) => k.id === id) ?? null;
  if (!kit) return <Frame title="Not found" eyebrow="New project" back={KITS}><p className="muted">{id}</p></Frame>;
  const patch = (p: Partial<Kit>) => update((s) => ({ ...s, kits: s.kits.map((k) => (k.id === id ? { ...k, ...p, updatedAt: new Date().toISOString() } : k)) }));
  const toggle = (key: 'toolIds' | 'agentIds', v: string) => patch({ [key]: kit[key].includes(v) ? kit[key].filter((x) => x !== v) : [...kit[key], v] });
  const at = KIT_STEPS.indexOf(step);
  const next = KIT_STEPS[at + 1];
  const remove = () => {
    if (!confirm(`Delete ${kit.name || 'Untitled'}?`)) return;
    update((s) => ({ ...s, kits: s.kits.filter((k) => k.id !== id) }));
    go('kits');
  };

  const steps = (
    <ol className="steps" aria-label="Steps">
      {KIT_STEPS.map((s, i) => (
        <li key={s} aria-current={s === step ? 'step' : undefined}>
          <a href={href('kit', id, s)}>{i + 1}<span className="step-label"> {STEP_LABEL[s]}{s === 'tools' ? ` ${kit.toolIds.length}` : s === 'agents' ? ` ${kit.agentIds.length}` : ''}</span></a>
        </li>
      ))}
    </ol>
  );

  return (
    <Frame title={kit.name || 'Untitled'} eyebrow={steps} hue={HUE} back={KITS}
      foot={step === 'export' ? <ExportActions kit={kit} /> : <>
        <a className="btn primary" href={href('kit', id, next)}>{STEP_LABEL[next]} →</a>
        {step === 'brief' && <button type="button" className="btn danger" onClick={remove}>Delete</button>}
      </>}>
      {step === 'brief' && <Brief key={id} kit={kit} patch={patch} />}
      {step === 'tools' && <Picker items={CATALOG.map((t) => ({ id: t.id, label: t.name, group: SHORT[t.kind] }))} chosen={kit.toolIds} onToggle={(v) => toggle('toolIds', v)} label="Tools" />}
      {step === 'agents' && (
        <BotGrid items={agents} label="Agents" className="picks" resetKey={id} tile={(a) => {
          const on = kit.agentIds.includes(a.id);
          return (
            <button type="button" className="bot" aria-pressed={on} onClick={() => toggle('agentIds', a.id)}>
              <AgentOrb agent={a} state={on ? 'selected' : 'available'} />
              {on && <span className="bot-check" aria-hidden="true">✓</span>}
              <span className="bot-name">{a.title || a.id}</span>
            </button>
          );
        }} />
      )}
      {step === 'export' && <ExportBody kit={kit} />}
    </Frame>
  );
}

function Brief({ kit, patch }: { kit: Kit; patch: (p: Partial<Kit>) => void }) {
  return (
    <form onSubmit={(e) => e.preventDefault()}>
      <Text label="Name" value={kit.name} onChange={(name) => patch({ name })} />
      <Text label="Goal" value={kit.goal} onChange={(goal) => patch({ goal })} multiline />
      <Text label="Stack" value={kit.stack} onChange={(stack) => patch({ stack })} />
      <Text label="Repository" value={kit.repo} onChange={(repo) => patch({ repo })} />
      <Text label="First phase" value={kit.firstPhase} onChange={(firstPhase) => patch({ firstPhase })} multiline />
      <Lines label="Acceptance criteria" value={kit.acceptance} onChange={(acceptance) => patch({ acceptance })} />
      <Lines label="Rules" value={kit.rules} onChange={(rules) => patch({ rules })} />
    </form>
  );
}

// Toggle chips in pages, with a group filter when the items have groups.
function Picker({ items, chosen, onToggle, label }: { items: Array<{ id: string; label: string; group: string | null }>; chosen: string[]; onToggle: (id: string) => void; label: string }) {
  const groups = [...new Set(items.map((i) => i.group).filter((g): g is string => !!g))];
  const [group, setGroup] = useState<string | null>(null);
  const shown = items.filter((i) => !group || i.group === group || (group === '✓' && chosen.includes(i.id)));
  const { items: page, pager } = usePager(shown, 10, group ?? '');
  return (
    <>
      {groups.length > 0 && (
        <div className="chips" role="group" aria-label="Filter">
          <button type="button" aria-pressed={!group} onClick={() => setGroup(null)}>All</button>
          {groups.map((g) => <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}>{g}</button>)}
          <button type="button" aria-pressed={group === '✓'} onClick={() => setGroup('✓')}>✓ {chosen.length}</button>
        </div>
      )}
      <div className="chips picks" role="group" aria-label={label}>
        {page.map((i) => <button key={i.id} type="button" aria-pressed={chosen.includes(i.id)} onClick={() => onToggle(i.id)}>{chosen.includes(i.id) ? '✓ ' : ''}{i.label}</button>)}
      </div>
      {pager}
    </>
  );
}

function useKitOutput(kit: Kit) {
  const { agents } = useWorkspace();
  const files = kitFiles(kit, CATALOG, agents);
  const notes = kitNotes(kit, CATALOG);
  return { files, notes, prompt: setupPrompt(kit, files, notes) };
}

function ExportActions({ kit }: { kit: Kit }) {
  const { files, prompt } = useKitOutput(kit);
  const base = (kit.name || 'project').replace(/[^\w.-]+/g, '-');
  return (
    <>
      <CopyButton text={prompt} label="Copy Claude Code prompt" className="btn primary" />
      <details className="menu">
        <summary className="btn">Downloads</summary>
        <div className="menu-items">
          <button type="button" className="btn" onClick={() => download(`${base}-setup-prompt.md`, prompt, 'text/markdown')}>Setup prompt</button>
          {files.map((f) => <button key={f.path} type="button" className="btn" onClick={() => download(f.path.split('/').pop()!, f.content)}>{f.path}</button>)}
        </div>
      </details>
    </>
  );
}

function ExportBody({ kit }: { kit: Kit }) {
  const { files, notes } = useKitOutput(kit);
  const missing = [!kit.name.trim() && 'Name', !kit.goal.trim() && 'Goal', !kit.acceptance.some((a) => a.trim()) && 'Acceptance criteria'].filter(Boolean) as string[];
  return (
    <>
      {missing.length > 0 && <p className="warn small">Missing: {missing.join(', ')}</p>}
      <ul className="rows" aria-label="Files">
        {files.map((f) => <li key={f.path}><span className="file"><code>{f.path}</code><CopyButton text={f.content} className="btn small" /></span></li>)}
      </ul>
      {notes.map((n) => <p key={n} className="warn small">{n}</p>)}
    </>
  );
}
