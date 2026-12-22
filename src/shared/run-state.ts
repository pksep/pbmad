import type { Run, RunControl, RunStepState, StepClarification, StepStatus } from './types.js';

export const TERMINAL_STATUSES: readonly StepStatus[] = ['success', 'failure', 'skipped', 'cancelled'];
export const STEP_STATUSES: readonly StepStatus[] = ['queued', 'in_progress', 'waiting', ...TERMINAL_STATUSES];
const RUN_CONTROLS: readonly RunControl[] = ['active', 'paused', 'cancelled'];
export const MAX_ANSWER_LENGTH = 4000;

export function pendingClarification(step: RunStepState | undefined): StepClarification | undefined {
  const latest = step?.clarifications?.at(-1);
  return latest?.answers === null ? latest : undefined;
}

export function isRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9._-]+$/.test(value);
}

export function isStepStatus(value: unknown): value is StepStatus {
  return typeof value === 'string' && STEP_STATUSES.includes(value as StepStatus);
}

export function isRunControl(value: unknown): value is RunControl {
  return typeof value === 'string' && RUN_CONTROLS.includes(value as RunControl);
}

export function isRunFinished(run: Run): boolean {
  const steps = Object.values(run.steps);
  return steps.length > 0 && steps.every(step => TERMINAL_STATUSES.includes(step.status));
}
