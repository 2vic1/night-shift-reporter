// Renders the morning report from the facts the night shift collected.
const SEVERITIES = ['critical', 'high', 'medium', 'low'];

export function countSeverities(triaged = []) {
  const counts = { critical: 0, high: 0, medium: 0, low: 0 };
  for (const issue of triaged) {
    if (Object.hasOwn(counts, issue.severity)) counts[issue.severity] += 1;
  }
  return counts;
}

function gateLine(gate) {
  if (!gate) return 'SonarQube quality gate: **not checked**';
  const label = { OK: 'PASSED', ERROR: 'FAILED', NONE: 'NOT COMPUTED', UNAVAILABLE: 'UNAVAILABLE' }[gate.status] ?? gate.status;
  return `SonarQube quality gate on main: **${label}**`;
}

function happenedLines(facts) {
  const lines = [];
  const counts = countSeverities(facts.triaged);
  const breakdown = SEVERITIES.filter((s) => counts[s] > 0).map((s) => `${counts[s]} ${s}`).join(', ');
  lines.push(`- Triaged **${facts.triaged.length}** open issue(s)${breakdown ? `: ${breakdown}` : ''}.`);
  if (facts.draft) {
    const engine = facts.draft.engine === 'tirion' ? 'Tirion' : 'offline fallback (Tirion not configured or failed)';
    lines.push(`- Drafted a fix for **#${facts.draft.issue} ${facts.draft.title}** with ${engine} → \`${facts.draft.file}\``);
  } else {
    lines.push('- Nothing new to draft: every triaged issue is already in the ledger.');
  }
  lines.push(`- ${gateLine(facts.gate)}`);
  return lines;
}

function needsYouLines(facts) {
  const lines = [];
  if (facts.draft) {
    lines.push(`- Review the draft for #${facts.draft.issue} and open a pull request. Nothing is merged until the quality gate passes.`);
  }
  if (facts.gate && facts.gate.status !== 'OK') {
    lines.push('- Check the SonarQube quality gate on main before merging anything.');
  }
  if (facts.draft && facts.draft.engine !== 'tirion') {
    lines.push('- Configure a Tirion provider so the next shift drafts real patches.');
  }
  if (lines.length === 0) lines.push('- Nothing. Sleep in.');
  return lines;
}

export function renderMorningReport(facts) {
  const lines = [
    `# Good morning — night shift report (cycle ${facts.cycleId})`,
    '',
    `_Started ${facts.startedAt} · finished ${facts.finishedAt ?? 'in progress'}_`,
    '',
    '## What happened while you slept',
    ...happenedLines(facts),
    '',
    '## Needs you',
    ...needsYouLines(facts),
    '',
    '## Honest notes',
    `- Ledger holds ${facts.ledgerCount} drafted issue(s); ${facts.totalIssues} open issue(s) were visible to this cycle.`,
    '- Drafts are proposals only: a human opens the pull request and the SonarQube gate decides.',
    '',
  ];
  return lines.join('\n');
}
