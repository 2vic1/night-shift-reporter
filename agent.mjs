#!/usr/bin/env node
// Night Shift Reporter — an Omega agent crew that works while you sleep.
//
//   node agent.mjs                  run the night shift for --hours (default 6) in the current directory
//   node agent.mjs --once           run (or resume) a single cycle
//   node agent.mjs --hours 6 --cycle-minutes 30
//
// runs/ and reports/ are always written inside the directory the command is started in.
//
// Every cycle is one checkpointed Omega workflow. If the process is killed mid-cycle, the next
// start resumes from runs/checkpoint.json instead of starting the cycle over.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createLogger } from './src/log.mjs';
import { Ledger, readJson, writeJsonAtomic } from './src/store.mjs';
import { createModel } from './src/agents.mjs';
import { readSavedCheckpoint, resumeCycle, runCycle } from './src/runner.mjs';


export function parseOptions(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      once: { type: 'boolean', default: false },
      hours: { type: 'string', default: '6' },
      'cycle-minutes': { type: 'string', default: '30' },
      'tirion-bin': { type: 'string' },
    },
    allowPositionals: false,
  });
  return {
    once: values.once,
    hours: Number(values.hours),
    cycleMinutes: Number(values['cycle-minutes']),
    tirionBin: values['tirion-bin'],
  };
}

export function buildContext({ dir, ledger, tirionBin, env = process.env }) {
  return {
    dir,
    ledger,
    effectsFile: join(dir, 'runs', 'effects.jsonl'),
    repo: env.GITHUB_REPO,
    githubToken: env.GITHUB_TOKEN,
    projectKey: env.SONAR_PROJECT_KEY || '2vic1_night-shift-reporter',
    sonarToken: env.SONAR_TOKEN,
    tirionBin: tirionBin ?? env.TIRION_BIN ?? null,
    hangAt: env.NIGHT_SHIFT_HANG_AT,
  };
}

export function initialState(dir, { hours, now }) {
  const file = join(dir, 'runs', 'state.json');
  const existing = readJson(file, null);
  if (existing) return existing;
  return {
    startedAt: new Date(now).toISOString(),
    deadlineAt: new Date(now + hours * 3_600_000).toISOString(),
    cycleIndex: 0,
    cyclesDone: 0,
  };
}

function finishCycle({ dir, state, stateFile, cycleId, result, logger, clock }) {
  if (result.status !== 'succeeded') {
    logger.error('cycle failed', { cycleId, status: result.status, error: result.error ?? null });
    throw new Error(`cycle ${cycleId} ended with status ${result.status}`);
  }
  const reportFile = join('reports', `report-cycle-${cycleId}.md`);
  mkdirSync(join(dir, 'reports'), { recursive: true });
  writeFileSync(join(dir, reportFile), String(result.output ?? ''), 'utf8');
  state.cycleIndex = cycleId;
  state.cyclesDone += 1;
  state.lastCycleAt = new Date(clock()).toISOString();
  writeJsonAtomic(stateFile, state);
  logger.info('cycle finished', { cycleId, reportFile, cyclesDone: state.cyclesDone });
  return reportFile;
}

export async function runShift(options, deps = {}) {
  const { once, hours, cycleMinutes } = options;
  const dir = options.dir ?? process.cwd();
  const clock = deps.clock ?? (() => Date.now());
  const sleep = deps.sleep ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  const env = deps.env ?? process.env;
  const startCycle = deps.runCycle ?? runCycle;
  const continueCycle = deps.resumeCycle ?? resumeCycle;
  mkdirSync(join(dir, 'runs'), { recursive: true });
  const logger = deps.logger ?? createLogger(join(dir, 'runs', 'night-shift.log'));
  const stateFile = join(dir, 'runs', 'state.json');
  const state = initialState(dir, { hours, now: clock() });
  writeJsonAtomic(stateFile, state);
  logger.info('night shift starting', { once, hours, cycleMinutes, cyclesDone: state.cyclesDone });

  for (;;) {
    const saved = readSavedCheckpoint(dir);
    // Resume only a checkpoint that stopped mid-flight. A checkpoint whose run failed is not
    // resumable: the next cycle starts fresh (the ledger still stops any duplicate work).
    const resumable = saved && saved.checkpoint.phase !== 'finished' && saved.checkpoint.phase !== 'failed';
    const interrupted = Boolean(resumable);
    if (!interrupted && !once && clock() >= Date.parse(state.deadlineAt)) break;
    const ledger = new Ledger(join(dir, 'runs', 'ledger.json'));
    const ctx = buildContext({ dir, ledger, tirionBin: options.tirionBin, env });
    const model = createModel();

    const cycleId = interrupted ? Number(saved.checkpoint.state.input.cycleId) : state.cycleIndex + 1;
    try {
      let result;
      if (interrupted) {
        logger.info('resuming from checkpoint', {
          cycleId,
          superstep: saved.checkpoint.superstep,
          next: saved.checkpoint.nextNodeIds,
        });
        result = await continueCycle({ dir, model, ctx });
      } else {
        const input = { cycleId, startedAt: new Date(clock()).toISOString() };
        logger.info('starting cycle', { cycleId });
        result = await startCycle({ dir, model, ctx, input });
      }
      finishCycle({ dir, state, stateFile, cycleId, result, logger, clock });
    } catch (error) {
      // A single bad cycle must not end the whole night: log it and try again next cycle.
      logger.error('cycle failed', { cycleId, error: error.message });
      if (once) throw error;
    }

    if (once) break;
    const nowMs = clock();
    const deadlineMs = Date.parse(state.deadlineAt);
    if (nowMs >= deadlineMs) break;
    const waitMs = Math.min(cycleMinutes * 60_000, deadlineMs - nowMs);
    logger.info('sleeping until next cycle', { waitMs });
    await sleep(waitMs);
    if (clock() >= deadlineMs) break;
  }

  logger.info('night shift finished', { cyclesDone: state.cyclesDone, cycleIndex: state.cycleIndex });
  return state;
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const options = parseOptions(process.argv.slice(2));
  await runShift(options);
}
