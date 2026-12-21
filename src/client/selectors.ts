import { isRunFinished, STEP_STATUSES } from '../shared/run-state.js';
import type { ProjectSnapshot, Run } from '../shared/types.js';

export const STATUS_OPTIONS = STEP_STATUSES;

export function latestRun(snapshot: ProjectSnapshot, pipelineId: string): Run | null {
  return snapshot.runs.find((run) => run.pipeline === pipelineId) ?? null;
}

export function latestRunsByPipeline(runs: Run[]): Map<string, Run> {
  const latest = new Map<string, Run>();
  for (const run of runs) {
    if (!latest.has(run.pipeline)) latest.set(run.pipeline, run);
  }
  return latest;
}

export function isRunActive(run: Run): boolean {
  return run.control !== 'cancelled' && Object.keys(run.steps).length > 0 && !isRunFinished(run);
}
