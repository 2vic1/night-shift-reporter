// Example collector: GitHub issues. Add tirion.mjs and omega.mjs for the required integrations.
const REPO = process.env.GITHUB_REPO; // owner/name
const TOKEN = process.env.GITHUB_TOKEN;

export async function collect() {
  if (!REPO || !TOKEN) return [];
  const res = await fetch(`https://api.github.com/repos/${REPO}/issues?state=open&per_page=20`, {
    headers: { Authorization: `Bearer ${TOKEN}`, 'User-Agent': 'night-shift-reporter' },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const issues = await res.json();
  return issues.filter(i => !i.pull_request).map(i => ({
    title: i.title,
    detail: `${REPO}#${i.number}`,
    severity: i.labels?.some(l => l.name === 'bug') ? 'high' : 'medium',
  }));
}
