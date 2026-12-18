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
