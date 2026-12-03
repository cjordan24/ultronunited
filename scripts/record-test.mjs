#!/usr/bin/env node
// Runs one test command and records what actually happened: command, directory, start and end
// time, duration, exit status, and the full output log. Usage:
//   node scripts/record-test.mjs "<label>" [--note "<why this run>"] -- <command> [args...]
// Appends one JSON line to evidence/test-runs.jsonl and writes evidence/logs/<n>-<label>.log.
// A retry of a failed command must carry a --note explaining what changed.
import { spawn } from 'node:child_process';
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const split = args.indexOf('--');
if (split < 1 || split === args.length - 1) {
  console.error('Usage: record-test.mjs "<label>" [--note "<reason>"] -- <command> [args...]');
  process.exit(2);
}
const label = args[0];
const noteAt = args.indexOf('--note');
const note = noteAt > 0 && noteAt < split ? args[noteAt + 1] : null;
const [command, ...commandArgs] = args.slice(split + 1);

const dir = join(process.cwd(), 'evidence');
const ledger = join(dir, 'test-runs.jsonl');
mkdirSync(join(dir, 'logs'), { recursive: true });
const previous = existsSync(ledger) ? readFileSync(ledger, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
const commandLine = [command, ...commandArgs].join(' ');
const earlier = previous.filter((r) => r.command === commandLine);

if (earlier.length && earlier.at(-1).exitStatus !== 0 && !note) {
  console.error(`Refusing to re-run a failing command without a reason. Last attempt was run #${earlier.at(-1).run}.\nAdd --note "<what changed>" before the -- separator.`);
  process.exit(2);
}

const run = previous.length + 1;
const logFile = join('evidence', 'logs', `${String(run).padStart(3, '0')}-${label.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.log`);
const log = createWriteStream(logFile);
const startedAt = new Date();

const child = spawn(command, commandArgs, { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1', CI: '1' } });
for (const stream of [child.stdout, child.stderr]) {
  stream.on('data', (chunk) => {
    process.stdout.write(chunk);
    log.write(chunk);
  });
}
child.on('error', (err) => {
  log.write(`\n[record-test] could not start: ${err.message}\n`);
});
child.on('close', (code, signal) => {
  const finishedAt = new Date();
  const exitStatus = code ?? (signal ? `signal:${signal}` : 'not-started');
  log.end();
  appendFileSync(ledger, JSON.stringify({
    run, label, command: commandLine, cwd: process.cwd(),
    startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(),
    durationMs: finishedAt - startedAt, exitStatus, log: logFile,
    previousAttempts: earlier.map((r) => r.run), note,
  }) + '\n');
  console.log(`\n[record-test] run #${run} "${label}" exit=${exitStatus} ${finishedAt - startedAt}ms -> ${logFile}`);
  process.exit(typeof exitStatus === 'number' ? exitStatus : 1);
});
