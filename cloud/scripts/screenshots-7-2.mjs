// Phase 7.2 screenshots: the Bot Farm, an agent inspector and the project kit Agents step, on desktop
// and phone. Run from the repository root after `npm --prefix cloud run build`:
//   node cloud/scripts/screenshots-7-2.mjs before|after
// Uses the local Vercel stand-in with fixed GitHub data and one custom agent plus one kit seeded into
// localStorage, so both runs show the same data. Writes evidence/screenshots/phase7_2/<label>-*.png.
import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { chromium } from '@playwright/test';

const label = process.argv[2] ?? 'after';
const cloud = resolve('cloud');
const out = resolve('evidence/screenshots/phase7_2');
mkdirSync(out, { recursive: true });
const PORT = 4413;
const server = spawn('npx', ['tsx', join(cloud, 'scripts/local-vercel.ts'), cloud, String(PORT), '--fixture'], { stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise((ok) => server.stdout.on('data', (d) => String(d).includes('listening') && ok(null)));

const now = new Date().toISOString();
const seed = {
  agents: [{
    id: 'api-tester', title: 'API Tester', description: 'Checks the API against its tests and records failures.', purpose: 'Run the API tests and report what failed.',
    tools: ['Read', 'Grep', 'Bash'], readOnly: true, model: 'haiku', activation: ['When an API route changes'], responsibilities: ['Run the tests', 'Record failing tests and evidence'],
    exclusions: [], reportFormat: ['Pass or fail per route'], completionCriteria: ['Every route has a result'], deterministicFirst: null,
  }],
  kits: [{
    id: 'kit-shots', name: 'Screenshot project', goal: 'Show the kit.', stack: '', repo: '', firstPhase: '', rules: [], acceptance: ['It exports'],
    toolIds: [], agentIds: ['project-manager', 'regression-controller', 'scope-controller'], createdAt: now, updatedAt: now,
  }],
  savedTools: [],
};

const b = await chromium.launch();
const failures = [];
for (const [name, w, h] of [['desktop', 1440, 900], ['mobile', 390, 844]]) {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => failures.push(`${name}: ${e.message}`));
  p.on('console', (m) => m.type() === 'error' && failures.push(`${name}: ${m.text()}`));
  await p.addInitScript((s) => localStorage.setItem('mc-cloud/v1', JSON.stringify(s)), seed);
  const shot = async (view, hash) => {
    await p.goto(`http://127.0.0.1:${PORT}/${hash}`);
    await p.waitForSelector('.inspector h1');
    await p.waitForTimeout(900);
    await p.screenshot({ path: join(out, `${label}-${name}-${view}.png`) });
  };
  await shot('bot-farm', '#/agents');
  await shot('agent-inspector', '#/agent/regression-controller');
  await shot('kit-agents', '#/kit/kit-shots/agents');
  await p.close();
}
await b.close();
server.kill();
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log(`screenshots written to evidence/screenshots/phase7_2 (${label})`);
