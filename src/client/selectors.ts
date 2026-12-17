import type { ProjectSnapshot, Run, StepStatus } from '../shared/types.js';

export const STATUS_OPTIONS: readonly StepStatus[] = [
  'queued',
  'in_progress',
  'waiting',
  'success',
  'failure',
  'skipped',
  'cancelled',
];

export function latestRun(snapshot: ProjectSnapshot, pipelineId: string): Run | null {
  return snapshot.runs.find((run) => run.pipeline === pipelineId) ?? null;
}

export function countByStatus(run: Run): Record<StepStatus, number> {
  const counts: Record<StepStatus, number> = {
    queued: 0,
    in_progress: 0,
    waiting: 0,
    success: 0,
    failure: 0,
    skipped: 0,
    cancelled: 0,
  };

  for (const step of Object.values(run.steps)) {
    counts[step.status] += 1;
  }

  return counts;
}
