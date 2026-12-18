import { isRecord } from '../shared/guards.js';
import type { FileKind, ProjectInfo, ProjectSnapshot, Run, StepStatus } from '../shared/types.js';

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

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const RUN_CONTROLS: readonly string[] = ['active', 'paused', 'cancelled'];

async function request(url: string, init?: RequestInit): Promise<unknown> {
  const response = await fetch(url, init);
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

export async function fetchProjects(): Promise<ProjectInfo[]> {
  const data = await request('/api/projects');

  if (!isRecord(data) || !Array.isArray(data.projects)) {
    throw new Error('Некорректный ответ /api/projects');
  }

  const projects: unknown[] = data.projects;

  if (!projects.every(isProjectInfo)) {
    throw new Error('Некорректный ответ /api/projects');
  }

  return projects;
}

export async function removeProject(projectId: string): Promise<ProjectInfo[]> {
  const data = await request('/api/projects/remove', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId }),
  });

  if (!isRecord(data) || !Array.isArray(data.projects)) {
    throw new Error('Некорректный ответ /api/projects/remove');
  }

  const projects: unknown[] = data.projects;

  if (!projects.every(isProjectInfo)) {
    throw new Error('Некорректный ответ /api/projects/remove');
  }

  return projects;
}

export async function fetchState(projectId: string): Promise<ProjectSnapshot> {
  const data = await request(`/api/state?project=${encodeURIComponent(projectId)}`);

  if (!isSnapshot(data)) {
    throw new Error('Некорректный ответ /api/state');
  }

  return data;
}

export async function fetchFile(projectId: string, path: string): Promise<FileContent> {
  const data = await request(`/api/file?project=${encodeURIComponent(projectId)}&path=${encodeURIComponent(path)}`);

  if (!isRecord(data) || typeof data.path !== 'string' || typeof data.text !== 'string') {
    throw new Error('Некорректный ответ /api/file');
  }

  return { path: data.path, text: data.text };
}

export async function saveFile(projectId: string, path: string, text: string, clientId: string): Promise<void> {
  await request('/api/file', {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId, path, text, clientId }),
  });
}

export async function createFile(projectId: string, kind: FileKind, name: string): Promise<FileContent> {
  const data = await request('/api/file/create', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId, kind, name }),
  });

  if (!isRecord(data) || typeof data.path !== 'string' || typeof data.text !== 'string') {
    throw new Error('Некорректный ответ /api/file/create');
  }

  return { path: data.path, text: data.text };
}

export async function deleteFile(projectId: string, path: string): Promise<void> {
  await request('/api/file/delete', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId, path }),
  });
}

export async function startRun(projectId: string, pipelineId: string): Promise<Run> {
  const data = await request('/api/runs/start', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId, pipeline: pipelineId }),
  });

  return expectRun(data);
}

export async function updateStep(projectId: string, runId: string, stepId: string, status: StepStatus): Promise<Run> {
  const data = await request('/api/runs/step', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId, runId, step: stepId, status }),
  });

  return expectRun(data);
}

export async function controlRun(
  projectId: string,
  runId: string,
  action: 'pause' | 'resume' | 'cancel',
): Promise<Run> {
  const data = await request('/api/runs/control', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({ project: projectId, runId, action }),
  });

  return expectRun(data);
}

function expectRun(data: unknown): Run {
  if (!isRun(data)) {
    throw new Error('Некорректный ответ сервера запусков');
  }

  return data;
}

function isProjectInfo(value: unknown): value is ProjectInfo {
  return (
    isRecord(value) &&
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.root === 'string' &&
    typeof value.dir === 'string'
  );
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
    typeof value.blocking === 'boolean' &&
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
    (STEP_STATUSES.includes(value.status) || value.status === 'paused') &&
    typeof value.control === 'string' &&
    RUN_CONTROLS.includes(value.control) &&
    typeof value.startedAt === 'string' &&
    typeof value.updatedAt === 'string' &&
    isRecord(value.steps)
  );
}
