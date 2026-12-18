import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { asString } from './values.js';
import { isRecord } from '../shared/guards.js';
import type { Pipeline, Run, RunControl, RunStatus, RunStepState, StepStatus } from '../shared/types.js';

export const STEP_STATUSES: readonly StepStatus[] = [
  'queued',
  'in_progress',
  'waiting',
  'success',
  'failure',
  'skipped',
  'cancelled',
];

const TERMINAL_STATUSES: readonly StepStatus[] = ['success', 'failure', 'skipped', 'cancelled'];

const SAFE_ID_PATTERN = /^[A-Za-z0-9._-]+$/;

const RUN_CONTROLS: readonly RunControl[] = ['active', 'paused', 'cancelled'];

export interface StepPatch {
  status: StepStatus;
  agent?: string | null;
  note?: string;
  matrix?: Record<string, StepStatus>;
}

export interface StepOptions {
  force?: boolean;
}

export function isStepStatus(value: unknown): value is StepStatus {
  return typeof value === 'string' && STEP_STATUSES.includes(value as StepStatus);
}

export function isRunControl(value: unknown): value is RunControl {
  return typeof value === 'string' && RUN_CONTROLS.includes(value as RunControl);
}

export function isRunFinished(run: Run): boolean {
  const statuses = Object.values(run.steps).map((step) => step.status);

  return statuses.length > 0 && statuses.every((status) => TERMINAL_STATUSES.includes(status));
}

export function emptyStepState(): RunStepState {
  return { status: 'queued', agent: null, note: '', startedAt: null, finishedAt: null, matrix: {} };
}

export function deriveRunStatus(run: Run): RunStatus {
  if (run.control === 'cancelled') {
    return 'cancelled';
  }

  const statuses = Object.values(run.steps).map((step) => step.status);

  if (statuses.length === 0) {
    return run.control === 'paused' ? 'paused' : 'queued';
  }

  if (statuses.includes('failure')) {
    return 'failure';
  }

  if (statuses.every((status) => TERMINAL_STATUSES.includes(status))) {
    if (statuses.includes('success')) {
      return 'success';
    }

    return statuses.includes('cancelled') ? 'cancelled' : 'skipped';
  }

  if (run.control === 'paused') {
    return 'paused';
  }

  if (statuses.includes('in_progress')) {
    return 'in_progress';
  }

  if (statuses.includes('waiting')) {
    return 'waiting';
  }

  return 'queued';
}

export function runsDir(dir: string): string {
  return join(dir, 'runs');
}

export function runFile(dir: string, runId: string): string {
  return join(runsDir(dir), `${runId}.json`);
}

export function readRun(file: string): Run | null {
  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }

  if (!isRecord(parsed)) {
    return null;
  }

  const id = asString(parsed.id);
  const pipeline = asString(parsed.pipeline);

  if (id === null || pipeline === null) {
    return null;
  }

  const steps: Record<string, RunStepState> = {};

  if (isRecord(parsed.steps)) {
    for (const [key, value] of Object.entries(parsed.steps)) {
      steps[key] = parseStepState(value);
    }
  }

  const now = new Date().toISOString();

  const run: Run = {
    id,
    pipeline,
    status: 'queued',
    control: isRunControl(parsed.control) ? parsed.control : 'active',
    startedAt: asString(parsed.startedAt) ?? now,
    updatedAt: asString(parsed.updatedAt) ?? now,
    steps,
  };

  run.status = deriveRunStatus(run);

  return run;
}

export function listRuns(dir: string): Run[] {
  const folder = runsDir(dir);

  if (!existsSync(folder)) {
    return [];
  }

  const runs: Run[] = [];

  for (const entry of readdirSync(folder)) {
    if (!entry.endsWith('.json')) {
      continue;
    }

    const run = readRun(join(folder, entry));

    if (run !== null) {
      runs.push(run);
    }
  }

  return runs.sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));
}

