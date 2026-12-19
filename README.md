# Night Shift Reporter

An Omega agent crew that works while you sleep: it collects open GitHub issues, triages them,
hands the most urgent one to **Tirion** for a draft fix, checks the **SonarQube Cloud** quality
gate, and leaves a short morning report. If the process is killed mid-job, the next start carries
on from its last saved step instead of starting over.

Built for the [WeMakeDevs Night Shift hackathon](https://www.wemakedevs.org/hackathons/nightshift) (Dec 17–23, 2026).

- Demo video (2:41): https://github.com/2vic1/night-shift-reporter/releases/download/demo-video/night-shift-demo.mp4
- SonarQube Cloud project: https://sonarcloud.io/summary/overall?id=2vic1_night-shift-reporter (quality gate: **OK** on `main`)
- Run log: [`runs/night-shift.log`](runs/night-shift.log)

## The 6-hour run (2026-12-18T22:28:54Z → 2026-12-19T04:28:54Z)

`node agent.mjs --hours 6 --cycle-minutes 30` ran unattended for 6 hours: **11 cycles**, one every
30 minutes, 6 issues triaged per cycle, **6 drafts** written (5 by Tirion, 1 offline fallback after a
Tirion error, recorded in `runs/ledger.json`), and the SonarQube quality gate read as **OK** in every
cycle. All artifacts are committed: `runs/night-shift.log`, `runs/state.json`, `runs/ledger.json`,
`runs/effects.jsonl`, `runs/patches/`, and `reports/report-cycle-1..11.md`.

## The crew

| Role | Runtime | What it does |
| --- | --- | --- |
| Triage desk (agent) | Omega `agentStep` | Reads the open issues, ranks them critical → low, suggests labels. |
| Fix drafter (tool + Tirion) | Omega `toolStep` → `tirion --prompt` | Picks the highest-ranked issue not in the ledger, asks Tirion for the smallest patch, saves it to `runs/patches/issue-<n>.md`. |
| Gate checker (tool) | Omega `toolStep` | Reads the SonarQube Cloud quality gate of `main` so the report can say whether the branch is green. |
| Morning report writer (agent) | Omega `agentStep` | Writes an honest markdown report from the facts the shift collected. |

The workflow is one Omega `defineWorkflow` graph: `fetch_issues → triage → draft_fix → sonar_gate → collect_facts → morning_report`.
Every step is a superstep, and the runner checkpoints after each one.

## Crash safety (pull-the-plug test)

- `src/runner.mjs` writes every `workflow.checkpointed` event to `runs/checkpoint.json` (temp file + rename, so a kill mid-write keeps the previous checkpoint) and appends to `runs/checkpoints.jsonl`.
- On start, `agent.mjs` checks `runs/checkpoint.json`. If the last cycle did not finish, it calls `runner.resume(...)` with the saved checkpoint, so completed steps are restored instead of re-run.
- `runs/ledger.json` remembers which issues already have a drafted fix, so a resumed or repeated cycle never drafts the same issue twice.
- `runs/effects.jsonl` records every side effect, which is how the test proves what ran again.

Try it:

```bash
# terminal 1 — start a cycle that hangs inside the fix draft
NIGHT_SHIFT_HANG_AT=draft_fix node agent.mjs --once
# close the terminal (or kill the process)

# terminal 2 — start again: it resumes from the checkpoint
node agent.mjs --once
```

`test/crash-resume.test.mjs` automates exactly this: it kills the child during `draft_fix`, checks
the checkpoint (`completed: input, fetch_issues, triage`, `next: draft_fix`), resumes, and asserts
that `fetch_issues` and `triage` ran once while only the in-flight `draft_fix` ran again.

## Run it

Requires Node.js 22.18+.

```bash
npm install
cp .env.example .env      # optional: live model, Tirion path, GitHub token
node agent.mjs            # 6-hour shift, one cycle every 30 minutes
node agent.mjs --once     # one cycle (also resumes an interrupted cycle)
npm test                  # 19 tests with coverage → coverage/lcov.info
```

Options: `--hours 6`, `--cycle-minutes 30`, `--tirion-bin <path>`, `--once`. `runs/` and `reports/` are written in the directory you start the command from.

Without any keys the shift still runs end to end: the agents use Omega's scripted responder, the
issue queue comes from `fixtures/sample-issues.json`, and the fix drafter writes an offline skeleton.
With a live model (`OMEGA_LIVE_MODEL=<vendor>:<model>` plus the vendor key) and `TIRION_BIN` set,
the same workflow runs on the real model and real Tirion.

### Environment

| Variable | Meaning |
| --- | --- |
| `OMEGA_LIVE_MODEL` | `<vendor>:<model>` for a live Omega model; unset = scripted responder. |
| `TIRION_BIN` | Path to `tirion` / `tirion.exe`. Unset = offline draft skeleton. |
| `GITHUB_REPO`, `GITHUB_TOKEN` | Read open issues from GitHub; unset = sample queue. |
| `SONAR_PROJECT_KEY` | Defaults to `2vic1_night-shift-reporter`. |
| `NIGHT_SHIFT_HANG_AT` | Test hook: hang inside a tool step to simulate a crash. |

## Outputs

- `runs/night-shift.log` — timestamped log of every cycle (`INFO`/`WARN`/`ERROR`).
- `runs/checkpoint.json`, `runs/checkpoints.jsonl` — durable workflow checkpoints.
- `runs/ledger.json` — issues already drafted, so work is never repeated.
- `runs/effects.jsonl` — side-effect ledger used by the crash test.
- `runs/patches/issue-<n>.md` — the Tirion draft for each issue.
- `reports/report-cycle-<n>.md` — the morning report for each cycle.

## Tools used

- **Tirion** (Sonar, 0.5.0) — the coding agent that drafts the fix for each issue (`tirion --prompt ... --format text --mode ask --deny-tool "*"`). Configured against an OpenAI-compatible endpoint with `wire_api = "chat"`.
- **Omega** (Future AGI, `@future-agi/omega-core` 1.5.0) — runs the agent crew as a checkpointed workflow.
- **SonarQube Cloud** — automatic analysis of `main`; the quality gate is read by the `sonar_gate` step and shown in every report.
- **Model provider** — SandBase OpenAI-compatible API, free `deepseek/deepseek-v4.1-flash:free` model (any OpenAI-compatible endpoint works, see `.env.example`).
- **Other tools** — an AI coding assistant (WorkBuddy) was used alongside Tirion to scaffold and edit this repository; Node.js 22's built-in test runner (`node --test`) for the 19 tests.

## CI and SonarQube

`.github/workflows/ci.yml` runs `npm ci`, `npm test` (which writes `coverage/lcov.info`) and the
official SonarQube scan action on every push to `main`. The scan uses `sonar-project.properties`
and the `SONAR_TOKEN` repository secret.
