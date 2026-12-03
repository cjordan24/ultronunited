// The local HTTP API. Plain node:http with a small route table: no framework is needed for ~25 routes.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';
import { ZodError } from 'zod';
import { CURRENT_PHASE, EXECUTION_STATES, FEATURES, MODULES, RESOURCE_PROFILE_DEFS, ROADMAP } from '../shared/features.ts';
import { AssignmentInput, AssignmentPatch, HandoffInput, HandoffPatch, PolicyInput, PolicyPatch, ProjectInput, ProjectPatch } from '../shared/schemas.ts';
import { agentManifest, agentMarkdown, PERMANENT_AGENTS } from './agents.ts';
import { openDb, type DB } from './db.ts';
import { HttpError } from './http.ts';
import { assignmentMarkdown, handoffMarkdown } from './render.ts';
import * as store from './store.ts';

interface Ctx {
  db: DB;
  params: string[];
  query: URLSearchParams;
  body: unknown;
}
// A handler returns JSON-serialisable data, or a file to send as text.
type Result = unknown | { file: string; type: string; content: string };
type Route = [method: string, pattern: RegExp, handler: (c: Ctx) => Result];

const file = (name: string, type: string, content: string) => ({ file: name, type, content });
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'export';
const ID = '([0-9a-f-]{36})';

const routes: Route[] = [
  ['GET', /^\/api\/meta$/, () => ({
    version: '0.1.0', currentPhase: CURRENT_PHASE, modules: MODULES, features: FEATURES, roadmap: ROADMAP,
    executionStates: EXECUTION_STATES, resourceProfiles: RESOURCE_PROFILE_DEFS,
  })],

  ['GET', /^\/api\/projects$/, ({ db }) => store.listProjects(db)],
  ['POST', /^\/api\/projects$/, ({ db, body }) => store.createProject(db, ProjectInput.parse(body))],
  ['GET', new RegExp(`^/api/projects/${ID}$`), ({ db, params }) => store.getProject(db, params[0])],
  ['PATCH', new RegExp(`^/api/projects/${ID}$`), ({ db, params, body }) => store.updateProject(db, params[0], ProjectPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/projects/${ID}$`), ({ db, params }) => store.deleteProject(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/open$`), ({ db, params }) => store.openProject(db, params[0])],
  ['POST', new RegExp(`^/api/projects/${ID}/rescan$`), ({ db, params }) => store.rescanProject(db, params[0])],

  ['GET', /^\/api\/policies$/, ({ db, query }) => store.listPolicies(db, query.get('projectId'))],
  ['POST', /^\/api\/policies$/, ({ db, body }) => store.createPolicy(db, PolicyInput.parse(body))],
  ['PATCH', /^\/api\/policies\/([\w-]{1,64})$/, ({ db, params, body }) => store.updatePolicy(db, params[0], PolicyPatch.parse(body))],
  ['DELETE', /^\/api\/policies\/([\w-]{1,64})$/, ({ db, params }) => store.deletePolicy(db, params[0])],

  ['GET', /^\/api\/agents$/, () => PERMANENT_AGENTS],
  ['GET', /^\/api\/agents\/manifest\.json$/, () =>
    file('codestar-agents.manifest.json', 'application/json', JSON.stringify(agentManifest(PERMANENT_AGENTS), null, 2) + '\n')],
  ['GET', /^\/api\/agents\/([a-z-]{1,64})\.md$/, ({ params }) => {
    const agent = PERMANENT_AGENTS.find((a) => a.id === params[0]);
    if (!agent) throw new HttpError(404, 'Agent not found.');
    return file(`${agent.id}.md`, 'text/markdown', agentMarkdown(agent));
  }],

  ['GET', /^\/api\/assignments$/, ({ db }) => store.listAssignments(db)],
  ['POST', /^\/api\/assignments$/, ({ db, body }) => store.createAssignment(db, AssignmentInput.parse(body))],
  ['GET', new RegExp(`^/api/assignments/${ID}$`), ({ db, params }) => store.getAssignment(db, params[0])],
  ['PATCH', new RegExp(`^/api/assignments/${ID}$`), ({ db, params, body }) => store.updateAssignment(db, params[0], AssignmentPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/assignments/${ID}$`), ({ db, params }) => store.deleteAssignment(db, params[0])],
  ['GET', new RegExp(`^/api/assignments/${ID}/export\\.(md|json)$`), ({ db, params }) => {
    const a = store.getAssignment(db, params[0]);
    const project = a.projectId ? store.getProject(db, a.projectId) : null;
    const policies = store.activePolicies(db, a.projectId);
    const name = `assignment-${slug(a.title)}`;
    if (params[1] === 'md') return file(`${name}.md`, 'text/markdown', assignmentMarkdown(a, project, policies));
    const payload = {
      generator: 'CodeStar Mission Control', format: 'codestar-assignment/1',
      note: 'Defines work only. Nothing in this file shows that work, agents, or tests have been run.',
      assignment: a,
      project: project && { id: project.id, name: project.name, path: project.path },
      standingRules: policies.map((p) => ({ id: p.id, scope: p.scope, rule: p.rule })),
    };
    return file(`${name}.json`, 'application/json', JSON.stringify(payload, null, 2) + '\n');
  }],

  ['GET', /^\/api\/handoffs$/, ({ db }) => store.listHandoffs(db)],
  ['POST', /^\/api\/handoffs$/, ({ db, body }) => store.createHandoff(db, HandoffInput.parse(body))],
  ['PATCH', new RegExp(`^/api/handoffs/${ID}$`), ({ db, params, body }) => store.updateHandoff(db, params[0], HandoffPatch.parse(body))],
  ['DELETE', new RegExp(`^/api/handoffs/${ID}$`), ({ db, params }) => store.deleteHandoff(db, params[0])],
  ['GET', new RegExp(`^/api/handoffs/${ID}/export\\.md$`), ({ db, params }) => {
    const h = store.getHandoff(db, params[0]);
    const assignment = h.assignmentId ? store.getAssignment(db, h.assignmentId) : null;
    return file(`handoff-${h.kind}-${slug(h.title)}.md`, 'text/markdown', handoffMarkdown(h, store.getProject(db, h.projectId), assignment));
  }],
];

const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const isLocal = (hostHeader: string | undefined) => {
  try {
    return !!hostHeader && LOCAL_HOSTS.has(new URL(`http://${hostHeader}`).hostname);
  } catch {
    return false;
  }
};

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new HttpError(413, 'Request body too large.');
    chunks.push(chunk);
  }
  if (size === 0) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'Request body is not valid JSON.');
  }
}

