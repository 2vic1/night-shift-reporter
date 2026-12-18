// Night Shift Reporter — overnight developer agent loop.
// Nodes: collect -> triage -> report. Adapters are injected so Tirion/Omega keys
// stay out of source. Runs once when invoked; use cron for the overnight schedule.
import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';

const collectorsDir = new URL('./collectors/', import.meta.url);

async function loadCollectors() {
  const out = [];
  try {
    for (const f of await readdir(collectorsDir)) {
      if (!f.endsWith('.mjs')) continue;
      const mod = await import(new URL(f, collectorsDir));
      if (typeof mod.collect === 'function') out.push({ name: f, fn: mod.collect });
    }
  } catch {}
  return out;
}

async function collect() {
  const collectors = await loadCollectors();
  const items = [];
  for (const c of collectors) {
    try { items.push(...(await c.fn()).map(i => ({ ...i, source: c.name }))); }
    catch (e) { items.push({ source: c.name, title: 'collector failed', detail: String(e), severity: 'warn' }); }
  }
  return items;
}

function triage(items) {
  const rank = { critical: 0, high: 1, medium: 2, low: 3, warn: 4 };
  return [...items].sort((a, b) => (rank[a.severity] ?? 9) - (rank[b.severity] ?? 9));
}

function render(items) {
  const now = new Date().toISOString();
  const lines = [`# Morning report — ${now}`, '', `${items.length} signal(s) collected overnight.`, ''];
  for (const i of triage(items)) lines.push(`- **[${i.severity}]** ${i.title} — ${i.detail} _(via ${i.source})_`);
  if (!items.length) lines.push('No signals. Everything slept well.');
  return lines.join('\n');
}

const items = await collect();
const report = render(items);
await mkdir('reports', { recursive: true });
await writeFile(`reports/report-${Date.now()}.md`, report);
console.log(report);
