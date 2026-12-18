import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createLogger, formatLine } from '../src/log.mjs';
import { Ledger, appendJsonLine, readJson, readJsonLines, writeJsonAtomic } from '../src/store.mjs';
import { fetchQualityGate, qualityGateUrl, summarizeGate } from '../src/sonar.mjs';
import { fixPrompt, offlineDraft, runTirion, tirionArgs } from '../src/tirion.mjs';
import { collectIssues, fetchGithubIssues, loadSampleIssues, normalizeIssue } from '../src/issues.mjs';
import { classifyIssue, extractJsonArray, pickNextIssue, suggestLabels, triageIssues } from '../src/triage.mjs';
import { countSeverities, renderMorningReport } from '../src/report.mjs';
import {
  createModel,
  parseTriageReply,
  reportAgentSpec,
  reportInput,
  respond,
  triageAgentSpec,
  triageInput,
} from '../src/agents.mjs';

const tmp = () => mkdtempSync(join(tmpdir(), 'night-shift-unit-'));

test('log: formatLine and createLogger append timestamped lines', () => {
  const line = formatLine('INFO', 'hello', { a: 1 }, new Date('2026-12-19T00:00:00.000Z'));
  assert.equal(line, '2026-12-19T00:00:00.000Z [INFO] hello {"a":1}');
  assert.equal(formatLine('WARN', 'quiet', undefined, new Date(0)), '1970-01-01T00:00:00.000Z [WARN] quiet');

  const file = join(tmp(), 'logs', 'night.log');
  const logger = createLogger(file, { echo: false, clock: () => new Date('2026-12-19T01:02:03.000Z') });
  logger.info('one', { n: 1 });
  logger.warn('two');
  logger.error('three');
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  assert.equal(lines.length, 3);
  assert.match(lines[0], /\[INFO\] one \{"n":1\}$/);
  assert.match(lines[2], /\[ERROR\] three$/);
});

test('store: atomic json, json lines and the ledger', () => {
  const dir = tmp();
  assert.equal(readJson(join(dir, 'missing.json'), 'fallback'), 'fallback');
  writeFileSync(join(dir, 'broken.json'), '{not json');
  assert.equal(readJson(join(dir, 'broken.json'), null), null);

  const file = join(dir, 'nested', 'state.json');
  writeJsonAtomic(file, { a: 1 });
  assert.deepEqual(readJson(file, null), { a: 1 });
  assert.equal(existsSync(`${file}.tmp`), false);

  const lines = join(dir, 'effects.jsonl');
  appendJsonLine(lines, { step: 'one' });
  appendJsonLine(lines, { step: 'two' });
  assert.deepEqual(readJsonLines(lines), [{ step: 'one' }, { step: 'two' }]);
  assert.deepEqual(readJsonLines(join(dir, 'none.jsonl')), []);

  const ledgerFile = join(dir, 'ledger.json');
  const ledger = new Ledger(ledgerFile);
  assert.equal(ledger.has('issue-1'), false);
  ledger.mark('issue-1', { engine: 'tirion' });
  assert.equal(ledger.has('issue-1'), true);
  const reloaded = new Ledger(ledgerFile);
  assert.deepEqual(reloaded.list(), [{ key: 'issue-1', engine: 'tirion' }]);
});

test('sonar: url, summary and fetch', async () => {
  const url = new URL(qualityGateUrl('2vic1_night-shift-reporter'));
  assert.equal(url.origin, 'https://sonarcloud.io');
  assert.equal(url.pathname, '/api/qualitygates/project_status');
  assert.equal(url.searchParams.get('projectKey'), '2vic1_night-shift-reporter');

  assert.deepEqual(summarizeGate({}), { status: 'NONE', conditions: [] });
  assert.deepEqual(
    summarizeGate({ projectStatus: { status: 'OK', conditions: [{ metricKey: 'new_coverage', status: 'OK', actualValue: '91.2', errorThreshold: '80' }] } }),
    { status: 'OK', conditions: [{ metric: 'new_coverage', status: 'OK', actual: '91.2', threshold: '80' }] },
  );

  const okFetch = async (called) => {
    assert.match(called, /project_status/);
    return { ok: true, json: async () => ({ projectStatus: { status: 'OK', conditions: [] } }) };
  };
  assert.equal((await fetchQualityGate({ projectKey: 'k', fetchImpl: okFetch })).status, 'OK');
  await assert.rejects(() => fetchQualityGate({}), /projectKey is required/);
  await assert.rejects(
    () => fetchQualityGate({ projectKey: 'k', fetchImpl: async () => ({ ok: false, status: 503 }) }),
    /answered 503/,
  );
});

