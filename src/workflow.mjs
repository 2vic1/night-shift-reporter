// The night-shift workflow: collect -> triage -> draft a fix with Tirion -> check the SonarQube
// gate -> collect facts -> write the morning report. Each step is one Omega superstep, so the
// runner checkpoints after every one of them.
import { agentStep, defineWorkflow, inputStep, outputStep, toolStep } from '@future-agi/omega-core';
import { reportAgentSpec, reportInput, triageAgentSpec, triageInput } from './agents.mjs';

export function buildWorkflow(model) {
  return defineWorkflow({
    id: 'night-shift',
    name: 'Night Shift Reporter',
    steps: [
      inputStep(),
      toolStep('fetch_issues', 'fetch_issues', {
        arguments: { cycleId: '{{input.cycleId}}' },
      }),
      agentStep('triage', triageAgentSpec(model), {
        input: triageInput('{{nodes.fetch_issues.content.issuesJson}}'),
      }),
      toolStep('draft_fix', 'draft_fix', {
        arguments: {
          cycleId: '{{input.cycleId}}',
          triageJson: '{{nodes.triage.content}}',
        },
      }),
      toolStep('sonar_gate', 'sonar_gate', { arguments: {} }),
      toolStep('collect_facts', 'collect_facts', {
        arguments: {
          cycleId: '{{input.cycleId}}',
          startedAt: '{{input.startedAt}}',
          triageJson: '{{nodes.triage.content}}',
          draftIssue: '{{nodes.draft_fix.content.issue}}',
          draftTitle: '{{nodes.draft_fix.content.title}}',
          draftFile: '{{nodes.draft_fix.content.file}}',
          draftEngine: '{{nodes.draft_fix.content.engine}}',
          gateStatus: '{{nodes.sonar_gate.content.status}}',
          gateConditionsJson: '{{nodes.sonar_gate.content.conditionsJson}}',
          totalIssues: '{{nodes.fetch_issues.content.count}}',
        },
      }),
      agentStep('morning_report', reportAgentSpec(model), {
        input: reportInput('{{nodes.collect_facts.content.factsJson}}'),
      }),
      outputStep('final', { inputFrom: 'nodes.morning_report.content' }),
    ],
  }).workflow;
}
