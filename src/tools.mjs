// Tools the Omega workflow steps call. Every side effect is appended to runs/effects.jsonl
// so a resumed run can prove which steps ran again and which were restored from a checkpoint.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tool } from '@future-agi/omega-core';
import { appendJsonLine } from './store.mjs';
import { collectIssues } from './issues.mjs';
import { extractJsonArray, pickNextIssue } from './triage.mjs';
import { fixPrompt, offlineDraft, runTirion } from './tirion.mjs';
import { fetchQualityGate } from './sonar.mjs';

function safeParse(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

export function createTools(ctx) {
  const effect = (entry) => appendJsonLine(ctx.effectsFile, { at: new Date().toISOString(), ...entry });

  const fetchIssues = tool({
    name: 'fetch_issues',
    description: 'Collect the open issues the night shift should work on.',
    inputSchema: { cycleId: 'string' },
    execute: async ({ cycleId }) => {
      effect({ step: 'fetch_issues', cycleId: Number(cycleId) });
      const { source, issues } = await collectIssues({
        repo: ctx.repo,
        token: ctx.githubToken,
        fetchImpl: ctx.fetchImpl,
        sampleFile: ctx.sampleFile,
      });
      return { issuesJson: JSON.stringify(issues), count: String(issues.length), source };
    },
  });

  const draftFix = tool({
    name: 'draft_fix',
    description: 'Hand the next untriaged issue to Tirion and save the draft patch.',
    inputSchema: { cycleId: 'string', triageJson: 'string' },
    execute: async ({ cycleId, triageJson }) => {
      const triaged = extractJsonArray(triageJson);
      const next = pickNextIssue(triaged, ctx.ledger);
      if (!next) return { issue: '', title: '', file: '', engine: '', ok: 'true' };
      effect({ step: 'draft_fix_started', cycleId: Number(cycleId), issue: next.number });
      if (ctx.hangAt === 'draft_fix') await new Promise(() => setInterval(() => {}, 1_000));

      let engine = 'fallback';
      let text = offlineDraft(next);
      let tirionError = null;
      if (ctx.tirionBin) {
        const result = await runTirion({
          prompt: fixPrompt(next),
          bin: ctx.tirionBin,
          cwd: ctx.dir,
          timeoutMs: ctx.tirionTimeoutMs,
          spawnImpl: ctx.spawnImpl,
        });
        if (result.ok) {
          engine = 'tirion';
          text = result.text;
        } else {
          tirionError = result.error;
          text = `${offlineDraft(next)}\n\n> Tirion failed: ${result.error}\n`;
        }
      }

      const file = `runs/patches/issue-${next.number}.md`;
      const target = join(ctx.dir, ...file.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, text, 'utf8');
      ctx.ledger.mark(`issue-${next.number}`, {
        cycleId: Number(cycleId),
        at: new Date().toISOString(),
        engine,
        file,
        ...(tirionError ? { tirionError } : {}),
      });
      effect({ step: 'draft_fix_done', cycleId: Number(cycleId), issue: next.number, engine });
      return { issue: String(next.number), title: next.title, file, engine, ok: 'true' };
    },
  });

  const sonarGate = tool({
    name: 'sonar_gate',
    description: 'Read the SonarQube Cloud quality gate of the main branch.',
    inputSchema: {},
    execute: async () => {
      try {
        const gate = await fetchQualityGate({
          projectKey: ctx.projectKey,
          fetchImpl: ctx.fetchImpl,
          token: ctx.sonarToken,
        });
        effect({ step: 'sonar_gate', status: gate.status });
        return { status: gate.status, conditionsJson: JSON.stringify(gate.conditions) };
      } catch (error) {
        effect({ step: 'sonar_gate', status: 'UNAVAILABLE', error: error.message });
        return { status: 'UNAVAILABLE', conditionsJson: JSON.stringify([{ metric: 'error', detail: error.message }]) };
      }
    },
  });

  const collectFacts = tool({
    name: 'collect_facts',
    description: 'Assemble the facts the morning report is written from.',
    inputSchema: {
      cycleId: 'string',
      triageJson: 'string',
      draftIssue: 'string',
      draftTitle: 'string',
      draftFile: 'string',
      draftEngine: 'string',
      gateStatus: 'string',
      gateConditionsJson: 'string',
      totalIssues: 'string',
      startedAt: 'string',
    },
    execute: (args) => {
      const draft = args.draftIssue
        ? { issue: Number(args.draftIssue), title: args.draftTitle, file: args.draftFile, engine: args.draftEngine }
        : null;
      const facts = {
        cycleId: Number(args.cycleId),
        startedAt: args.startedAt,
        finishedAt: new Date().toISOString(),
        triaged: extractJsonArray(args.triageJson),
        draft,
        gate: args.gateStatus ? { status: args.gateStatus, conditions: safeParse(args.gateConditionsJson, []) } : null,
        ledgerCount: ctx.ledger.list().length,
        totalIssues: Number(args.totalIssues),
      };
      return { factsJson: JSON.stringify(facts) };
    },
  });

  return [fetchIssues, draftFix, sonarGate, collectFacts];
}
