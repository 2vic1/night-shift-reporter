// Builds the Omega runner for one night-shift cycle and persists every checkpoint to
// runs/checkpoint.json (atomic) plus runs/checkpoints.jsonl (history).
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentWorkflowRunner, OmegaRuntime, ProviderRegistry, ToolRegistry } from '@future-agi/omega-core';
import { reportAgentSpec, triageAgentSpec } from './agents.mjs';
import { buildWorkflow } from './workflow.mjs';
import { createTools } from './tools.mjs';
import { appendJsonLine, readJson } from './store.mjs';

export const checkpointFile = (dir) => join(dir, 'runs', 'checkpoint.json');

export function checkpointSaver(dir, clock = () => new Date()) {
  return (event) => {
    if (event.kind !== 'workflow.checkpointed') return;
    mkdirSync(join(dir, 'runs'), { recursive: true });
    const file = checkpointFile(dir);
    writeFileSync(`${file}.tmp`, JSON.stringify({ workflowRunId: event.workflowRunId, checkpoint: event.checkpoint }));
    renameSync(`${file}.tmp`, file);
    appendJsonLine(join(dir, 'runs', 'checkpoints.jsonl'), {
      at: clock().toISOString(),
      phase: event.checkpoint.phase,
      superstep: event.checkpoint.superstep,
      next: event.checkpoint.nextNodeIds,
    });
  };
}

export function readSavedCheckpoint(dir) {
  return readJson(checkpointFile(dir), null);
}

export function createRunner({ dir, model, ctx, onEvent = checkpointSaver(dir) }) {
  const tools = new ToolRegistry();
  for (const definition of createTools(ctx)) tools.register(definition);
  const runtime = new OmegaRuntime({ tools, providers: new ProviderRegistry().register(model) });
  return new AgentWorkflowRunner({
    runtime,
    agents: [triageAgentSpec(model), reportAgentSpec(model)],
    onEvent,
  });
}

export function runCycle({ dir, model, ctx, input, onEvent }) {
  const runner = createRunner({ dir, model, ctx, ...(onEvent ? { onEvent } : {}) });
  return runner.run(buildWorkflow(model), { input });
}

export function resumeCycle({ dir, model, ctx, onEvent }) {
  const saved = readSavedCheckpoint(dir);
  if (!saved) throw new Error('no checkpoint to resume');
  const runner = createRunner({ dir, model, ctx, ...(onEvent ? { onEvent } : {}) });
  return runner.resume(buildWorkflow(model), { input: saved.checkpoint.state.input }, { checkpoint: saved.checkpoint });
}
