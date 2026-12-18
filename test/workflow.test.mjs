import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLogger } from '../src/log.mjs';
import { Ledger, readJson, readJsonLines, writeJsonAtomic } from '../src/store.mjs';
import { checkpointFile, checkpointSaver, readSavedCheckpoint, resumeCycle, runCycle } from '../src/runner.mjs';
import { createModel } from '../src/agents.mjs';
import { buildContext, initialState, parseOptions, runShift } from '../agent.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'night-shift-flow-'));

function fakeCtx(dir, overrides = {}) {
  return {
    dir,
    ledger: new Ledger(join(dir, 'runs', 'ledger.json')),
    effectsFile: join(dir, 'runs', 'effects.jsonl'),
    projectKey: 'test_project',
    fetchImpl: async () => ({ ok: true, json: async () => ({ projectStatus: { status: 'OK', conditions: [] } }) }),
    ...overrides,
  };
}

function fakeChild({ code = 0, out = '', err = '' }) {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  process.nextTick(() => {
    if (out) child.stdout.emit('data', out);
    if (err) child.stderr.emit('data', err);
    child.emit('close', code, null);
  });
  return child;
}

test('workflow: a full keyless cycle triages, drafts, checks the gate and writes the report', async () => {
  const dir = tmp();
  const ctx = fakeCtx(dir);
  const run = await runCycle({ dir, model: createModel(), ctx, input: { cycleId: 1, startedAt: '2026-12-19T01:00:00.000Z' } });

  assert.equal(run.status, 'succeeded');
  assert.match(run.output, /Good morning — night shift report \(cycle 1\)/);
  assert.match(run.output, /quality gate on main: \*\*PASSED\*\*/);
  assert.match(run.output, /Drafted a fix for \*\*#12/);

  const effects = readJsonLines(join(dir, 'runs', 'effects.jsonl'));
  assert.deepEqual(effects.map((e) => e.step), ['fetch_issues', 'draft_fix_started', 'draft_fix_done', 'sonar_gate']);
  assert.equal(effects.at(-1).status, 'OK');

  const ledger = new Ledger(join(dir, 'runs', 'ledger.json'));
  assert.equal(ledger.has('issue-12'), true);
  assert.ok(existsSync(join(dir, 'runs', 'patches', 'issue-12.md')));
  assert.equal(readSavedCheckpoint(dir).checkpoint.phase, 'finished');
});

test('workflow: a failing SonarQube read is reported as UNAVAILABLE instead of crashing the cycle', async () => {
  const dir = tmp();
  const ctx = fakeCtx(dir, { fetchImpl: async () => ({ ok: false, status: 502 }) });
  const run = await runCycle({ dir, model: createModel(), ctx, input: { cycleId: 2, startedAt: '2026-12-19T02:00:00.000Z' } });
  assert.equal(run.status, 'succeeded');
  assert.match(run.output, /quality gate on main: \*\*UNAVAILABLE\*\*/);
  const gate = readJsonLines(join(dir, 'runs', 'effects.jsonl')).at(-1);
  assert.equal(gate.status, 'UNAVAILABLE');
  assert.match(gate.error, /answered 502/);
});

test('workflow: a configured Tirion binary drafts the patch; a failing one falls back', async () => {
  const dir = tmp();
  const okCtx = fakeCtx(dir, {
    tirionBin: 'tirion',
    spawnImpl: () => fakeChild({ out: '--- a/x\n+++ b/x\n' }),
  });
  const ok = await runCycle({ dir, model: createModel(), ctx: okCtx, input: { cycleId: 1, startedAt: 's' } });
  assert.equal(ok.status, 'succeeded');
  assert.equal(readFileSync(join(dir, 'runs', 'patches', 'issue-12.md'), 'utf8'), '--- a/x\n+++ b/x');
  assert.match(ok.output, /with Tirion/);

  const dir2 = tmp();
  const badCtx = fakeCtx(dir2, {
    tirionBin: 'tirion',
    spawnImpl: () => fakeChild({ code: 1, err: 'no provider configured' }),
  });
  const bad = await runCycle({ dir: dir2, model: createModel(), ctx: badCtx, input: { cycleId: 1, startedAt: 's' } });
  assert.equal(bad.status, 'succeeded');
  const patch = readFileSync(join(dir2, 'runs', 'patches', 'issue-12.md'), 'utf8');
  assert.match(patch, /Tirion failed: exit code 1/);
  assert.match(bad.output, /offline fallback/);
});

test('workflow: a cycle with no new issues still writes an honest report', async () => {
  const dir = tmp();
  const ledger = new Ledger(join(dir, 'runs', 'ledger.json'));
  for (const n of [12, 15, 18, 21, 24, 27]) ledger.mark(`issue-${n}`, {});
  const run = await runCycle({
    dir,
    model: createModel(),
    ctx: fakeCtx(dir, { ledger }),
    input: { cycleId: 9, startedAt: 's' },
  });
  assert.equal(run.status, 'succeeded');
  assert.match(run.output, /Nothing new to draft/);
});

test('runner: checkpoint helpers, resume errors and non-checkpoint events', () => {
  const dir = tmp();
  const saver = checkpointSaver(dir);
  saver({ kind: 'workflow.step.started' });
  assert.equal(existsSync(checkpointFile(dir)), false);
  assert.equal(readSavedCheckpoint(dir), null);
  assert.throws(() => resumeCycle({ dir, model: createModel(), ctx: fakeCtx(dir) }), /no checkpoint to resume/);
});

test('agent: option parsing, context and initial state', () => {
  const defaults = parseOptions([]);
  assert.equal(defaults.once, false);
  assert.equal(defaults.hours, 6);
  assert.equal(defaults.cycleMinutes, 30);
  assert.equal(defaults.tirionBin, undefined);
  assert.equal('dir' in defaults, false);

  const custom = parseOptions(['--once', '--hours', '0.5', '--cycle-minutes', '5', '--tirion-bin', 'tirion.exe']);
  assert.deepEqual(custom, { once: true, hours: 0.5, cycleMinutes: 5, tirionBin: 'tirion.exe' });

  const ctx = buildContext({
    dir: 'D',
    ledger: null,
    tirionBin: 't.exe',
    env: { GITHUB_REPO: 'o/r', GITHUB_TOKEN: 'g', SONAR_TOKEN: 's', NIGHT_SHIFT_HANG_AT: 'draft_fix' },
  });
  assert.equal(ctx.projectKey, '2vic1_night-shift-reporter');
  assert.equal(ctx.tirionBin, 't.exe');
  assert.equal(ctx.hangAt, 'draft_fix');
  assert.equal(ctx.effectsFile, join('D', 'runs', 'effects.jsonl'));

  const envCtx = buildContext({ dir: 'D', ledger: null, tirionBin: undefined, env: { SONAR_PROJECT_KEY: 'k', TIRION_BIN: 'env-tirion' } });
  assert.equal(envCtx.projectKey, 'k');
  assert.equal(envCtx.tirionBin, 'env-tirion');
  assert.equal(envCtx.githubToken, undefined);

  const dir = tmp();
  const fresh = initialState(dir, { hours: 6, now: Date.parse('2026-12-19T00:00:00.000Z') });
  assert.deepEqual(fresh, {
    startedAt: '2026-12-19T00:00:00.000Z',
    deadlineAt: '2026-12-19T06:00:00.000Z',
    cycleIndex: 0,
    cyclesDone: 0,
  });
  fresh.cyclesDone = 3;
  writeJsonAtomic(join(dir, 'runs', 'state.json'), fresh);
  assert.deepEqual(initialState(dir, { hours: 6, now: 0 }), fresh);
});

test('agent: runShift loops until the deadline, resumes and stops after --once', async () => {
  let now = Date.parse('2026-12-19T01:00:00.000Z');
  const deps = {
    clock: () => now,
    sleep: async (ms) => { now += ms; },
    logger: createLogger(null, { echo: false }),
    env: {},
  };

  // --once runs exactly one cycle and stops.
  const onceDir = tmp();
  const once = await runShift({ dir: onceDir, once: true, hours: 6, cycleMinutes: 30, tirionBin: null }, deps);
  assert.equal(once.cyclesDone, 1);
  assert.equal(once.cycleIndex, 1);
  assert.deepEqual(readdirSync(join(onceDir, 'reports')), ['report-cycle-1.md']);

  // A timed shift keeps cycling until its deadline and never repeats an issue.
  now = Date.parse('2026-12-19T01:00:00.000Z');
  const dir = tmp();
  const fileDeps = { ...deps, logger: createLogger(join(dir, 'runs', 'night-shift.log'), { echo: false }) };
  const state = await runShift({ dir, once: false, hours: 0.03, cycleMinutes: 1, tirionBin: null }, fileDeps);
  assert.equal(state.cyclesDone, 2);
  assert.equal(state.cycleIndex, 2);
  assert.deepEqual(readdirSync(join(dir, 'reports')).sort(), ['report-cycle-1.md', 'report-cycle-2.md']);
  assert.deepEqual(Object.keys(readJson(join(dir, 'runs', 'ledger.json'), {})).sort(), ['issue-12', 'issue-15']);
  const log = readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8');
  assert.match(log, /night shift starting/);
  assert.match(log, /sleeping until next cycle/);
  assert.match(log, /night shift finished/);

  // Restarting an expired shift does not start new cycles.
  const expired = await runShift({ dir, once: false, hours: 0.03, cycleMinutes: 1, tirionBin: null }, fileDeps);
  assert.equal(expired.cyclesDone, 2);
});

test('agent: a cycle that ends in failure is logged and surfaced', async () => {
  const dir = tmp();
  const deps = {
    clock: () => Date.parse('2026-12-19T01:00:00.000Z'),
    sleep: async () => {},
    logger: createLogger(join(dir, 'runs', 'night-shift.log'), { echo: false }),
    env: {},
    runCycle: async () => ({ status: 'failed', error: 'tool exploded' }),
  };
  await assert.rejects(
    () => runShift({ dir, once: true, hours: 6, cycleMinutes: 30, tirionBin: null }, deps),
    /cycle 1 ended with status failed/,
  );
  const log = readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8');
  assert.match(log, /cycle failed .*tool exploded/);
  assert.equal(readJson(join(dir, 'runs', 'state.json'), {}).cyclesDone, 0);
});

test('agent: a failed cycle in a timed shift is logged and the shift carries on', async () => {
  const dir = tmp();
  let now = Date.parse('2026-12-19T01:00:00.000Z');
  let calls = 0;
  const deps = {
    clock: () => now,
    sleep: async (ms) => { now += ms; },
    logger: createLogger(join(dir, 'runs', 'night-shift.log'), { echo: false }),
    env: {},
    runCycle: async (args) => {
      calls += 1;
      if (calls === 1) return { status: 'failed', error: 'rate limited' };
      return runCycle(args);
    },
  };
  const state = await runShift({ dir, once: false, hours: 0.03, cycleMinutes: 1, tirionBin: null }, deps);
  assert.equal(state.cyclesDone, 1);
  assert.equal(state.cycleIndex, 1);
  assert.equal(calls, 2);
  assert.match(readFileSync(join(dir, 'runs', 'night-shift.log'), 'utf8'), /cycle failed .*rate limited/);
});

test('agent: a checkpoint left by a failed run is not resumed; the next cycle starts fresh', async () => {
  const dir = tmp();
  writeJsonAtomic(join(dir, 'runs', 'checkpoint.json'), {
    workflowRunId: 'wf_1',
    checkpoint: { phase: 'failed', superstep: 2, nextNodeIds: [], completedNodeIds: ['input'], state: { input: { cycleId: 1 } } },
  });
  let started = 0;
  let resumed = 0;
  const deps = {
    clock: () => Date.parse('2026-12-19T01:00:00.000Z'),
    sleep: async () => {},
    logger: createLogger(null, { echo: false }),
    env: {},
    runCycle: async () => { started += 1; return { status: 'succeeded', output: '# report' }; },
    resumeCycle: async () => { resumed += 1; return { status: 'succeeded', output: '# resumed' }; },
  };
  const state = await runShift({ dir, once: true, hours: 6, cycleMinutes: 30, tirionBin: null }, deps);
  assert.equal(started, 1);
  assert.equal(resumed, 0);
  assert.equal(state.cyclesDone, 1);
});
