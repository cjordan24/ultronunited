import { useState } from 'react';
import { CATALOG, KIND_LABEL } from '../catalog.ts';
import { kitFiles, kitNotes, setupPrompt, type Kit } from '../generate.ts';
import { download, newId, STANDARD_AGENTS, type Saved } from '../store.ts';
import { CopyButton, Empty, Lines, Text } from '../ui.tsx';

export function blankKit(toolIds: string[] = []): Kit {
  const now = new Date().toISOString();
  return {
    id: newId(), name: '', goal: '', stack: '', repo: '', firstPhase: '',
    rules: ['Stay inside the approved brief (BRIEF.md). A new capability needs a new brief and my approval.', 'Run only the tests a change can affect, and never weaken a test to make it pass.'],
    acceptance: [], toolIds, agentIds: ['project-manager', 'regression-controller', 'scope-controller'], createdAt: now, updatedAt: now,
  };
}

export function NewProject({ saved, update, selected, onSelect }: { saved: Saved; update: (fn: (s: Saved) => Saved) => void; selected: string | null; onSelect: (id: string | null) => void }) {
  const kit = saved.kits.find((k) => k.id === selected) ?? null;
  const agents = [...STANDARD_AGENTS, ...saved.agents];

  const create = () => {
    const k = blankKit();
    update((s) => ({ ...s, kits: [k, ...s.kits] }));
    onSelect(k.id);
  };
  const patch = (p: Partial<Kit>) => {
    if (!kit) return;
    update((s) => ({ ...s, kits: s.kits.map((k) => (k.id === kit.id ? { ...k, ...p, updatedAt: new Date().toISOString() } : k)) }));
  };
  const remove = () => {
    if (!kit || !confirm(`Delete the kit "${kit.name || 'Untitled'}" from this browser?`)) return;
    update((s) => ({ ...s, kits: s.kits.filter((k) => k.id !== kit.id) }));
    onSelect(null);
  };

  return (
    <div className="view">
      <div className="view-head">
        <div>
          <p className="eyebrow">New project</p>
          <h1>Project kits</h1>
          <p className="muted small">Write the brief, choose tools and agents, then copy one prompt into Claude Code in an empty folder. It creates CLAUDE.md, BRIEF.md, .mcp.json and the agent files, then stops for your approval.</p>
        </div>
        <button type="button" className="btn primary" onClick={create}>New kit</button>
      </div>

      <div className="split">
        <nav className="side" aria-label="Kits">
          {saved.kits.length === 0 ? <Empty>No kits yet.</Empty> : (
            <ul className="pick">
              {saved.kits.map((k) => (
                <li key={k.id}>
                  <button type="button" aria-pressed={k.id === selected} onClick={() => onSelect(k.id)}>
                    <strong>{k.name || 'Untitled'}</strong>
                    <span className="muted small">{k.toolIds.length} tools · {k.agentIds.length} agents</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </nav>
        <section className="detail">
          {kit ? <KitEditor key={kit.id} kit={kit} agents={agents} patch={patch} remove={remove} /> : <Empty>Choose a kit or start a new one.</Empty>}
        </section>
      </div>
    </div>
  );
}

function KitEditor({ kit, agents, patch, remove }: { kit: Kit; agents: typeof STANDARD_AGENTS; patch: (p: Partial<Kit>) => void; remove: () => void }) {
  const [step, setStep] = useState<'brief' | 'tools' | 'agents' | 'export'>('brief');
  const files = kitFiles(kit, CATALOG, agents);
  const notes = kitNotes(kit, CATALOG);
  const prompt = setupPrompt(kit, files, notes);
  const missing = [!kit.name.trim() && 'a name', !kit.goal.trim() && 'a goal', kit.acceptance.filter((a) => a.trim()).length === 0 && 'acceptance criteria'].filter(Boolean) as string[];
  const toggle = (key: 'toolIds' | 'agentIds', id: string) => patch({ [key]: kit[key].includes(id) ? kit[key].filter((x) => x !== id) : [...kit[key], id] });

  return (
    <div className="editor">
      <div className="tabs" role="tablist">
        {(['brief', 'tools', 'agents', 'export'] as const).map((s, i) => (
          <button key={s} role="tab" type="button" aria-selected={step === s} onClick={() => setStep(s)}>
            {i + 1}. {s === 'brief' ? 'Brief' : s === 'tools' ? `Tools (${kit.toolIds.length})` : s === 'agents' ? `Agents (${kit.agentIds.length})` : 'Export'}
          </button>
        ))}
      </div>

      {step === 'brief' && (
        <>
          <div className="grid2">
            <Text label="Project name" value={kit.name} onChange={(name) => patch({ name })} />
            <Text label="Repository (optional)" placeholder="github.com/you/project" value={kit.repo} onChange={(repo) => patch({ repo })} />
          </div>
          <Text label="Goal" hint="What the project is for, in a few sentences." value={kit.goal} onChange={(goal) => patch({ goal })} multiline />
          <Text label="Stack" placeholder="e.g. Vite + React + TypeScript, deployed on Vercel" value={kit.stack} onChange={(stack) => patch({ stack })} />
          <Text label="First phase" hint="What the first Claude Code session should build once you approve." value={kit.firstPhase} onChange={(firstPhase) => patch({ firstPhase })} multiline />
          <div className="grid2">
            <Lines label="Acceptance criteria" hint="One per line. How you'll know the first phase is done." value={kit.acceptance} onChange={(acceptance) => patch({ acceptance })} rows={4} />
            <Lines label="Rules for Claude" hint="One per line. These go into CLAUDE.md." value={kit.rules} onChange={(rules) => patch({ rules })} rows={4} />
          </div>
          <div className="row">
            <button type="button" className="btn primary" onClick={() => setStep('tools')}>Next: tools</button>
            <button type="button" className="btn danger" onClick={remove}>Delete kit</button>
          </div>
        </>
      )}

      {step === 'tools' && (
        <>
          <p className="muted small">MCP servers go into .mcp.json; everything else is listed in CLAUDE.md with its link.</p>
          {(['mcp-server', 'claude-code', 'claude-api', 'resource'] as const).map((k) => (
            <fieldset key={k} className="field">
              <legend>{KIND_LABEL[k]}</legend>
              <div className="checks wide">
                {CATALOG.filter((t) => t.kind === k).map((t) => (
                  <label key={t.id} title={t.summary}><input type="checkbox" checked={kit.toolIds.includes(t.id)} onChange={() => toggle('toolIds', t.id)} /> {t.name}</label>
                ))}
              </div>
            </fieldset>
          ))}
          <button type="button" className="btn primary" onClick={() => setStep('agents')}>Next: agents</button>
        </>
      )}

      {step === 'agents' && (
        <>
          <p className="muted small">Each chosen agent becomes a file in .claude/agents/. Make your own in Bot farm.</p>
          <div className="checks wide">
            {agents.map((a) => (
              <label key={a.id} title={a.description}><input type="checkbox" checked={kit.agentIds.includes(a.id)} onChange={() => toggle('agentIds', a.id)} /> {a.title || a.id}</label>
            ))}
          </div>
          <button type="button" className="btn primary" onClick={() => setStep('export')}>Next: export</button>
        </>
      )}

      {step === 'export' && (
        <>
          {missing.length > 0 && <p className="notice">Still missing: {missing.join(', ')}. You can export anyway; the files say what is not written.</p>}
          <div className="row">
            <CopyButton text={prompt} label="Copy Claude Code setup prompt" className="btn primary" />
            <button type="button" className="btn" onClick={() => download(`${(kit.name || 'project').replace(/[^\w.-]+/g, '-')}-setup-prompt.md`, prompt, 'text/markdown')}>Download prompt</button>
          </div>
          <p className="muted small">Paste it into Claude Code started in an empty folder. It creates these {files.length} files and stops:</p>
          <ul className="files">
            {files.map((f) => (
              <li key={f.path}>
                <code>{f.path}</code>
                <span className="row">
                  <CopyButton text={f.content} className="btn small" />
                  <button type="button" className="btn small" onClick={() => download(f.path.split('/').pop()!, f.content)}>Download</button>
                </span>
              </li>
            ))}
          </ul>
          {notes.length > 0 && <ul className="problems">{notes.map((n) => <li key={n}>{n}</li>)}</ul>}
          <h3>Prompt preview</h3>
          <pre className="reader">{prompt}</pre>
        </>
      )}
    </div>
  );
}
