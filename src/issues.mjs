// Issue sources for the collect step: the GitHub REST API when a repo and token are set,
// otherwise the checked-in sample queue so the shift still has work to do offline.
import { readFileSync } from 'node:fs';

const SAMPLE_URL = new URL('../fixtures/sample-issues.json', import.meta.url);

export function normalizeIssue(raw) {
  return {
    number: Number(raw.number),
    title: String(raw.title ?? ''),
    body: String(raw.body ?? '').slice(0, 600),
    labels: (raw.labels ?? []).map((label) => (typeof label === 'string' ? label : label.name)).filter(Boolean),
    url: raw.html_url ?? raw.url ?? '',
  };
}

export async function fetchGithubIssues({ repo, token, fetchImpl = fetch, limit = 20 }) {
  const url = `https://api.github.com/repos/${repo}/issues?state=open&per_page=${limit}`;
  const res = await fetchImpl(url, {
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'User-Agent': 'night-shift-reporter',
    },
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const items = await res.json();
  return items.filter((item) => !item.pull_request).map(normalizeIssue);
}

export function loadSampleIssues(file = SAMPLE_URL) {
  return JSON.parse(readFileSync(file, 'utf8')).map(normalizeIssue);
}

export async function collectIssues({ repo, token, fetchImpl = fetch, sampleFile } = {}) {
  if (repo && token) {
    return { source: 'github', issues: await fetchGithubIssues({ repo, token, fetchImpl }) };
  }
  return { source: 'sample', issues: loadSampleIssues(sampleFile) };
}