test('tirion: args, prompt, offline draft and process wrapper', async () => {
  assert.deepEqual(tirionArgs('do it'), ['--prompt', 'do it', '--format', 'text', '--mode', 'ask', '--deny-tool', '*']);
  assert.match(fixPrompt({ number: 7, title: 'Broken build', body: 'details', severity: 'high' }), /must not call any tool[\s\S]*Issue #7: Broken build\nDetails: details/);
  assert.doesNotMatch(fixPrompt({ number: 7, title: 'Broken build' }), /Details:/);
  assert.match(offlineDraft({ number: 7, title: 'Broken build', severity: 'high' }), /Draft for issue #7/);

  const fakeChild = ({ code = 0, out = '', err = '', fail = null }) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter();
    child.stderr = new EventEmitter();
    process.nextTick(() => {
      if (fail) { child.emit('error', new Error(fail)); return; }
      if (out) child.stdout.emit('data', out);
      if (err) child.stderr.emit('data', err);
      child.emit('close', code, null);
    });
    return child;
  };

  const ok = await runTirion({ prompt: 'p', bin: 'fake', spawnImpl: () => fakeChild({ out: 'diff\n' }) });
  assert.deepEqual(ok, { ok: true, engine: 'tirion', text: 'diff' });

  const failed = await runTirion({ prompt: 'p', bin: 'fake', spawnImpl: () => fakeChild({ code: 2, err: 'boom' }) });
  assert.equal(failed.ok, false);
  assert.equal(failed.text, 'boom');
  assert.match(failed.error, /exit code 2/);

  const errored = await runTirion({ prompt: 'p', bin: 'fake', spawnImpl: () => fakeChild({ fail: 'ENOENT' }) });
  assert.equal(errored.ok, false);
  assert.equal(errored.error, 'ENOENT');

  const thrown = await runTirion({ prompt: 'p', bin: 'fake', spawnImpl: () => { throw new Error('bad bin'); } });
  assert.equal(thrown.ok, false);
  assert.equal(thrown.error, 'bad bin');
});

test('issues: normalization, GitHub fetch and sample queue', async () => {
  assert.deepEqual(
    normalizeIssue({ number: '3', title: 'T', labels: ['bug', { name: 'docs' }, { name: '' }], html_url: 'u' }),
    { number: 3, title: 'T', body: '', labels: ['bug', 'docs'], url: 'u' },
  );

  const fetchImpl = async (called) => {
    assert.match(called, /repos\/o\/r\/issues/);
    return {
      ok: true,
      json: async () => [
        { number: 1, title: 'issue', labels: [{ name: 'bug' }], html_url: 'h1' },
        { number: 2, title: 'pr', pull_request: {} },
      ],
    };
  };
  const issues = await fetchGithubIssues({ repo: 'o/r', token: 't', fetchImpl });
  assert.deepEqual(issues, [{ number: 1, title: 'issue', body: '', labels: ['bug'], url: 'h1' }]);
  await assert.rejects(() => fetchGithubIssues({ repo: 'o/r', token: 't', fetchImpl: async () => ({ ok: false, status: 401 }) }), /GitHub answered 401/);

  const sample = loadSampleIssues();
  assert.ok(sample.length >= 5);
  assert.ok(sample.every((issue) => typeof issue.number === 'number' && issue.title));

  const fromGithub = await collectIssues({ repo: 'o/r', token: 't', fetchImpl });
  assert.equal(fromGithub.source, 'github');
  const fromSample = await collectIssues({});
  assert.equal(fromSample.source, 'sample');
  assert.equal(fromSample.issues.length, sample.length);
});

test('triage: classification, labels, ordering and JSON extraction', () => {
  assert.equal(classifyIssue({ title: 'Security hole in auth', labels: [] }), 'critical');
  assert.equal(classifyIssue({ title: 'App crashes on start', labels: [] }), 'critical');
  assert.equal(classifyIssue({ title: 'Login is broken', labels: [] }), 'high');
  assert.equal(classifyIssue({ title: 'README typo', labels: [] }), 'low');
  assert.equal(classifyIssue({ title: 'Add dark mode', labels: ['enhancement'] }), 'medium');
  assert.equal(classifyIssue({}), 'medium');

  assert.deepEqual(suggestLabels({ title: 'Login broken' }), ['bug']);
  assert.deepEqual(suggestLabels({ title: 'docs typo' }), ['documentation']);
  assert.deepEqual(suggestLabels({ title: 'Add dark mode' }), ['triage']);

  const triaged = triageIssues([
    { number: 5, title: 'Add dark mode', labels: ['enhancement'] },
    { number: 9, title: 'README typo', labels: ['docs'] },
    { number: 2, title: 'Crash on start', labels: [] },
  ]);
  assert.deepEqual(triaged.map((i) => i.number), [2, 5, 9]);
  assert.deepEqual(triaged.map((i) => i.severity), ['critical', 'medium', 'low']);
  assert.equal(triaged[0].reason, 'matched critical rules');

  assert.deepEqual(extractJsonArray('Here you go:\n```json\n[{"number":1}]\n```'), [{ number: 1 }]);
  assert.throws(() => extractJsonArray('no array here'), /did not contain a JSON array/);
  assert.throws(() => extractJsonArray('[1, 2'), /did not contain a JSON array/);

  const ledger = new Ledger(join(tmp(), 'ledger.json'));
  ledger.mark('issue-2', { engine: 'tirion' });
  assert.equal(pickNextIssue(triaged, ledger).number, 5);
  ledger.mark('issue-5', {});
  ledger.mark('issue-9', {});
  assert.equal(pickNextIssue(triaged, ledger), null);
});

test('report: severity counts and morning report variants', () => {
  assert.deepEqual(countSeverities([{ severity: 'high' }, { severity: 'high' }, { severity: 'odd' }]), {
    critical: 0, high: 2, medium: 0, low: 0,
  });
  const base = {
    cycleId: 4,
    startedAt: '2026-12-19T01:00:00.000Z',
    finishedAt: '2026-12-19T01:00:05.000Z',
    triaged: [{ severity: 'high' }, { severity: 'low' }],
    ledgerCount: 2,
    totalIssues: 3,
  };

  const withTirion = renderMorningReport({
    ...base,
    draft: { issue: 12, title: 'Crash', file: 'runs/patches/issue-12.md', engine: 'tirion' },
    gate: { status: 'OK', conditions: [] },
  });
  assert.match(withTirion, /cycle 4/);
  assert.match(withTirion, /1 high, 1 low/);
  assert.match(withTirion, /with Tirion → `runs\/patches\/issue-12\.md`/);
  assert.match(withTirion, /quality gate on main: \*\*PASSED\*\*/);
  assert.match(withTirion, /Review the draft for #12/);
  assert.doesNotMatch(withTirion, /Configure a Tirion provider/);
  assert.doesNotMatch(withTirion, /Check the SonarQube quality gate/);

  const quiet = renderMorningReport({ ...base, draft: null, gate: { status: 'OK', conditions: [] } });
  assert.match(quiet, /Nothing\. Sleep in\./);

  const nothing = renderMorningReport({ ...base, draft: null, gate: { status: 'ERROR', conditions: [] } });
  assert.match(nothing, /Nothing new to draft/);
  assert.match(nothing, /quality gate on main: \*\*FAILED\*\*/);
  assert.match(nothing, /Check the SonarQube quality gate/);

  const fallback = renderMorningReport({
    ...base,
    finishedAt: null,
    draft: { issue: 3, title: 'T', file: 'f', engine: 'fallback' },
    gate: { status: 'NONE', conditions: [] },
  });
  assert.match(fallback, /in progress/);
  assert.match(fallback, /offline fallback/);
  assert.match(fallback, /NOT COMPUTED/);
  assert.match(fallback, /Configure a Tirion provider/);

  const unknown = renderMorningReport({ ...base, draft: null, gate: { status: 'WEIRD', conditions: [] } });
  assert.match(unknown, /\*\*WEIRD\*\*/);
  const noGate = renderMorningReport({ ...base, draft: null, gate: null });
  assert.match(noGate, /quality gate: \*\*not checked\*\*/);
});

test('agents: specs, scripted responder and model', async () => {
  const fakeModel = { id: 'm1' };
  assert.equal(triageAgentSpec(fakeModel).id, 'triage-desk');
  assert.deepEqual(triageAgentSpec(fakeModel).tools, []);
  assert.equal(reportAgentSpec(fakeModel).id, 'report-writer');

  const issues = [{ number: 1, title: 'Crash on start', labels: [] }];
  const triageReply = respond({ messages: [{ role: 'user', content: triageInput(JSON.stringify(issues)) }] });
  assert.deepEqual(JSON.parse(triageReply.content).map((i) => i.severity), ['critical']);

  const facts = { cycleId: 1, startedAt: 's', finishedAt: 'f', triaged: [], draft: null, gate: null, ledgerCount: 0, totalIssues: 0 };
  const reportReply = respond({ messages: [{ role: 'user', content: reportInput(JSON.stringify(facts)) }] });
  assert.match(reportReply.content, /Good morning/);
  const parts = [{ type: 'text', text: 'x' }];
  assert.throws(
    () => respond({ messages: [{ role: 'user', content: parts }] }),
    /unknown prompt/,
  );
  assert.deepEqual(parseTriageReply('prefix [{"number":2}] suffix'), [{ number: 2 }]);

  const model = createModel({ maxCalls: 2 });
  assert.equal(model.calls, 0);
  const first = await model.generate({ messages: [{ role: 'user', content: triageInput(JSON.stringify(issues)) }], tools: [] });
  assert.match(first.content, /critical/);
  const second = await model.generate({ messages: [{ role: 'user', content: reportInput(JSON.stringify(facts)) }], tools: [] });
  assert.match(second.content, /Good morning/);
  assert.equal(model.calls, 2);
});
