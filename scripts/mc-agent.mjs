#!/usr/bin/env node
// The agent command (M2). What a Claude Code session, managed or started by hand, uses to read its tasks
// and the shared log of its workflow, post notes, claim or update its own tasks and report on its stage.
//
// It acts as the owner named by the credential in MC_AGENT_TOKEN, which the Director issued; the server
// decides who is calling, never this program. The token is read from the environment and never printed.
// MC_URL is where Mission Control listens (the installed wrapper sets it). Plain Node, no dependencies.
//
//   mc-agent whoami | tasks
//   mc-agent notes [--mentions] [--unread] [--open] [--stage A1] [--kind blocker] [--limit 50]
//   mc-agent post --stage A1 --kind update --message "..." [--to C] [--task A1.07] [--evidence A1-DESIGN.md] [--ref <entry id>]
//   mc-agent status --task A1.03 --status ready_for_verification --evidence "A1-DESIGN.md#sources" [--reason "..."]
//   mc-agent report --stage A1 --status complete --report A1-DESIGN.md --reset-safe yes --summary "..." [--reason "..."]
//   mc-agent resolve --note <entry id> --state resolved --reason "..."
//   mc-agent read --upto <seq>
// Every write sends an idempotency key made from the command and its arguments, so running the same
// command again is answered as a duplicate instead of being recorded twice. Give --key to choose one.
import { createHash } from 'node:crypto';

const VALUED = new Set(['stage', 'kind', 'message', 'to', 'task', 'evidence', 'ref', 'status', 'reason', 'report', 'reset-safe', 'summary', 'note', 'state', 'upto', 'limit', 'key']);
const FLAGS = new Set(['mentions', 'unread', 'open']);

function parse(argv) {
  const [command, ...rest] = argv;
  const opts = {};
  for (let i = 0; i < rest.length; i++) {
    const name = rest[i].startsWith('--') ? rest[i].slice(2) : null;
    if (name && FLAGS.has(name)) { opts[name] = true; continue; }
    if (!name || !VALUED.has(name) || i + 1 >= rest.length || name in opts) throw new Error(`Unknown, repeated or incomplete option: ${rest[i]}`);
    opts[name] = rest[++i];
  }
  return { command, opts };
}

const need = (opts, ...names) => { for (const n of names) if (opts[n] === undefined) throw new Error(`--${n} is required.`); };
const keyFor = (command, opts) => opts.key ?? `cli-${createHash('sha256').update(JSON.stringify([command, opts])).digest('hex').slice(0, 40)}`;

async function call(method, path, body) {
  const token = process.env.MC_AGENT_TOKEN;
  if (!token) throw new Error('MC_AGENT_TOKEN is not set. The Director issues an agent credential for this session.');
  const base = (process.env.MC_URL || 'http://127.0.0.1:4327').replace(/\/+$/, '');
  if (!/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(base)) throw new Error('MC_URL must be Mission Control on this machine (http://127.0.0.1:<port>).');
  let res;
  try {
    res = await fetch(base + path, { method, headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(`Mission Control did not answer at ${base}.`);
  }
  const text = await res.text();
  let json;
  try { json = JSON.parse(text); } catch { json = { error: text.slice(0, 500) }; }
  if (!res.ok) throw new Error(`${res.status}: ${json.error ?? 'request refused'}`);
  return json;
}

async function main() {
  const { command, opts } = parse(process.argv.slice(2));
  const q = (o) => { const p = new URLSearchParams(); for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== false) p.set(k, v === true ? '1' : v); const s = p.toString(); return s ? `?${s}` : ''; };
  switch (command) {
    case 'whoami': return call('GET', '/api/agent/whoami');
    case 'tasks': return call('GET', '/api/agent/tasks');
    case 'notes': return call('GET', `/api/agent/notes${q({ mentions: opts.mentions, unread: opts.unread, open: opts.open, stage: opts.stage, kind: opts.kind, limit: opts.limit })}`);
    case 'post':
      need(opts, 'stage', 'kind', 'message');
      return call('POST', '/api/agent/notes', { stage: opts.stage, kind: opts.kind, message: opts.message, to: opts.to, task: opts.task, evidence: opts.evidence, ref: opts.ref, idempotencyKey: keyFor(command, opts) });
    case 'status':
      need(opts, 'task', 'status');
      return call('POST', `/api/agent/tasks/${encodeURIComponent(opts.task)}/status`, { status: opts.status, evidence: opts.evidence, reason: opts.reason, idempotencyKey: keyFor(command, opts) });
    case 'report':
      need(opts, 'stage', 'status', 'report', 'reset-safe', 'summary');
      if (!['yes', 'no'].includes(opts['reset-safe'])) throw new Error('--reset-safe is yes or no.');
      return call('POST', `/api/agent/stages/${encodeURIComponent(opts.stage)}/report`, { status: opts.status, reportPath: opts.report, summary: opts.summary, resetSafe: opts['reset-safe'] === 'yes', reason: opts.reason, idempotencyKey: keyFor(command, opts) });
    case 'resolve':
      need(opts, 'note', 'state', 'reason');
      return call('POST', `/api/agent/notes/${encodeURIComponent(opts.note)}/resolve`, { state: opts.state, reason: opts.reason, idempotencyKey: keyFor(command, opts) });
    case 'read':
      need(opts, 'upto');
      return call('POST', '/api/agent/notes/read', { upTo: Number(opts.upto) });
    default:
      throw new Error('Commands: whoami, tasks, notes, post, status, report, resolve, read. See the top of scripts/mc-agent.mjs.');
  }
}

main().then((out) => { console.log(JSON.stringify(out, null, 2)); }, (err) => { console.error(`mc-agent: ${err.message}`); process.exitCode = 1; });
