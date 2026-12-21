import { isRunFinished, STEP_STATUSES } from '../shared/run-state.js';
import type { Pipeline, ProjectSnapshot, Run } from '../shared/types.js';

export const STATUS_OPTIONS = STEP_STATUSES;

export function latestRun(snapshot: ProjectSnapshot, pipelineId: string): Run | null {
  return snapshot.runs.find((run) => run.pipeline === pipelineId) ?? null;
}

export function sidebarPipelines(snapshot: ProjectSnapshot): { pipeline: Pipeline; run: Run | undefined }[] {
  const latest = new Map<string, Run>();
  const lastCompletion = new Map<string, number>();
  for (const run of snapshot.runs) {
    if (!latest.has(run.pipeline)) latest.set(run.pipeline, run);

    if (run.control === 'cancelled' || isRunFinished(run)) {
      const completedAt = runCompletionTime(run);
      lastCompletion.set(run.pipeline, Math.max(lastCompletion.get(run.pipeline) ?? 0, completedAt));
    }
  }

  return snapshot.pipelines.map(pipeline => {
    const run = latest.get(pipeline.id);
    const active = run !== undefined && isRunActive(run);
    const time = active ? Date.parse(run.startedAt) || 0 : lastCompletion.get(pipeline.id) ?? 0;
    return { pipeline, run, active, time };
  }).sort((a, b) => Number(b.active) - Number(a.active) || b.time - a.time);
}

function runCompletionTime(run: Run): number {
  if (run.control === 'cancelled') return Date.parse(run.updatedAt) || 0;

  let finishedAt = 0;
  for (const step of Object.values(run.steps)) {
    finishedAt = Math.max(finishedAt, Date.parse(step.finishedAt ?? '') || 0);
  }
  return finishedAt || Date.parse(run.updatedAt) || 0;
}

export function isRunActive(run: Run): boolean {
  return run.control !== 'cancelled' && Object.keys(run.steps).length > 0 && !isRunFinished(run);
}
