import { useState, type FormEvent } from 'react';
import { RESOURCE_PROFILE_DEFS } from '../../shared/features.ts';
import { ENFORCED_RULES, POLICY_CATEGORIES, type Policy, type Project } from '../../shared/schemas.ts';
import { api, get } from '../api.ts';
import { Empty, ErrorNote, Field, ModuleHeader, useData } from '../ui.tsx';

export function Policies() {
  const { data: projects } = useData(() => get<Project[]>('/projects'));
  const [scope, setScope] = useState<string>('global'); // 'global' or a project id
  const projectId = scope === 'global' ? null : scope;
  const { data: rules, error, reload } = useData(() => get<Policy[]>(`/policies${projectId ? `?projectId=${projectId}` : ''}`), [projectId]);
  const [formError, setFormError] = useState<string | null>(null);

  async function add(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    try {
      await api('POST', '/policies', { projectId, title: form.get('title'), rule: form.get('rule'), category: form.get('category') });
      formEl.reset();
      setFormError(null);
      reload();
    } catch (err) {
      setFormError((err as Error).message);
    }
  }

  return (
    <>
      <ModuleHeader module="policies" />
      <div className="notice">
        Rules are stored and exported with every assignment. The rules that can be checked mechanically are enforced by hooks in a project where a mission's enforcement is installed; the rest are instructions the session is given.
      </div>
      <Field label="Showing rules for">
        <select value={scope} onChange={(e) => setScope(e.target.value)}>
          <option value="global">Global: Standing Project Constitution</option>
          {projects?.map((p) => <option key={p.id} value={p.id}>Project: {p.name}</option>)}
        </select>
      </Field>
      <ErrorNote error={error} />

      <section className="panel">
        <h2>{projectId ? 'Project-specific rules' : 'Standing Project Constitution'}</h2>
        {rules?.length === 0 && <Empty title="No project rules yet">Rules added here apply to this project in addition to the global constitution.</Empty>}
        {POLICY_CATEGORIES.filter((c) => rules?.some((r) => r.category === c)).map((category) => (
          <div key={category} role="group" aria-label={`${category} rules`}>
            <h3>{category} · {rules!.filter((r) => r.category === category).length}</h3>
            {rules!.filter((r) => r.category === category).map((r) => <Rule key={r.id + r.updatedAt} rule={r} onChange={reload} />)}
          </div>
        ))}
      </section>

      {projectId && (
        <form className="panel" onSubmit={add}>
          <h2>Add a project rule</h2>
          <Field label="Title"><input type="text" name="title" required maxLength={160} /></Field>
          <Field label="Rule" hint="One concise sentence. It is loaded into every assignment for this project."><input type="text" name="rule" required maxLength={600} /></Field>
          <Field label="Category">
            <select name="category">{POLICY_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          <ErrorNote error={formError} />
          <button className="btn primary" type="submit">Add rule</button>
        </form>
      )}

      <section className="panel">
        <div className="row"><h2 className="grow">Resource profiles</h2><span className="badge planned">Advisory · retry limit enforced where installed</span></div>
        <p className="muted">Starting defaults chosen per assignment. Advisory, with one exception: the retry limit is enforced by hooks in a project where a mission's enforcement is installed. In a session Mission Control launches, the agent limit is also enforced: a session that starts more different subagents is stopped. The testing and model lines remain advice; the model is the one you pick at launch.</p>
        <div className="scroll-x">
          <table>
            <thead><tr><th>Profile</th><th>Agents</th><th>Retries</th><th>Testing</th><th>Models</th></tr></thead>
            <tbody>
              {RESOURCE_PROFILE_DEFS.map((p) => (
                <tr key={p.key}><td><strong>{p.label}</strong></td><td>up to {p.maxAgents}</td><td>{p.retryLimit}</td><td>{p.testing}</td><td>{p.models}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}

function Rule({ rule, onChange }: { rule: Policy; onChange: () => void }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(rule);
  const [error, setError] = useState<string | null>(null);
  const patch = (body: Partial<Policy>) => api('PATCH', `/policies/${rule.id}`, body).then(() => { setEditing(false); onChange(); }, (e: Error) => setError(e.message));

  return (
    <div className={`rule ${rule.enabled ? '' : 'off'}`}>
      <div className="rule-head">
        <span className="badge planned">{rule.category}</span>
        {ENFORCED_RULES[rule.id] && <span className="badge ok" title={ENFORCED_RULES[rule.id]}>Enforced by hooks where installed</span>}
        <span className="rule-text"><strong>{rule.title}.</strong> {rule.rule}</span>
        <label className="row"><input type="checkbox" checked={rule.enabled} onChange={(e) => patch({ enabled: e.target.checked })} aria-label={`Enable rule: ${rule.title}`} /> Enabled</label>
        <button className="btn small" onClick={() => setEditing((v) => !v)} aria-expanded={editing}>{editing ? 'Close' : 'Edit'}</button>
      </div>
      {editing && (
        <div style={{ marginTop: '0.7rem' }}>
          <Field label="Title"><input type="text" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} /></Field>
          <Field label="Rule" hint="Concise and always loaded."><textarea rows={2} value={draft.rule} onChange={(e) => setDraft({ ...draft, rule: e.target.value })} /></Field>
          <Field label="Detailed guidance" hint="Kept separately and retrieved only when the rule is relevant."><textarea rows={3} value={draft.detail} onChange={(e) => setDraft({ ...draft, detail: e.target.value })} /></Field>
          <ErrorNote error={error} />
          <div className="row">
            <button className="btn primary" onClick={() => patch({ title: draft.title, rule: draft.rule, detail: draft.detail })}>Save rule</button>
            {!rule.builtin && <button className="btn danger" onClick={() => api('DELETE', `/policies/${rule.id}`).then(onChange, (e: Error) => setError(e.message))}>Delete rule</button>}
          </div>
        </div>
      )}
    </div>
  );
}
