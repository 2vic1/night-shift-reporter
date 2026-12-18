// Pull-the-plug test: start a real cycle, kill the process in the middle of the fix draft,
// start it again, and prove the shift carries on from its checkpoint without repeating work.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const AGENT = join(ROOT, 'agent.mjs');

function readLines(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
}

function runAgent(dir, extraEnv = {}) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [AGENT, '--once'], {
      cwd: dir,
      env: { ...process.env, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk; });
    child.stderr.on('data', (chunk) => { stderr += chunk; });
    child.on('close', (code, signal) => resolve({ code, signal, stdout, stderr, child }));
    return child;
  });
}

async function waitForEffect(file, predicate, timeoutMs = 30_000) {
  const started = Date.now();
  for (;;) {
    if (readLines(file).some(predicate)) return;
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for effect');
    await new Promise((done) => setTimeout(done, 25));
  }
}

test('pull the plug mid-draft: resume carries on from the checkpoint and does not repeat work', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'night-shift-plug-'));
  const effects = join(dir, 'runs', 'effects.jsonl');

  // 1. Start the shift; it hangs inside draft_fix, after the triage checkpoint was saved.
  const child = spawn(process.execPath, [AGENT, '--once'], {
    cwd: dir,
    env: { ...process.env, NIGHT_SHIFT_HANG_AT: 'draft_fix' },
    stdio: 'ignore',
  });
  const exited = new Promise((resolve) => child.once('close', (code, signal) => resolve({ code, signal })));
  await waitForEffect(effects, (e) => e.step === 'draft_fix_started');
  child.kill();
  await exited;

  const checkpoint = JSON.parse(readFileSync(join(dir, 'runs', 'checkpoint.json'), 'utf8'));
  assert.equal(checkpoint.checkpoint.phase, 'after_superstep');
  assert.deepEqual(checkpoint.checkpoint.completedNodeIds, ['input', 'fetch_issues', 'triage']);
  assert.deepEqual(checkpoint.checkpoint.nextNodeIds, ['draft_fix']);

  // 2. Start it again with no special flags: it must resume, not restart.
  const resumed = await runAgent(dir);
  assert.equal(resumed.code, 0, resumed.stderr);

  const steps = readLines(effects).map((e) => (e.issue ? `${e.step}:${e.issue}` : e.step));
  assert.deepEqual(steps, [
    'fetch_issues',
    'draft_fix_started:12',
    'draft_fix_started:12', // the in-flight tool step is the only one that runs again
    'draft_fix_done:12',
    'sonar_gate',
  ]);
  assert.equal(readLines(effects).at(-1).status !== undefined, true);
  assert.ok(readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8').includes('resuming from checkpoint'));
  const reports = readdirSync(join(dir, 'reports'));
  assert.deepEqual(reports, ['report-cycle-1.md']);
  const report = readFileSync(join(dir, 'reports', 'report-cycle-1.md'), 'utf8');
  assert.match(report, /Drafted a fix for \*\*#12/);

  // 3. A second cycle starts cleanly and picks the next issue, never #12 again.
  const second = await runAgent(dir);
  assert.equal(second.code, 0, second.stderr);
  const ledger = JSON.parse(readFileSync(join(dir, 'runs', 'ledger.json'), 'utf8'));
  assert.deepEqual(Object.keys(ledger).sort(), ['issue-12', 'issue-15']);
  const secondReport = readFileSync(join(dir, 'reports', 'report-cycle-2.md'), 'utf8');
  assert.match(secondReport, /Drafted a fix for \*\*#15/);
});
