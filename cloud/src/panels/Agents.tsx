import { useRef, useState } from 'react';
import type { AgentDefinition } from '../../../shared/schemas.ts';
import { AgentOrb, BotGrid } from '../AgentOrb.tsx';
import { agentMarkdown, agentProblems, blankAgent, CLAUDE_TOOLS, normaliseAgent } from '../generate.ts';
import { go, href } from '../route.ts';
import { download, isStandard, parseSaved, STANDARD_AGENTS } from '../store.ts';
import { Badge, CopyButton, Lines, Text } from '../ui.tsx';
import { Frame, useWorkspace } from '../workspace.tsx';

const HUE = 'rgb(232 44 62)';
const FARM = { to: ['agents'], label: 'Bot farm' };

export function AgentsPanel() {
  const { agents, saved, update } = useWorkspace();
  const [filter, setFilter] = useState<'all' | 'standard' | 'yours'>('all');
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const list = agents.filter((a) => filter === 'all' || (filter === 'standard') === isStandard(a.id));

  const importFile = async (file: File) => {
    try {
      const incoming = parseSaved(JSON.parse(await file.text()));
      update((s) => ({
        agents: [...s.agents.filter((a) => !incoming.agents.some((b) => b.id === a.id)), ...incoming.agents.filter((a) => !isStandard(a.id))],
        kits: [...s.kits.filter((k) => !incoming.kits.some((b) => b.id === k.id)), ...incoming.kits],
        savedTools: [...new Set([...s.savedTools, ...incoming.savedTools])],
      }));
      setMessage(`+${incoming.agents.length} agents · +${incoming.kits.length} kits · +${incoming.savedTools.length} tools`);
    } catch {
      setMessage('Not a Mission Control Cloud export');
    }
  };

  return (
    <Frame title="Bot farm" eyebrow={`${STANDARD_AGENTS.length} standard · ${saved.agents.length} yours`} hue={HUE}
      foot={<>
        <a className="btn primary" href={href('agent', 'new')}>New agent</a>
        <button type="button" className="btn" onClick={() => download('mission-control-cloud.json', JSON.stringify({ format: 'mission-control-cloud/1', ...saved }, null, 2), 'application/json')}>Export</button>
        <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Import</button>
        <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
      </>}>
      {message && <p className="counts" role="status">{message}</p>}
      <div className="chips" role="group" aria-label="Filter">
        {(['all', 'standard', 'yours'] as const).map((k) => (
          <button key={k} type="button" aria-pressed={filter === k} onClick={() => setFilter(k)}>{k === 'all' ? 'All' : k === 'standard' ? 'Standard' : 'Yours'}</button>
        ))}
      </div>
      <BotGrid items={list} label="Agents" resetKey={filter} tile={(a) => (
        <a className="bot" href={href('agent', a.id)} title={`${a.title || a.id} · ${a.model}${a.readOnly ? '' : ' · edits files'}`}>
          <AgentOrb agent={a} />
          <span className="bot-name">{a.title || a.id}</span>
        </a>
      )} />
      {list.length === 0 && <p className="muted">0</p>}
    </Frame>
  );
}

export function AgentPanel({ id, view }: { id: string; view: 'view' | 'edit' | 'file' }) {
  const { agents, update } = useWorkspace();
  const agent = agents.find((a) => a.id === id) ?? null;
  if (!agent) return <Frame title="Not found" eyebrow="Agent" back={FARM}><p className="muted">{id}</p></Frame>;
  if (view === 'edit' && !isStandard(id)) return <AgentEditor original={agent} />;
  if (view === 'file') {
    return (
      <Frame title={`${agent.id}.md`} eyebrow={agent.title} hue={HUE} back={{ to: ['agent', agent.id], label: agent.title || agent.id }}
        foot={<CopyButton text={agentMarkdown(agent)} label="Copy file" className="btn primary" />}>
        <pre className="reader">{agentMarkdown(agent)}</pre>
      </Frame>
    );
  }

  const standard = isStandard(agent.id);
  const duplicate = () => {
    const taken = new Set(agents.map((a) => a.id));
    let n = 1;
    let newId = `${agent.id}-custom`;
    while (taken.has(newId)) newId = `${agent.id}-custom-${++n}`;
    update((s) => ({ ...s, agents: [...s.agents, { ...agent, id: newId, title: `${agent.title} (copy)` }] }));
    go('agent', newId, 'edit');
  };
  const remove = () => {
    if (!confirm(`Delete ${agent.id}?`)) return;
    update((s) => ({ ...s, agents: s.agents.filter((x) => x.id !== agent.id), kits: s.kits.map((k) => ({ ...k, agentIds: k.agentIds.filter((x) => x !== agent.id) })) }));
    go('agents');
  };

  return (
    <Frame title={agent.title || agent.id} eyebrow={standard ? 'Standard agent' : 'Your agent'} hue={HUE} back={FARM}
      foot={<>
        <CopyButton text={agentMarkdown(agent)} label="Copy file" className="btn primary" />
        <button type="button" className="btn" onClick={() => download(`${agent.id}.md`, agentMarkdown(agent), 'text/markdown')}>Download</button>
        <details className="menu">
          <summary className="btn">More</summary>
          <div className="menu-items">
            <a className="btn" href={href('agent', agent.id, 'file')}>View file</a>
            <button type="button" className="btn" onClick={duplicate}>Duplicate</button>
            {!standard && <a className="btn" href={href('agent', agent.id, 'edit')}>Edit</a>}
            {!standard && <button type="button" className="btn danger" onClick={remove}>Delete</button>}
          </div>
        </details>
      </>}>
      <div className="agent-hero">
        <AgentOrb agent={agent} />
        <dl className="facts compact">
          <dt>Name</dt><dd><code>{agent.id}</code></dd>
          <dt>Model</dt><dd>{agent.model}</dd>
          <dt>Tools</dt><dd>{agent.tools.join(', ')}</dd>
          <dt>Files</dt><dd>{agent.readOnly ? 'Read-only' : <Badge tone="warn">Edits files</Badge>}</dd>
        </dl>
      </div>
      <p className="clamp">{agent.description}</p>
    </Frame>
  );
}

