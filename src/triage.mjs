// Deterministic triage rules. The triage agent uses a live model when one is configured;
// these rules are the keyless fallback and the baseline the scripted model plays back.
const CRITICAL = /(security|vulnerab|cve-|crash|data loss)/i;
const HIGH = /(bug|regression|broken|fails?|error)/i;
const LOW = /(docs?|typo|question|nice to have|readme)/i;

const RANK = { critical: 0, high: 1, medium: 2, low: 3 };

export function classifyIssue(issue) {
  const haystack = `${issue.title ?? ''} ${(issue.labels ?? []).join(' ')} ${issue.body ?? ''}`;
  if (CRITICAL.test(haystack)) return 'critical';
  if (HIGH.test(haystack)) return 'high';
  if (LOW.test(haystack)) return 'low';
  return 'medium';
}

export function suggestLabels(issue) {
  const haystack = `${issue.title ?? ''} ${(issue.labels ?? []).join(' ')}`;
  const labels = [];
  if (HIGH.test(haystack) || CRITICAL.test(haystack)) labels.push('bug');
  if (LOW.test(haystack)) labels.push('documentation');
  if (labels.length === 0) labels.push('triage');
  return labels;
}

export function triageIssues(issues) {
  return issues
    .map((issue) => ({
      number: issue.number,
      title: issue.title,
      severity: classifyIssue(issue),
      labels: suggestLabels(issue),
      reason: `matched ${classifyIssue(issue)} rules`,
    }))
    .sort((a, b) => (RANK[a.severity] - RANK[b.severity]) || (a.number - b.number));
}

// Model replies are text. Pull the first JSON array out of a reply that may wrap it in prose
// or a markdown fence.
export function extractJsonArray(text) {
  const start = String(text ?? '').indexOf('[');
  const end = String(text ?? '').lastIndexOf(']');
  if (start === -1 || end <= start) throw new Error('model reply did not contain a JSON array');
  return JSON.parse(String(text).slice(start, end + 1));
}

// Pick the next issue that has not been through the fix drafter yet.
export function pickNextIssue(triaged, ledger) {
  return triaged.find((issue) => !ledger.has(`issue-${issue.number}`)) ?? null;
}
