import type { StepPatch, StepOptions } from './types.js';
import { randomUUID } from 'node:crypto';
import { closeSync, existsSync, openSync, readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { asString } from './values.js';
import { readJson, writeJson } from './files.js';
import { runtimeDir } from './layout.js';
import { loadProject, resolveAgentId } from './project.js';
import { canSaveStepResult, parseStepResult } from './step-result.js';
import {
  isRunControl, isRunFinished, isRunId, isStepStatus, MAX_ANSWER_LENGTH, pendingClarification, TERMINAL_STATUSES,
} from '../shared/run-state.js';
import { isRecord } from '../shared/guards.js';
import type { Pipeline, Run, RunControl, RunStatus, RunStepState, StepClarification, StepMessage, StepStatus } from '../shared/types.js';

const MAX_QUESTIONS = 10;
const MAX_QUESTION_LENGTH = 2000;
const MAX_MESSAGES_PER_STEP = 50;
const MAX_MESSAGE_LENGTH = 280;

function isStepMessage(value: unknown): value is StepMessage {
  return isRecord(value) && typeof value.agent === 'string' && typeof value.at === 'string'
    && Number.isFinite(Date.parse(value.at)) && typeof value.text === 'string'
    && value.text.trim().length > 0 && value.text.length <= MAX_MESSAGE_LENGTH;
}

function isTextList(value: unknown, limit: number): value is string[] {
  return Array.isArray(value) && value.length > 0 && value.length <= MAX_QUESTIONS
    && value.every(text => typeof text === 'string' && text.trim().length > 0 && text.length <= limit);
}

function isClarification(value: unknown): value is StepClarification {
  return isRecord(value) && typeof value.id === 'string' && isTextList(value.questions, MAX_QUESTION_LENGTH)
    && (value.answers === null
      || (isTextList(value.answers, MAX_ANSWER_LENGTH) && value.answers.length === value.questions.length));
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
  return runtimeDir(dir, 'runs');
}

export function runFile(dir: string, runId: string): string {
  if (!isRunId(runId)) throw new Error('Некорректный id запуска');
  return join(runsDir(dir), `${runId}.json`);
}

export function readRun(file: string): Run | null {
  const parsed = readJson(file);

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
  writeJson(runFile(dir, run.id), run);
}

export function createRun(dir: string, pipeline: Pipeline, requestedId?: string, artifactRoot?: string): Run {
  const now = new Date();

  if (requestedId !== undefined && !isRunId(requestedId)) {
    throw new Error('Идентификатор запуска может содержать только латиницу, цифры, точку, дефис и подчёркивание');
  }

  const base = requestedId ?? `${timestampId(now)}-${pipeline.id}`;
  let id = base;
  let counter = 2;

  while (existsSync(runFile(dir, id)) || existsSync(join(runtimeDir(dir, 'contexts'), 'run-' + id))
    || (artifactRoot && existsSync(join(artifactRoot, id)))) {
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
  if (patch.result !== undefined && !canSaveStepResult(patch.status)) {
    throw new Error('Результат можно сохранить со статусом success или failure');
  }
  const supplied = patch.result === undefined ? undefined : parseStepResult(patch.result);

  return mutateRun(dir, runId, (run, now) => {
    if (options.force !== true) {
      if (run.control === 'cancelled') throw new Error(`Запуск "${runId}" отменён`);
      if (run.control === 'paused') throw new Error(`Запуск "${runId}" на паузе. Снимите паузу или используйте --force`);
    }
    options.validate?.(run);

    const previous = Object.hasOwn(run.steps, stepId) ? run.steps[stepId] : undefined;
    if (supplied && !previous) throw new Error(`Шаг "${stepId}" не найден в запуске`);
    const state = previous ?? emptyStepState();
    if (pendingClarification(state)) throw new Error('Шаг ожидает ответа пользователя');
    if (patch.status !== 'queued' && patch.status !== 'cancelled') ensureNoPendingDependencies(dir, run, stepId);
    const agent = patch.agent !== undefined ? patch.agent : state.agent;
    const result = supplied ?? (patch.status === state.status && agent === state.agent ? state.result : undefined);
    const step: RunStepState = {
      status: patch.status,
      agent,
      note: patch.note !== undefined ? patch.note : state.note,
      startedAt: state.startedAt ?? (patch.status === 'in_progress' || patch.status === 'waiting' ? now : null),
      finishedAt: TERMINAL_STATUSES.includes(patch.status) ? now : null,
      matrix: patch.matrix ?? state.matrix,
      ...(result ? { result } : {}),
      ...(state.clarifications ? { clarifications: state.clarifications } : {}),
      ...(state.messages ? { messages: state.messages } : {}),
    };
    run.steps = { ...run.steps, [stepId]: step };
  });
}

export function addRunMessage(dir: string, runId: string, stepId: string, message: string): Run {
  const text = message.trim();
  if (!text || text.length > MAX_MESSAGE_LENGTH) {
    throw new Error(`Укажите реплику длиной от 1 до ${MAX_MESSAGE_LENGTH} символов`);
  }

  return mutateRun(dir, runId, (run, now) => {
    if (run.control !== 'active') throw new Error('Реплики доступны для активного запуска');
    const state = Object.hasOwn(run.steps, stepId) ? run.steps[stepId] : undefined;
    if (state?.status !== 'in_progress' && state?.status !== 'waiting') throw new Error('Шаг должен быть в работе или в ожидании');

    const snapshot = loadProject(dir, false);
    const step = snapshot.pipelines.find(pipeline => pipeline.id === run.pipeline)?.steps.find(item => item.id === stepId);
    const agent = resolveAgentId(snapshot.agents, state.agent ?? step?.agent ?? null);
    if (step?.type !== 'agent' || !agent || !snapshot.agents.some(profile => profile.id === agent)) {
      throw new Error(`У шага "${stepId}" нет профиля агента`);
    }

    state.messages = [...(state.messages ?? []).slice(-(MAX_MESSAGES_PER_STEP - 1)), { agent, text, at: now }];
  });
}

function ensureNoPendingDependencies(dir: string, run: Run, stepId: string): void {
  if (!Object.values(run.steps).some(pendingClarification)) return;

  const pipeline = loadProject(dir, false).pipelines.find(item => item.id === run.pipeline);
  const steps = new Map(pipeline?.steps.map(step => [step.id, step]));
  const seen = new Set([stepId]);
  const dependencies = [...(steps.get(stepId)?.needs ?? [])];
  for (const id of dependencies) {
    if (seen.has(id)) continue;
    seen.add(id);
    if (Object.hasOwn(run.steps, id) && pendingClarification(run.steps[id])) {
      throw new Error(`Шаг "${id}" ожидает ответа пользователя`);
    }
    dependencies.push(...(steps.get(id)?.needs ?? []));
  }
}

export function askRunQuestions(dir: string, runId: string, stepId: string, questions: string[]): StepClarification {
  if (!isTextList(questions, MAX_QUESTION_LENGTH)) {
    throw new Error(`Укажите от 1 до ${MAX_QUESTIONS} вопросов длиной до ${MAX_QUESTION_LENGTH} символов каждый`);
  }
  const clarification: StepClarification = { id: randomUUID(), questions: questions.map(text => text.trim()), answers: null };
  mutateRun(dir, runId, run => {
    if (run.control !== 'active') throw new Error('Запуск должен быть активен, чтобы задать вопросы');
    const snapshot = loadProject(dir, false);
    const step = snapshot.pipelines.find(pipeline => pipeline.id === run.pipeline)?.steps.find(item => item.id === stepId);
    const state = Object.hasOwn(run.steps, stepId) ? run.steps[stepId] : undefined;
    if (step?.type !== 'agent' || !state) throw new Error(`Шаг "${stepId}" не является шагом агента`);
    if (pendingClarification(state)) throw new Error('Шаг уже ожидает ответа пользователя. Используйте run answers.');
    if (state.status !== 'in_progress') throw new Error('Задать вопросы можно на шаге в работе');
    if (!snapshot.agents.some(agent => agent.id === (state.agent ?? step.agent))) {
      throw new Error(`У шага "${stepId}" нет профиля агента`);
    }
    state.status = 'waiting';
    state.clarifications = [...(state.clarifications ?? []), clarification];
  });
  return clarification;
}

export function answerRunQuestions(dir: string, runId: string, stepId: string, id: string, input: unknown): Run {
  if (!isTextList(input, MAX_ANSWER_LENGTH)) {
    throw new Error(`Ответьте на каждый вопрос. Максимальная длина ответа — ${MAX_ANSWER_LENGTH} символов`);
  }
  const answers = input.map(text => text.trim());
  return mutateRun(dir, runId, run => {
    if (run.control === 'cancelled') throw new Error('Запуск отменён');
    const state = Object.hasOwn(run.steps, stepId) ? run.steps[stepId] : undefined;
    const latest = state?.clarifications?.at(-1);
    if (!state || !latest || latest.id !== id) throw new Error('Эти вопросы больше не ожидают ответа');
    if (latest.answers?.every((text, index) => text === answers[index]) && latest.answers.length === answers.length) return;
    if (latest.answers !== null || state.status !== 'waiting') throw new Error('На эти вопросы уже ответили');
    if (answers.length !== latest.questions.length) throw new Error('Ответьте на каждый вопрос');

    latest.answers = answers;
    state.status = 'in_progress';
  });
}

export function setRunControl(dir: string, runId: string, control: RunControl): Run {
  return mutateRun(dir, runId, run => {
    if (run.control === 'cancelled') throw new Error(`Запуск "${runId}" уже отменён`);
    if (isRunFinished(run)) throw new Error(`Запуск "${runId}" уже завершён`);
    run.control = control;
  });
}

export function runLockFile(dir: string, runId: string): string {
  return runFile(dir, runId) + '.lock';
}

function mutateRun(dir: string, runId: string, apply: (run: Run, now: string) => void): Run {
  const file = runFile(dir, runId);
  const lockFile = runLockFile(dir, runId);
  let lock: number;
  try {
    lock = openSync(lockFile, 'wx');
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') throw new Error(`Запуск "${runId}" не найден`);
    if (code === 'EEXIST') throw new Error(`Запуск "${runId}" уже обновляется. Повторите команду.`);
    throw error;
  }

  try {
    const run = readRun(file);
    if (run === null) throw new Error(`Запуск "${runId}" не найден`);

    const now = new Date().toISOString();
    apply(run, now);
    run.updatedAt = now;
    run.status = deriveRunStatus(run);
    writeRun(dir, run);
    return run;
  } finally {
    closeSync(lock);
    unlinkSync(lockFile);
  }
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

  const status = isStepStatus(record.status) ? record.status : 'queued';
  const clarifications = Array.isArray(record.clarifications) ? record.clarifications.filter(isClarification) : [];
  const messages = Array.isArray(record.messages) ? record.messages.filter(isStepMessage).slice(-MAX_MESSAGES_PER_STEP) : [];
  let result;
  if (canSaveStepResult(status) && record.result !== undefined) {
    try {
      result = parseStepResult(record.result);
    } catch {
      // Keep reading journals that contain an unrecognized result.
    }
  }
  return {
    status,
    agent: asString(record.agent),
    note: asString(record.note) ?? '',
    startedAt: asString(record.startedAt),
    finishedAt: asString(record.finishedAt),
    matrix,
    ...(result ? { result } : {}),
    ...(clarifications.length ? { clarifications } : {}),
    ...(messages.length ? { messages } : {}),
  };
}

function timestampId(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');

  const day = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}`;
  const time = `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;

  return `${day}-${time}`;
}