export function NewAgentPanel() {
  return <AgentEditor original={null} />;
}

function AgentEditor({ original }: { original: AgentDefinition | null }) {
  const { agents, update } = useWorkspace();
  const [draft, setDraft] = useState<AgentDefinition>(original ?? blankAgent());
  const [tried, setTried] = useState(false);
  const set = <K extends keyof AgentDefinition>(k: K, v: AgentDefinition[K]) => setDraft({ ...draft, [k]: v });
  const a = normaliseAgent(draft);
  const problems = agentProblems(a);
  if (agents.some((x) => x.id === a.id && x.id !== original?.id)) problems.push(`${a.id} is taken.`);

  const save = () => {
    setTried(true);
    if (problems.length) return;
    update((s) => ({
      ...s,
      agents: [...s.agents.filter((x) => x.id !== original?.id), a],
      kits: original && original.id !== a.id ? s.kits.map((k) => ({ ...k, agentIds: k.agentIds.map((x) => (x === original.id ? a.id : x)) })) : s.kits,
    }));
    go('agent', a.id);
  };

  return (
    <Frame title={original ? `Edit ${original.title || original.id}` : 'New agent'} eyebrow="Bot farm" hue={HUE}
      back={original ? { to: ['agent', original.id], label: original.title || original.id } : FARM}
      foot={<>
        <button type="button" className="btn primary" onClick={save}>Save</button>
        {tried && problems.length > 0 && <p className="error small" role="alert">{problems.join(' ')}</p>}
      </>}>
      <form onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Text label="Name" placeholder="lowercase-with-hyphens" value={draft.id} onChange={(v) => set('id', v)} />
        <Text label="Title" value={draft.title} onChange={(v) => set('title', v)} />
        <Text label="Description" value={draft.description} onChange={(v) => set('description', v)} multiline />
        <Text label="Purpose" value={draft.purpose} onChange={(v) => set('purpose', v)} />
        <label className="field">
          <span className="field-label">Model</span>
          <select value={draft.model} onChange={(e) => set('model', e.target.value as AgentDefinition['model'])}>
            {(['haiku', 'sonnet', 'opus', 'inherit'] as const).map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <fieldset className="field">
          <legend className="field-label">Tools</legend>
          <div className="chips">
            {CLAUDE_TOOLS.map((t) => (
              <button key={t} type="button" aria-pressed={draft.tools.includes(t)} onClick={() => set('tools', draft.tools.includes(t) ? draft.tools.filter((x) => x !== t) : [...draft.tools, t])}>{t}</button>
            ))}
          </div>
        </fieldset>
        <Lines label="When it is used" value={draft.activation} onChange={(v) => set('activation', v)} />
        <Lines label="Responsibilities" value={draft.responsibilities} onChange={(v) => set('responsibilities', v)} />
        <Lines label="Not its job" value={draft.exclusions} onChange={(v) => set('exclusions', v)} />
        <Lines label="Report format" value={draft.reportFormat} onChange={(v) => set('reportFormat', v)} />
        <Lines label="Done when" value={draft.completionCriteria} onChange={(v) => set('completionCriteria', v)} />
      </form>
    </Frame>
  );
}