function send(res: ServerResponse, status: number, type: string, body: string, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
  res.end(body);
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json',
};

function serveStatic(staticDir: string, pathname: string, res: ServerResponse) {
  const root = resolve(staticDir);
  let target = resolve(join(root, normalize(decodeURIComponent(pathname))));
  if (!target.startsWith(root)) target = root;
  if (!existsSync(target) || statSync(target).isDirectory()) target = join(root, 'index.html'); // single-page app fallback
  if (!existsSync(target)) return send(res, 503, 'text/plain', 'The UI has not been built. Run `npm start`, or `npm run dev` for development.');
  res.writeHead(200, { 'Content-Type': MIME[extname(target)] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' });
  createReadStream(target).pipe(res);
}

export function createApp(options: { dbFile: string; staticDir?: string }): { server: Server; db: DB } {
  const db = openDb(options.dbFile);

  const server = createServer(async (req, res) => {
    try {
      // The server only listens on loopback, but a hostile web page can still aim a browser at it.
      // Refusing foreign Host and Origin headers blocks DNS-rebinding and cross-site requests.
      if (!isLocal(req.headers.host)) throw new HttpError(403, 'Mission Control only accepts local requests.');
      const origin = req.headers.origin;
      if (origin && !isLocal(new URL(origin).host)) throw new HttpError(403, 'Cross-origin requests are not allowed.');

      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';

      if (!url.pathname.startsWith('/api/')) {
        if (method !== 'GET' && method !== 'HEAD') throw new HttpError(405, 'Method not allowed.');
        if (!options.staticDir) throw new HttpError(404, 'Not found.');
        return serveStatic(options.staticDir, url.pathname, res);
      }

      for (const [routeMethod, pattern, handler] of routes) {
        const match = method === routeMethod && pattern.exec(url.pathname);
        if (!match) continue;
        const body = method === 'POST' || method === 'PATCH' ? await readJson(req) : undefined;
        const result = handler({ db, params: match.slice(1), query: url.searchParams, body }) as any;
        if (result && typeof result.file === 'string' && typeof result.content === 'string') {
          const disposition = url.searchParams.has('download') ? { 'Content-Disposition': `attachment; filename="${result.file}"` } : undefined;
          return send(res, 200, result.type, result.content, disposition);
        }
        return send(res, 200, 'application/json', JSON.stringify(result ?? { ok: true }));
      }
      throw new HttpError(404, 'Not found.');
    } catch (err) {
      if (err instanceof ZodError) {
        const message = err.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ');
        return send(res, 400, 'application/json', JSON.stringify({ error: message }));
      }
      if (err instanceof HttpError) return send(res, err.status, 'application/json', JSON.stringify({ error: err.message }));
      console.error(err);
      return send(res, 500, 'application/json', JSON.stringify({ error: 'Internal error. See the server log.' }));
    }
  });

  return { server, db };
}
