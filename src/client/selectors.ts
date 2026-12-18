import type { ProjectSnapshot, Run, StepStatus } from '../shared/types.js';

const TERMINAL_STATUSES: readonly StepStatus[] = ['success', 'failure', 'skipped', 'cancelled'];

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

export function isRunActive(run: Run): boolean {
  const finished = Object.values(run.steps).every((step) => TERMINAL_STATUSES.includes(step.status));

  return run.control !== 'cancelled' && !finished;
}
