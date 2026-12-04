import { useRef, useState } from 'react';
import type { AgentDefinition } from '../../../shared/schemas.ts';
import { agentMarkdown, agentProblems, blankAgent, CLAUDE_TOOLS, normaliseAgent } from '../generate.ts';
import { download, isStandard, parseSaved, STANDARD_AGENTS, type Saved } from '../store.ts';
import { Badge, CopyButton, Empty, Lines, Text } from '../ui.tsx';

export function Agents({ saved, update }: { saved: Saved; update: (fn: (s: Saved) => Saved) => void }) {
  const [selected, setSelected] = useState<string>(STANDARD_AGENTS[0].id);
  const [draft, setDraft] = useState<{ original: string | null; agent: AgentDefinition; n: number } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const all = [...STANDARD_AGENTS, ...saved.agents];
  const agent = all.find((a) => a.id === selected) ?? null;

  const startDraft = (from: AgentDefinition | null) => {
    const base = from ? { ...from, id: isStandard(from.id) ? `${from.id}-custom` : from.id } : blankAgent();
    setDraft({ original: from && !isStandard(from.id) ? from.id : null, agent: base, n: Date.now() });
    setMessage(null);
  };

  const saveDraft = () => {
    if (!draft) return;
    const a = normaliseAgent(draft.agent);
    const problems = agentProblems(a);
    const taken = all.some((x) => x.id === a.id && x.id !== draft.original);
    if (taken) problems.push(`The name ${a.id} is already used.`);
    if (problems.length) {
      setMessage(problems.join(' '));
      return;
    }
    update((s) => ({
      ...s,
      agents: [...s.agents.filter((x) => x.id !== draft.original), a],
      kits: draft.original && draft.original !== a.id
        ? s.kits.map((k) => ({ ...k, agentIds: k.agentIds.map((id) => (id === draft.original ? a.id : id)) }))
        : s.kits,
    }));
    setSelected(a.id);
    setDraft(null);
    setMessage('Saved in this browser.');
  };

  const remove = (id: string) => {
    if (!confirm(`Delete ${id} from this browser? Project kits that use it will drop it.`)) return;
    update((s) => ({ ...s, agents: s.agents.filter((x) => x.id !== id), kits: s.kits.map((k) => ({ ...k, agentIds: k.agentIds.filter((x) => x !== id) })) }));
    setSelected(STANDARD_AGENTS[0].id);
  };

  const exportAll = () => download('mission-control-cloud.json', JSON.stringify({ format: 'mission-control-cloud/1', ...saved }, null, 2), 'application/json');

  const importFile = async (file: File) => {
    try {
      const incoming = parseSaved(JSON.parse(await file.text()));
      update((s) => ({
        agents: [...s.agents.filter((a) => !incoming.agents.some((b) => b.id === a.id)), ...incoming.agents.filter((a) => !isStandard(a.id))],
        kits: [...s.kits.filter((k) => !incoming.kits.some((b) => b.id === k.id)), ...incoming.kits],
        savedTools: [...new Set([...s.savedTools, ...incoming.savedTools])],
      }));
      setMessage(`Imported ${incoming.agents.length} agents, ${incoming.kits.length} kits and ${incoming.savedTools.length} saved tools. Matching names were replaced.`);
    } catch {
      setMessage('That file is not a Mission Control Cloud export.');
    }
  };

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <p className="eyebrow">Bot farm</p>
          <h1>Agent library</h1>
          <p className="muted small">Design Claude Code subagents and export them as <code>.claude/agents/&lt;name&gt;.md</code>. Nothing here runs an agent. Your agents are kept in this browser; use Export to move them.</p>
        </div>
        <div className="row">
          <button type="button" className="btn primary" onClick={() => startDraft(null)}>New agent</button>
          <button type="button" className="btn" onClick={exportAll}>Export</button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>Import</button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
        </div>
      </div>
      {message && <p className="notice" role="status">{message}</p>}

      <div className="split">
        <nav className="side" aria-label="Agents">
          <h3>Mission Control standard ({STANDARD_AGENTS.length})</h3>
          <ul className="pick">
            {STANDARD_AGENTS.map((a) => <AgentRow key={a.id} a={a} on={!draft && selected === a.id} onClick={() => { setDraft(null); setSelected(a.id); }} />)}
          </ul>
          <h3>Yours ({saved.agents.length})</h3>
          {saved.agents.length === 0 ? <Empty>None yet. Start one, or duplicate a standard agent.</Empty> : (
            <ul className="pick">
              {saved.agents.map((a) => <AgentRow key={a.id} a={a} on={!draft && selected === a.id} onClick={() => { setDraft(null); setSelected(a.id); }} />)}
            </ul>
          )}
        </nav>

        <section className="detail">
          {draft ? (
            <AgentEditor key={draft.n} draft={draft.agent} onChange={(agent) => setDraft({ ...draft, agent })} onSave={saveDraft} onCancel={() => { setDraft(null); setMessage(null); }} />
          ) : agent ? (
            <>
              <header className="detail-head">
                <div>
                  <h2>{agent.title || agent.id}</h2>
                  <p className="muted small"><code>{agent.id}</code> · {agent.model} · {agent.tools.join(', ')} · {agent.readOnly ? 'does not edit files' : 'can edit files'}</p>
                </div>
                <div className="row">
                  <CopyButton text={agentMarkdown(agent)} label="Copy file" className="btn primary" />
                  <button type="button" className="btn" onClick={() => download(`${agent.id}.md`, agentMarkdown(agent), 'text/markdown')}>Download .md</button>
                  {isStandard(agent.id) ? (
                    <button type="button" className="btn" onClick={() => startDraft(agent)}>Duplicate to edit</button>
                  ) : (
                    <>
                      <button type="button" className="btn" onClick={() => startDraft(agent)}>Edit</button>
                      <button type="button" className="btn danger" onClick={() => remove(agent.id)}>Delete</button>
                    </>
                  )}
                </div>
              </header>
              <p>{agent.description}</p>
              <pre className="reader">{agentMarkdown(agent)}</pre>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function AgentRow({ a, on, onClick }: { a: AgentDefinition; on: boolean; onClick: () => void }) {
  return (
    <li>
      <button type="button" aria-pressed={on} onClick={onClick}>
        <strong>{a.title || a.id}</strong>
        <span className="muted small">{a.model} · {a.readOnly ? 'read-only' : <Badge tone="warn">edits files</Badge>}</span>
      </button>
    </li>
  );
}

function AgentEditor({ draft, onChange, onSave, onCancel }: { draft: AgentDefinition; onChange: (a: AgentDefinition) => void; onSave: () => void; onCancel: () => void }) {
  const set = <K extends keyof AgentDefinition>(k: K, v: AgentDefinition[K]) => onChange({ ...draft, [k]: v });
  const preview = normaliseAgent(draft);
  const problems = agentProblems(preview);
  return (
    <form className="editor" onSubmit={(e) => { e.preventDefault(); onSave(); }}>
      <div className="grid2">
        <Text label="Name" hint="The subagent name and file name: lowercase-with-hyphens." value={draft.id} onChange={(v) => set('id', v)} />
        <Text label="Title" value={draft.title} onChange={(v) => set('title', v)} />
      </div>
      <Text label="Description" hint="Claude Code reads this to decide when to hand work to the agent. Say what it does and when to use it." value={draft.description} onChange={(v) => set('description', v)} multiline />
      <Text label="Purpose" value={draft.purpose} onChange={(v) => set('purpose', v)} />
      <div className="grid2">
        <label className="field">
          <span>Model</span>
          <select value={draft.model} onChange={(e) => set('model', e.target.value as AgentDefinition['model'])}>
            {(['haiku', 'sonnet', 'opus', 'inherit'] as const).map((m) => <option key={m}>{m}</option>)}
          </select>
        </label>
        <fieldset className="field">
          <legend>Tools</legend>
          <div className="checks">
            {CLAUDE_TOOLS.map((t) => (
              <label key={t}><input type="checkbox" checked={draft.tools.includes(t)} onChange={(e) => set('tools', e.target.checked ? [...draft.tools, t] : draft.tools.filter((x) => x !== t))} /> {t}</label>
            ))}
          </div>
          <small className="muted">{preview.readOnly ? 'Without Edit, Write or NotebookEdit the prompt says it does not edit files.' : 'This agent can edit files.'}</small>
        </fieldset>
      </div>
      <div className="grid2">
        <Lines label="When it is used" hint="One per line." value={draft.activation} onChange={(v) => set('activation', v)} />
        <Lines label="Responsibilities" hint="One per line." value={draft.responsibilities} onChange={(v) => set('responsibilities', v)} />
        <Lines label="Not its job" hint="One per line." value={draft.exclusions} onChange={(v) => set('exclusions', v)} />
        <Lines label="Report format" hint="One per line." value={draft.reportFormat} onChange={(v) => set('reportFormat', v)} />
        <Lines label="Done when" hint="One per line." value={draft.completionCriteria} onChange={(v) => set('completionCriteria', v)} />
      </div>
      {problems.length > 0 && <ul className="problems">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
      <div className="row">
        <button type="submit" className="btn primary">Save agent</button>
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
      </div>
      <h3>File preview</h3>
      <pre className="reader">{agentMarkdown(preview)}</pre>
    </form>
  );
}
