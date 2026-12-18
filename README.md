# Night Shift Reporter — WeMakeDevs Night Shift starter

Built for: https://www.wemakedevs.org/hackathons/nightshift — Dec 17–23, 2026.
Prizes: $3,000 cash + AirPods 5 + Apple HomeView. Solo or team ≤4.

## What it does
An agent that runs overnight on a schedule: collects flaky-test signals, dependency
alerts and open issues, then writes a single morning report. Built to run with
Tirion (SonarSource) for code-quality signals and Omega (Future AGI) as the runtime.

## Structure
- `agent.mjs` — main loop, pluggable collectors, report writer
- `collectors/` — add Tirion + Omega adapters here
- `report.example.md` — target output format
- `.env.example` — keys you must supply (TIRION_TOKEN, OMEGA_API_KEY, GITHUB_TOKEN)

## Requirements from the brief
- Build with Tirion by SonarSource.
- Run agents on Omega by Future AGI.
- Agent must handle real developer tasks independently.

## Blocker
Tirion and Omega accounts/API keys are userId-specific — register yourself and paste
keys into `.env`. Everything else is scaffolded.

## Demo
Record a 60–90s clip showing a scheduled run producing the morning report.
