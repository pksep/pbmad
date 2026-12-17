import { isRecord } from '../shared/guards.js';
import type { ProjectSnapshot, Run, StepStatus } from '../shared/types.js';

export interface FileContent {
  path: string;
  text: string;
}

const STEP_STATUSES: readonly string[] = [
  'queued',
  'in_progress',
  'waiting',
  'success',
  'failure',
  'skipped',
  'cancelled',
];

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  let parsed: unknown = null;

  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }

  if (!response.ok) {
    const message = isRecord(parsed) && typeof parsed.error === 'string' ? parsed.error : `HTTP ${response.status}`;

    throw new Error(message);
  }

  return parsed;
}

export async function fetchState(): Promise<ProjectSnapshot> {
  const data = await readJson(await fetch('/api/state'));

  if (!isSnapshot(data)) {
    throw new Error('Некорректный ответ /api/state');
  }

  return data;
}

export async function fetchFile(path: string): Promise<FileContent> {
  const data = await readJson(await fetch(`/api/file?path=${encodeURIComponent(path)}`));

  if (!isRecord(data) || typeof data.path !== 'string' || typeof data.text !== 'string') {
    throw new Error('Некорректный ответ /api/file');
  }

  return { path: data.path, text: data.text };
}

export async function saveFile(path: string, text: string, clientId: string): Promise<void> {
  await readJson(
    await fetch('/api/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path, text, clientId }),
    }),
  );
}

export async function startRun(pipelineId: string): Promise<Run> {
  const data = await readJson(
    await fetch('/api/runs/start', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pipeline: pipelineId }),
    }),
  );

  return expectRun(data);
}

export async function updateStep(runId: string, stepId: string, status: StepStatus): Promise<Run> {
  const data = await readJson(
    await fetch('/api/runs/step', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId, step: stepId, status }),
    }),
  );

  return expectRun(data);
}

function expectRun(data: unknown): Run {
  if (!isRun(data)) {
    throw new Error('Некорректный ответ сервера запусков');
  }

  return data;
}

function isSnapshot(data: unknown): data is ProjectSnapshot {
  return (
    isRecord(data) &&
    typeof data.name === 'string' &&
    typeof data.root === 'string' &&
    typeof data.dir === 'string' &&
    Array.isArray(data.repos) &&
    Array.isArray(data.rules) &&
    Array.isArray(data.agents) &&
    Array.isArray(data.pipelines) &&
    Array.isArray(data.runs) &&
    Array.isArray(data.problems) &&
    data.pipelines.every(isPipeline) &&
    data.agents.every(isAgent) &&
    data.runs.every(isRun)
  );
}

function isPipeline(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.file === 'string' &&
    Array.isArray(value.steps) &&
    value.steps.every(isStep)
  );
}

function isStep(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    (value.type === 'agent' || value.type === 'gate') &&
    (value.agent === null || typeof value.agent === 'string') &&
    Array.isArray(value.needs) &&
    Array.isArray(value.skills) &&
    Array.isArray(value.matrix)
  );
}

function isAgent(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.role === 'string' &&
    typeof value.model === 'string' &&
    typeof value.file === 'string' &&
    Array.isArray(value.skills)
  );
}

function isRun(value: unknown): value is Run {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.pipeline === 'string' &&
    typeof value.status === 'string' &&
    STEP_STATUSES.includes(value.status) &&
    typeof value.startedAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    isRecord(value.steps)
  );
}
