// Checks that every source link in src/catalog.ts still answers (HTTP 2xx after redirects).
// Run with `npm run check-links`; the weekly GitHub Action runs it too. Exits 1 if any link fails.
import { readFile } from 'node:fs/promises';

const source = await readFile(new URL('../src/catalog.ts', import.meta.url), 'utf8');
const prefixes = {
  CC: 'https://code.claude.com/docs/en/',
  API: 'https://platform.claude.com/docs/en/',
};
const urls = new Set();
// Source links only. An MCP server endpoint (`type: 'http', url: ...`) needs credentials, so it isn't checked.
for (const m of source.matchAll(/(?<!type: 'http', )url: '(https:\/\/[^']+)'/g)) urls.add(m[1]);
for (const m of source.matchAll(/\b(CC|API)\('([^']+)'\)/g)) urls.add(prefixes[m[1]] + m[2]);
for (const m of source.matchAll(/refServer\('([^']+)'\)/g)) urls.add(`https://github.com/modelcontextprotocol/servers/tree/main/src/${m[1]}`);

let failed = 0;
for (const url of [...urls].sort()) {
  let status = 0;
  try {
    const res = await fetch(url, { redirect: 'follow', headers: { 'user-agent': 'mission-control-cloud link check' }, signal: AbortSignal.timeout(20000) });
    status = res.status;
  } catch {
    status = 0;
  }
  const ok = status >= 200 && status < 300;
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${status || 'error'} ${url}`);
}
console.log(`${urls.size} links, ${failed} failed`);
process.exit(failed ? 1 : 0);