export function writeRun(dir: string, run: Run): void {
  const folder = runsDir(dir);

  mkdirSync(folder, { recursive: true });

  const file = join(folder, `${run.id}.json`);
  const temporary = `${file}.tmp`;

  writeFileSync(temporary, `${JSON.stringify(run, null, 2)}\n`, 'utf8');
  renameSync(temporary, file);
}

export function createRun(dir: string, pipeline: Pipeline, requestedId?: string): Run {
  const now = new Date();

  if (requestedId !== undefined && !SAFE_ID_PATTERN.test(requestedId)) {
    throw new Error('Идентификатор запуска может содержать только латиницу, цифры, точку, дефис и подчёркивание');
  }

  const base = requestedId ?? `${timestampId(now)}-${pipeline.id}`;
  let id = base;
  let counter = 2;

  while (existsSync(runFile(dir, id))) {
    id = `${base}-${counter}`;
    counter += 1;
  }

  const steps: Record<string, RunStepState> = {};

  for (const step of pipeline.steps) {
    steps[step.id] = emptyStepState();
  }

  const run: Run = {
    id,
    pipeline: pipeline.id,
    status: 'queued',
    control: 'active',
    startedAt: now.toISOString(),
    updatedAt: now.toISOString(),
    steps,
  };

  writeRun(dir, run);

  return run;
}

export function updateRunStep(
  dir: string,
  runId: string,
  stepId: string,
  patch: StepPatch,
  options: StepOptions = {},
): Run {
  const run = readRun(runFile(dir, runId));

  if (run === null) {
    throw new Error(`Запуск "${runId}" не найден`);
  }

  if (options.force !== true) {
    if (run.control === 'cancelled') {
      throw new Error(`Запуск "${runId}" отменён`);
    }

    if (run.control === 'paused') {
      throw new Error(`Запуск "${runId}" на паузе. Снимите паузу или используйте --force`);
    }
  }

  const previous = run.steps[stepId] ?? emptyStepState();
  const now = new Date().toISOString();

  run.steps[stepId] = {
    status: patch.status,
    agent: patch.agent !== undefined ? patch.agent : previous.agent,
    note: patch.note !== undefined ? patch.note : previous.note,
    startedAt: previous.startedAt ?? (patch.status === 'in_progress' || patch.status === 'waiting' ? now : null),
    finishedAt: TERMINAL_STATUSES.includes(patch.status) ? now : null,
    matrix: patch.matrix ?? previous.matrix,
  };

  run.updatedAt = now;
  run.status = deriveRunStatus(run);

  writeRun(dir, run);

  return run;
}

export function setRunControl(dir: string, runId: string, control: RunControl): Run {
  const run = readRun(runFile(dir, runId));

  if (run === null) {
    throw new Error(`Запуск "${runId}" не найден`);
  }

  if (run.control === 'cancelled') {
    throw new Error(`Запуск "${runId}" уже отменён`);
  }

  if (isRunFinished(run)) {
    throw new Error(`Запуск "${runId}" уже завершён`);
  }

  run.control = control;
  run.updatedAt = new Date().toISOString();
  run.status = deriveRunStatus(run);

  writeRun(dir, run);

  return run;
}

function parseStepState(value: unknown): RunStepState {
  const record = isRecord(value) ? value : {};
  const matrix: Record<string, StepStatus> = {};

  if (isRecord(record.matrix)) {
    for (const [key, status] of Object.entries(record.matrix)) {
      if (isStepStatus(status)) {
        matrix[key] = status;
      }
    }
  }

  return {
    status: isStepStatus(record.status) ? record.status : 'queued',
    agent: asString(record.agent),
    note: asString(record.note) ?? '',
    startedAt: asString(record.startedAt),
    finishedAt: asString(record.finishedAt),
    matrix,
  };
}

function timestampId(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');

  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

  return `${day}-${time}`;
}
