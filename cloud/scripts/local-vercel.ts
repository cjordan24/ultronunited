// Local stand-in for Vercel, for checks only: serves cloud/dist and routes /api/<name> to the
// function in cloud/api/<name>.ts. Usage: tsx cloud/scripts/local-vercel.ts <cloud dir> <port> [--fixture]
// --fixture answers GitHub requests with fixed data (below), so browser checks are repeatable and
// don't spend GitHub's rate limit. The production code is not changed by it.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, extname } from 'node:path';

const root = process.argv[2];
const port = Number(process.argv[3] ?? 4399);

if (process.argv.includes('--fixture')) {
  const R = (name: string) => ({ private: name === 'codestar', description: null, default_branch: 'main', pushed_at: '2026-12-03T20:00:00Z' });
  const commits = (n: string) => Array.from({ length: 6 }, (_, i) => ({ sha: `${n}${i}abcdef12345`, html_url: `https://github.com/x/${n}/commit/${i}`, commit: { message: `${n} commit ${i}: a change with a reasonably long first line to wrap`, author: { name: 'Me', date: `2026-12-0${3 - (i % 3)}T10:00:00Z` } } }));
  const routes: Record<string, unknown> = {};
  for (const n of ['ultronunited', 'Cosmatomic', 'codestar']) {
    const base = `/repos/cjordan24/${n}`;
    routes[base] = R(n);
    routes[`${base}/commits?per_page=6`] = commits(n);
    routes[`${base}/pulls?state=open&per_page=10`] = n === 'Cosmatomic' ? [{ number: 7, title: 'Add the encyclopedia index', user: { login: 'me' }, updated_at: '2026-12-02T00:00:00Z', draft: false, html_url: 'https://github.com/x/pr/7' }] : [];
    routes[`${base}/actions/runs?per_page=5`] = { workflow_runs: n === 'codestar' ? [{ name: 'CI', status: 'completed', conclusion: 'failure', head_branch: 'main', created_at: '2026-12-03T09:00:00Z', html_url: 'https://github.com/x/run/1' }] : [] };
    routes[`${base}/deployments?per_page=1`] = n === 'ultronunited' ? [{ id: 1, environment: 'Production', created_at: '2026-12-03T09:00:00Z' }] : [];
    routes[`${base}/deployments/1/statuses?per_page=1`] = [{ state: 'success', created_at: '2026-12-03T09:01:00Z', environment_url: 'https://lodestar-general.vercel.app' }];
    routes[`${base}/contents/`] = [{ type: 'file', name: 'HANDOFF_PHASE7.md' }, { type: 'file', name: 'HANDOFF_PHASE6_1.md' }, { type: 'file', name: 'README.md' }];
    routes[`${base}/contents/HANDOFF_PHASE7.md`] = `# Handoff: ${n}\n\n` + 'A line of handoff text.\n'.repeat(200);
    routes[`${base}/contents/HANDOFF_PHASE6_1.md`] = `# Older handoff: ${n}\n`;
  }
  const real = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.startsWith('https://api.github.com')) return real(input, init);
    const body = routes[url.slice('https://api.github.com'.length)];
    if (body === undefined) return new Response('{}', { status: 404 });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
}

const types: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
  try {
    if (url.pathname.startsWith('/api/')) {
      const name = url.pathname.slice(5);
      if (!/^[a-z]+$/.test(name)) { res.writeHead(404).end(); return; }
      const mod = await import(join(root, 'api', `${name}.ts`));
      const fn = mod[req.method ?? 'GET'];
      if (!fn) { res.writeHead(405).end(); return; }
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const r: Response = await fn(new Request(url, { method: req.method, headers, body: chunks.length ? Buffer.concat(chunks) : undefined }));
      const h: Record<string, string> = {};
      r.headers.forEach((v, k) => { h[k] = k === 'set-cookie' ? v.replace('; Secure', '') : v; }); // plain http locally
      res.writeHead(r.status, h).end(Buffer.from(await r.arrayBuffer()));
      return;
    }
    const p = url.pathname === '/' ? '/index.html' : url.pathname;
    if (p.includes('..')) { res.writeHead(404).end(); return; }
    const body = await readFile(join(root, 'dist', p));
    res.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }).end(body);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, '127.0.0.1', () => console.log('listening', port));
