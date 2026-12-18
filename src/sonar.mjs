// Reads the SonarQube Cloud quality gate of the project's main branch.
// The project is public, so the read-only API answers without a token.
export const SONAR_HOST = 'https://sonarcloud.io';

export function qualityGateUrl(projectKey, host = SONAR_HOST) {
  const url = new URL('/api/qualitygates/project_status', host);
  url.searchParams.set('projectKey', projectKey);
  return url.toString();
}

export function summarizeGate(payload) {
  const status = payload?.projectStatus?.status ?? 'NONE';
  const conditions = (payload?.projectStatus?.conditions ?? []).map((c) => ({
    metric: c.metricKey,
    status: c.status,
    actual: c.actualValue,
    threshold: c.errorThreshold,
  }));
  return { status, conditions };
}

export async function fetchQualityGate({ projectKey, host = SONAR_HOST, fetchImpl = fetch, token } = {}) {
  if (!projectKey) throw new Error('projectKey is required');
  const headers = { Accept: 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetchImpl(qualityGateUrl(projectKey, host), { headers });
  if (!res.ok) throw new Error(`SonarQube API answered ${res.status}`);
  return summarizeGate(await res.json());
}
