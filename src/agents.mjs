// Agent roles for the night shift and the model that backs them.
// With OMEGA_LIVE_MODEL set (or OMEGA_LIVE_VERTEX=1) the roles run on that live model.
// Without a model the scripted responder answers deterministically, so the whole shift
// (including the crash-and-resume path) runs offline and in tests.
import { liveOrScripted } from '@future-agi/omega-core/testing';
import { extractJsonArray, triageIssues } from './triage.mjs';
import { renderMorningReport } from './report.mjs';

export const TRIAGE_PREFIX = 'TRIAGE_INPUT ';
export const REPORT_PREFIX = 'REPORT_INPUT ';

export const TRIAGE_INSTRUCTIONS =
  'You are the triage desk on an overnight developer shift. You receive a JSON array of open issues. ' +
  'Classify each issue as critical, high, medium or low, suggest labels, and reply with ONLY a JSON array ' +
  'of objects {number, title, severity, labels, reason} sorted by severity (critical first).';

export const REPORT_INSTRUCTIONS =
  'You are the report writer on an overnight developer shift. You receive a JSON object of facts. ' +
  'Write a short, honest markdown morning report: what happened, what needs a human, and what went wrong. ' +
  'Use every number exactly and never claim work that is not in the facts.';

export function triageAgentSpec(model) {
  return {
    id: 'triage-desk',
    name: 'Triage desk',
    instructions: TRIAGE_INSTRUCTIONS,
    model: model.id,
    tools: [],
  };
}

export function reportAgentSpec(model) {
  return {
    id: 'report-writer',
    name: 'Morning report writer',
    instructions: REPORT_INSTRUCTIONS,
    model: model.id,
    tools: [],
  };
}

function lastUserText(request) {
  const message = request.messages.findLast((m) => m.role === 'user');
  return typeof message.content === 'string' ? message.content : JSON.stringify(message.content);
}

// The scripted responder looks at the prompt instead of at call order, so it still answers
// correctly when a crash-and-resume skips the triage step and calls the report writer first.
export function respond(request) {
  const text = lastUserText(request);
  if (text.startsWith(TRIAGE_PREFIX)) {
    return { content: JSON.stringify(triageIssues(JSON.parse(text.slice(TRIAGE_PREFIX.length)))) };
  }
  if (text.startsWith(REPORT_PREFIX)) {
    return { content: renderMorningReport(JSON.parse(text.slice(REPORT_PREFIX.length))) };
  }
  throw new Error('scripted responder received an unknown prompt');
}

export function triageInput(issuesJson) {
  return `${TRIAGE_PREFIX}${issuesJson}`;
}

export function reportInput(factsJson) {
  return `${REPORT_PREFIX}${factsJson}`;
}

export function createModel({ maxCalls = 8 } = {}) {
  const turns = Array.from({ length: maxCalls }, () => respond);
  return liveOrScripted({ scripted: { id: 'night-shift-scripted', turns }, maxCalls });
}

// Used when a live model wraps its JSON in prose or a code fence.
export function parseTriageReply(reply) {
  return extractJsonArray(reply);
}
