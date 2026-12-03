// One-off validation of real model analysis: one Haiku 5.5 call, then one Sonnet 5.5 call, through
// the same server code and spending cap the app uses. Everything else is throwaway: a temporary
// database and a temporary sample repository. Nothing is retried.
//
//   npx tsx scripts/real-analysis-check.ts --confirm-spend
//
// Needs ANTHROPIC_API_KEY in the environment. The key is read by the Anthropic SDK only; this
// script never prints it or writes it anywhere. Results go to evidence/real-model-analysis.json.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.ts';

const CAP_USD = 1; // the app's default cap, applied to each call separately
const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'] as const;
const PROMPT = 'Add a CSV export button to the reports page in src/reports.tsx. It should call `buildReport` for the data.\nDo not change the PDF export. Run the tests afterwards.';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'evidence', 'real-model-analysis.json');

if (!process.env.ANTHROPIC_API_KEY) {
  console.error('ANTHROPIC_API_KEY is not set in this shell. Nothing was sent.');
  process.exit(2);
}
if (!process.argv.includes('--confirm-spend')) {
  console.error(`This makes two paid API calls (${MODELS.join(', then ')}), each capped at $${CAP_USD.toFixed(2)}; the expected total is a few cents.\nRe-run with --confirm-spend to proceed. Nothing was sent.`);
  process.exit(2);
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'mc-real-')));
const repo = join(tmp, 'sample-repo');
mkdirSync(join(repo, 'src'), { recursive: true });
writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { test: 'vitest run' }, devDependencies: { vitest: '1' } }));
writeFileSync(join(repo, 'src', 'reports.tsx'), 'export function buildReport() { return []; }\n');
execFileSync('git', ['init', '-q', '-b', 'main', repo]);
execFileSync('git', ['-C', repo, 'add', '.']);
execFileSync('git', ['-C', repo, '-c', 'user.name=check', '-c', 'user.email=check@example.invalid', 'commit', '-q', '-m', 'init']);

const app = createApp({ dbFile: join(tmp, 'data', 'mc.db') });
await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
async function api(method: string, path: string, body?: unknown): Promise<{ status: number; json: any }> {
  const res = await fetch(base + path, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, json: await res.json().catch(() => null) };
}

const runs: unknown[] = [];
try {
  await api('PATCH', '/api/settings', { capUsd: CAP_USD });
  const project = (await api('POST', '/api/projects', { name: 'Sample', path: repo })).json;
  for (const model of MODELS) {
    // A fresh assignment per model, so each call sees the same input.
    const a = (await api('POST', '/api/assignments', { projectId: project.id, title: `Real analysis check (${model})`, originalPrompt: PROMPT })).json;
    const estimate = (await api('GET', `/api/assignments/${a.id}/analysis-estimate`)).json.find((e: any) => e.model === model);
    const startedAt = new Date();
    const res = await api('POST', `/api/assignments/${a.id}/analyse`, { mode: 'llm', model });
    const analysis = res.json?.analysis ?? null;
    const sections = res.json?.assignment?.structure.sections ?? {};
    runs.push({
      requestedModel: model,
      httpStatus: res.status,
      status: analysis?.status ?? 'not-recorded',
      error: analysis?.error ?? res.json?.error ?? null,
      modelReportedByApi: analysis?.model ?? null,
      usageReportedByApi: analysis?.usage ?? null,
      computedCostUsd: analysis?.costUsd ?? null,
      estimateShownBeforeSending: estimate ? { inputTokens: estimate.inputTokensEstimate, lowUsd: estimate.lowUsd, highUsd: estimate.highUsd } : null,
      capUsd: CAP_USD,
      durationMs: Date.now() - startedAt.getTime(),
      startedAt: startedAt.toISOString(),
      recommendationsAdded: analysis?.added ?? 0,
      itemsPerSection: Object.fromEntries(Object.entries(sections).map(([k, v]) => [k, (v as unknown[]).length])),
      everyItemTaggedMissionControl: Object.values(sections).flat().every((i: any) => i.source === 'mission-control'),
      suggestions: res.json?.assignment?.structure.suggestions.length ?? 0,
    });
    console.log(`${model}: ${analysis?.status ?? `HTTP ${res.status}`}${analysis?.costUsd != null ? `, $${analysis.costUsd.toFixed(4)}` : ''}${analysis?.error ? `, ${analysis.error}` : ''}`);
  }
} finally {
  await new Promise((r) => app.server.close(r));
  app.db.close();
  rmSync(tmp, { recursive: true, force: true });
}

const total = (runs as any[]).reduce((sum, r) => sum + (r.computedCostUsd ?? 0), 0);
writeFileSync(OUT, JSON.stringify({
  note: 'Real model analysis through the app\'s own server code, against a throwaway database and sample repository. Usage figures are what the API reported; cost is usage multiplied by the list prices in shared/schemas.ts. Each call was made once and not retried. The sample prompt is fixed in scripts/real-analysis-check.ts.',
  ranAt: new Date().toISOString(), node: process.version, platform: `${process.platform} ${process.arch}`,
  runs, totalComputedCostUsd: total,
}, null, 2) + '\n');
console.log(`Total computed cost: $${total.toFixed(4)}. Results written to evidence/real-model-analysis.json`);
