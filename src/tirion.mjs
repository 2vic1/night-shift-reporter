// Headless Tirion adapter. The Omega workflow calls Tirion like any other command:
// `tirion --prompt <text> --format text` prints the answer and exits.
import { spawn } from 'node:child_process';

export const DEFAULT_TIMEOUT_MS = 180_000;

export function tirionArgs(prompt) {
  // Ask mode plus denied tools keeps the headless run read-only and single-turn: Tirion answers
  // with a draft patch, it does not explore or edit the workspace.
  return ['--prompt', prompt, '--format', 'text', '--mode', 'ask', '--deny-tool', '*'];
}

export function runTirion({
  prompt,
  bin = process.env.TIRION_BIN || 'tirion',
  cwd = process.cwd(),
  timeoutMs = DEFAULT_TIMEOUT_MS,
  spawnImpl = spawn,
}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawnImpl(bin, tirionArgs(prompt), {
        cwd,
        timeout: timeoutMs,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ ok: false, engine: 'tirion', text: '', error: error.message });
      return;
    }
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk) => { stdout += chunk; });
    child.stderr?.on('data', (chunk) => { stderr += chunk; });
    child.on('error', (error) => {
      resolve({ ok: false, engine: 'tirion', text: '', error: error.message });
    });
    child.on('close', (code, signal) => {
      const ok = code === 0;
      const text = stdout.trim() || stderr.trim();
      resolve({ ok, engine: 'tirion', text, ...(ok ? {} : { error: signal ? `killed by ${signal}` : `exit code ${code}` }) });
    });
  });
}

// The prompt handed to Tirion for one triaged issue. It asks for a small, reviewable patch
// and keeps the SonarQube gate in the loop: the draft is only a suggestion until the gate passes.
export function fixPrompt(issue) {
  return [
    'You have no tools in this run and must not call any tool. Reply in plain text only.',
    `You are the fix-drafter on a night shift. Issue #${issue.number}: ${issue.title}`,
    issue.body ? `Details: ${issue.body}` : '',
    'Write the smallest unified diff that fixes the issue and keeps code quality and security checks green.',
    'Reply with the diff and a two-line summary of what you changed. Keep it short.',
  ].filter(Boolean).join('\n');
}

// Keyless fallback used when no Tirion binary is configured: it still produces a reviewable
// draft so the pipeline and the morning report keep working offline.
export function offlineDraft(issue) {
  const label = issue.severity ?? 'medium';
  return [
    `## Draft for issue #${issue.number} — ${issue.title}`,
    '',
    `_Tirion is not configured in this run; this is the offline skeleton._`,
    '',
    `- Priority: **${label}**`,
    `- Next step: reproduce the report, add a failing test, then patch the smallest surface.`,
  ].join('\n');
}
