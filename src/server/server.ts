import type { ServerOptions, ServerHandle, ProjectEntry, Hub } from './types.js';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, watch, type FSWatcher } from 'node:fs';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { homedir } from 'node:os';
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONFIG_DIR, findProjectDir, loadProject, projectName, toRelativePath } from '../core/project.js';
import { readJson, writeJson } from '../core/files.js';
import { refreshStepContext, startRunWithContext } from '../core/run-context.js';
import { answerRunQuestions, readRun, runFile, setRunControl, updateRunStep } from '../core/runs.js';
import { isRunId, isStepStatus } from '../shared/run-state.js';
import { asString } from '../core/values.js';
import { isEditableFile, isRecord } from '../shared/guards.js';
import type { ChangeEvent, FileKind, ProjectInfo, RunControl, StepStatus } from '../shared/types.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const HEARTBEAT_MS = 15000;
const ORIGIN_MEMORY_MS = 2000;
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));

const FILE_FOLDERS: Record<FileKind, string> = { rule: 'rules', pipeline: 'pipelines' };

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const IMAGE_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

export function defaultStateFile(): string {
  return join(homedir(), '.pbmad-hub', 'hub.json');
}

export function projectId(root: string): string {
  return createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 10);
}

export async function startServer(options: ServerOptions): Promise<ServerHandle> {
  const host = options.host ?? '127.0.0.1';
  const stateFile = options.stateFile === undefined ? defaultStateFile() : options.stateFile;
  const projects = new Map<string, ProjectEntry>();
  const clients = new Set<ServerResponse>();
  const recentOrigins = new Map<string, { clientId: string; timer: NodeJS.Timeout }>();
  let boundPort = options.port;
  let closePromise: Promise<void> | null = null;
  let resolveClosed: () => void = () => undefined;

  const closed = new Promise<void>((resolve) => {
    resolveClosed = resolve;
  });

  const broadcast = (event: ChangeEvent): void => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;

    for (const client of clients) {
      client.write(payload);
    }
  };

  const persist = (active: boolean): void => {
    if (stateFile === null) {
      return;
    }

    const data = {
      pid: active ? process.pid : null,
      port: boundPort,
      projects: [...projects.values()].map((entry) => entry.info.root),
    };

    writeJson(stateFile, data);
  };

  const register = (root: string): ProjectInfo => {
    const resolved = resolve(root);
    const dir = basename(resolved) === CONFIG_DIR && existsSync(resolved) ? resolved : findProjectDir(resolved);

    if (dir === null) {
      throw new Error(`Каталог ${CONFIG_DIR} не найден рядом с ${root}`);
    }

    const projectRoot = resolve(dir, '..');
    const id = projectId(projectRoot);
    const existing = projects.get(id);

    if (existing !== undefined) {
      return existing.info;
    }

    const entry: ProjectEntry = {
      info: { id, name: projectName(dir), root: projectRoot, dir },
      stopWatching: watchDirectory(dir, (path) => {
        const key = `${id}:${path}`;
        const origin = recentOrigins.get(key)?.clientId ?? null;

        recentOrigins.delete(key);
        broadcast({ project: id, path, origin });
      }),
    };

    projects.set(id, entry);
    persist(true);

    return entry.info;
  };

  const unregister = (id: string): boolean => {
    const entry = projects.get(id);

    if (entry === undefined) {
      return false;
    }

    entry.stopWatching();
    projects.delete(id);
    persist(true);

    return true;
  };

  for (const root of readStateRoots(stateFile)) {
    try {
      register(root);
    } catch {
      // Проект исчез с диска — не восстанавливаем его.
    }
  }

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      client.write(': ping\n\n');
    }
  }, HEARTBEAT_MS);

  heartbeat.unref();

  const close = (): Promise<void> => {
    closePromise ??= new Promise<void>((resolveClose, rejectClose) => {
      clearInterval(heartbeat);

      for (const entry of projects.values()) {
        entry.stopWatching();
      }

      for (const recent of recentOrigins.values()) {
        clearTimeout(recent.timer);
      }

      for (const client of clients) {
        client.end();
      }

      persist(false);
      server.close((error) => {
        resolveClosed();

        if (error === undefined) {
          resolveClose();
        } else {
          rejectClose(error);
        }
      });
      server.closeAllConnections();
    });

    return closePromise;
  };

  const hub: Hub = {
    projects,
    clients,
    recentOrigins,
    port: () => boundPort,
    register,
    unregister,
    persist,
    shutdown: () => {
      void close();
    },
  };

  const server = createServer((request, response) => {
    handleRequest(request, response, hub).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);

      if (!response.headersSent) {
        sendJson(response, 500, { error: message });
      } else {
        response.end();
      }
    });
  });

  boundPort = await listen(server, options.port, host);
  persist(true);

  return {
    url: `http://${host}:${boundPort}/`,
    port: boundPort,
    closed,
    projects: () => [...projects.values()].map((entry) => entry.info),
    register,
    close,
  };
}

async function handleRequest(request: IncomingMessage, response: ServerResponse, hub: Hub): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const method = request.method ?? 'GET';
  const path = url.pathname;

  if (method === 'GET' && path === '/api/hub') {
    sendJson(response, 200, { pbmad: true, pid: process.pid, port: hub.port(), projects: projectList(hub) });

    return;
  }

  if (method === 'GET' && path === '/api/projects') {
    sendJson(response, 200, { projects: projectList(hub) });

    return;
  }

  if (method === 'POST' && path === '/api/projects') {
    await handleProjectAdd(request, response, hub);

    return;
  }

  if (method === 'POST' && path === '/api/projects/remove') {
    await handleProjectRemove(request, response, hub);

    return;
  }

  if (method === 'POST' && path === '/api/hub/shutdown') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    sendJson(response, 202, { ok: true });
    hub.shutdown();

    return;
  }

  if (method === 'GET' && path === '/api/state') {
    const entry = requireProject(hub, url.searchParams.get('project'));

    if (entry === null) {
      sendJson(response, 404, { error: 'Проект не найден' });

      return;
    }

    const snapshot = loadProject(entry.info.dir);

    entry.info.name = snapshot.name;
    sendJson(response, 200, snapshot);

    return;
  }

  if (method === 'GET' && path === '/api/file') {
    const entry = requireProject(hub, url.searchParams.get('project'));

    if (entry === null) {
      sendJson(response, 404, { error: 'Проект не найден' });

      return;
    }

    await handleReadFile(entry, url.searchParams.get('path') ?? '', response);

    return;
  }

  if (method === 'GET' && path === '/api/asset') {
    const entry = requireProject(hub, url.searchParams.get('project'));
    const relativePath = (url.searchParams.get('path') ?? '').split('\\').join('/');
    const file = entry === null ? null : resolveInside(entry.info.dir, relativePath);
    const type = file === null ? undefined : IMAGE_TYPES[extname(file).toLowerCase()];

    if (entry === null || file === null || type === undefined || !relativePath.startsWith('agents/') || !existsSync(file)) {
      sendJson(response, 404, { error: 'Файл не найден' });

      return;
    }

    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
    response.end(await readFile(file));

    return;
  }

  if (method === 'PUT' && path === '/api/file') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    const body = await readJsonBody(request);
    const entry = requireProject(hub, asString(body.project));

    if (entry === null) {
      sendJson(response, 404, { error: 'Проект не найден' });

      return;
    }

    await handleWriteFile(entry, body, hub, response);

    return;
  }

  if (method === 'POST' && path === '/api/file/create') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    const body = await readJsonBody(request);
    const entry = requireProject(hub, asString(body.project));

    if (entry === null) {
      sendJson(response, 404, { error: 'Проект не найден' });

      return;
    }

    await handleFileCreate(entry, body, response);

    return;
  }

  if (method === 'POST' && path === '/api/file/delete') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    const body = await readJsonBody(request);
    const entry = requireProject(hub, asString(body.project));

    if (entry === null) {
      sendJson(response, 404, { error: 'Проект не найден' });

      return;
    }

    await handleFileDelete(entry, body, response);

    return;
  }

  if (method === 'GET' && path === '/api/events') {
    openEventStream(request, response, hub);

    return;
  }

  if (method === 'POST' && path === '/api/runs/start') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    await handleRunStart(request, response, hub);

    return;
  }

  if (method === 'POST' && path === '/api/runs/step') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    await handleRunStep(request, response, hub);

    return;
  }

  if (method === 'POST' && path === '/api/runs/answer') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });
      return;
    }

    const body = await readJsonBody(request);
    const entry = requireProject(hub, asString(body.project));
    const runId = asString(body.runId);
    const stepId = asString(body.step);
    const id = asString(body.id);
    if (!entry) {
      sendJson(response, 404, { error: 'Проект не найден' });
    } else if (!isRunId(runId) || !stepId || !id) {
      sendJson(response, 400, { error: 'Ожидаются runId, step и id вопросов' });
    } else {
      try {
        sendJson(response, 200, answerRunQuestions(entry.info.dir, runId, stepId, id, body.answers));
      } catch (error) {
        sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
      }
    }
    return;
  }

  if (method === 'POST' && path === '/api/runs/control') {
    if (!isAllowedOrigin(request, hub.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    const body = await readJsonBody(request);
    const entry = requireProject(hub, asString(body.project));

    if (entry === null) {
      sendJson(response, 404, { error: 'Проект не найден' });

      return;
    }

    const runId = asString(body.runId);
    const control = controlOf(asString(body.action));

    if (runId === null || control === null) {
      sendJson(response, 400, { error: 'Ожидаются runId и action (pause, resume, cancel)' });

      return;
    }

    try {
      sendJson(response, 200, setRunControl(entry.info.dir, runId, control));
    } catch (error) {
      sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
    }

    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    await serveStatic(path, response);

    return;
  }

  sendJson(response, 404, { error: 'Не найдено' });
}

async function handleProjectAdd(request: IncomingMessage, response: ServerResponse, hub: Hub): Promise<void> {
  if (!isAllowedOrigin(request, hub.port())) {
    sendJson(response, 403, { error: 'Запрос с чужого источника' });

    return;
  }

  const body = await readJsonBody(request);
  const root = asString(body.root);

  if (root === null) {
    sendJson(response, 400, { error: 'Ожидается root' });

    return;
  }

  try {
    const project = hub.register(root);

    sendJson(response, 201, { project, projects: projectList(hub) });
  } catch (error) {
    sendJson(response, 400, { error: error instanceof Error ? error.message : String(error) });
  }
}

async function handleProjectRemove(request: IncomingMessage, response: ServerResponse, hub: Hub): Promise<void> {
  if (!isAllowedOrigin(request, hub.port())) {
    sendJson(response, 403, { error: 'Запрос с чужого источника' });

    return;
  }

  const body = await readJsonBody(request);
  const id = asString(body.project);

  if (id === null || !hub.unregister(id)) {
    sendJson(response, 404, { error: 'Проект не найден' });

    return;
  }

  sendJson(response, 200, { projects: projectList(hub) });
}

async function handleReadFile(entry: ProjectEntry, relativePath: string, response: ServerResponse): Promise<void> {
  const file = resolveInside(entry.info.dir, relativePath);

  if (file === null || !existsSync(file)) {
    sendJson(response, 404, { error: 'Файл не найден' });

    return;
  }

  const text = await readFile(file, 'utf8');

  sendJson(response, 200, { path: toRelativePath(entry.info.dir, file), text });
}

async function handleWriteFile(
  entry: ProjectEntry,
  body: Record<string, unknown>,
  hub: Hub,
  response: ServerResponse,
): Promise<void> {
  const relativePath = asString(body.path) ?? '';
  const text = typeof body.text === 'string' ? body.text : null;
  const clientId = asString(body.clientId);
  const file = resolveInside(entry.info.dir, relativePath);

  if (file === null || text === null) {
    sendJson(response, 400, { error: 'Ожидаются path и text' });

    return;
  }

  if (!existsSync(file)) {
    sendJson(response, 404, { error: 'Файл не найден' });

    return;
  }

  await writeFile(file, text, 'utf8');

  const saved = toRelativePath(entry.info.dir, file);

  if (clientId !== null) {
    const key = `${entry.info.id}:${saved}`;
    const previous = hub.recentOrigins.get(key);

    if (previous !== undefined) {
      clearTimeout(previous.timer);
    }

    const timer = setTimeout(() => {
      if (hub.recentOrigins.get(key)?.clientId === clientId) {
        hub.recentOrigins.delete(key);
      }
    }, ORIGIN_MEMORY_MS);

    timer.unref();
    hub.recentOrigins.set(key, { clientId, timer });
  }

  sendJson(response, 200, { path: saved });
}

function openEventStream(request: IncomingMessage, response: ServerResponse, hub: Hub): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.write(': connected\n\n');
  hub.clients.add(response);

  request.on('close', () => {
    hub.clients.delete(response);
  });
}

async function handleRunStart(request: IncomingMessage, response: ServerResponse, hub: Hub): Promise<void> {
  const body = await readJsonBody(request);
  const entry = requireProject(hub, asString(body.project));

  if (entry === null) {
    sendJson(response, 404, { error: 'Проект не найден' });

    return;
  }

  const snapshot = loadProject(entry.info.dir);
  const pipeline = snapshot.pipelines.find((item) => item.id === asString(body.pipeline));

  if (pipeline === undefined) {
    sendJson(response, 404, { error: 'Пайплайн не найден' });

    return;
  }

  const { run } = startRunWithContext(snapshot, pipeline, asString(body.id) ?? undefined, {
    handoff: body.handoff !== false,
    eagerContexts: body.eagerContexts === true,
  });

  sendJson(response, 201, run);
}

async function handleFileCreate(
  entry: ProjectEntry,
  body: Record<string, unknown>,
  response: ServerResponse,
): Promise<void> {
  const kind = parseFileKind(body.kind);
  const name = asString(body.name);

  if (kind === null || name === null) {
    sendJson(response, 400, { error: 'Ожидаются kind и name' });

    return;
  }

  const slug = slugify(name);

  if (slug.length === 0) {
    sendJson(response, 400, { error: 'Из названия не получилось имя файла' });

    return;
  }

  const relativePath = `${FILE_FOLDERS[kind]}/${slug}.md`;
  const file = resolveInside(entry.info.dir, relativePath);

  if (file === null) {
    sendJson(response, 400, { error: 'Некорректный путь' });

    return;
  }

  if (existsSync(file)) {
    sendJson(response, 409, { error: 'Файл уже существует' });

    return;
  }

  const text = fileTemplate(kind, name, slug);

  mkdirSync(dirname(file), { recursive: true });
  await writeFile(file, text, 'utf8');
  sendJson(response, 201, { path: relativePath, text });
}

function controlOf(action: string | null): RunControl | null {
  if (action === 'pause') {
    return 'paused';
  }

  if (action === 'resume') {
    return 'active';
  }

  return action === 'cancel' ? 'cancelled' : null;
}

async function handleFileDelete(
  entry: ProjectEntry,
  body: Record<string, unknown>,
  response: ServerResponse,
): Promise<void> {
  const relativePath = (asString(body.path) ?? '').split('\\').join('/');
  const file = resolveInside(entry.info.dir, relativePath);

  if (file === null || !isEditableFile(relativePath) || !existsSync(file)) {
    sendJson(response, 404, { error: 'Файл не найден' });

    return;
  }

  await unlink(file);
  sendJson(response, 200, { path: relativePath });
}

function parseFileKind(value: unknown): FileKind | null {
  return value === 'rule' || value === 'pipeline' ? value : null;
}

function slugify(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}._-]/gu, '')
    .slice(0, 80);
}

function fileTemplate(kind: FileKind, name: string, slug: string): string {
  if (kind === 'rule') {
    return ['---', `title: ${JSON.stringify(name)}`, 'scope: project', '---', '', `# ${name}`, ''].join('\n');
  }

  return [
    '---',
    `id: ${slug}`,
    `name: ${JSON.stringify(name)}`,
    'description: ""',
    'when: ""',
    'rules: []',
    'steps: []',
    '# Пример шага:',
    '#   - id: build',
    '#     name: Сборка',
    '#     agent: frontend-dev',
    '---',
    '',
    `# ${name}`,
    '',
    'Для каждого шага добавьте секцию `## <id шага>` с инструкцией.',
    '',
  ].join('\n');
}

async function handleRunStep(request: IncomingMessage, response: ServerResponse, hub: Hub): Promise<void> {
  const body = await readJsonBody(request);
  const entry = requireProject(hub, asString(body.project));
  const runId = asString(body.runId);
  const stepId = asString(body.step);
  const status = body.status;

  if (entry === null) {
    sendJson(response, 404, { error: 'Проект не найден' });

    return;
  }

  if (!isRunId(runId) || stepId === null || !isStepStatus(status)) {
    sendJson(response, 400, { error: 'Ожидаются runId, step и корректный status' });

    return;
  }

  const force = body.force === true;
  const existing = readRun(runFile(entry.info.dir, runId));

  if (existing === null) {
    sendJson(response, 404, { error: `Запуск "${runId}" не найден` });

    return;
  }

  if (!force && existing.control !== 'active') {
    sendJson(response, 409, { error: existing.control === 'paused' ? 'Запуск на паузе' : 'Запуск отменён' });

    return;
  }

  try {
    const run = updateRunStep(entry.info.dir, runId, stepId, {
      status,
      agent: body.agent === null ? null : asString(body.agent) ?? undefined,
      note: asString(body.note) ?? undefined,
      matrix: parseMatrix(body.matrix),
      result: body.result,
    }, { force });

    if (status === 'in_progress') refreshStepContext(entry.info.dir, run, stepId);
    sendJson(response, 200, run);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    sendJson(response, 400, { error: message });
  }
}

async function serveStatic(path: string, response: ServerResponse): Promise<void> {
  const name = path === '/' ? 'index.html' : path.startsWith('/assets/') ? path.slice('/assets/'.length) : null;
  const file = name === null ? null : resolveInside(PUBLIC_DIR, name);

  if (file === null) {
    sendJson(response, 404, { error: 'Не найдено' });

    return;
  }

  try {
    const content = await readFile(file);

    response.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    response.end(content);
  } catch {
    sendJson(response, 404, { error: 'Не найдено' });
  }
}

function watchDirectory(dir: string, onChange: (path: string) => void): () => void {
  const pending = new Map<string, NodeJS.Timeout>();

  let watcher: FSWatcher;

  try {
    watcher = watch(dir, { recursive: true }, (_event, filename) => {
      if (filename === null || filename === undefined) {
        return;
      }

      const relativePath = String(filename).split(sep).join('/');

      const topLevel = relativePath.split('/', 1)[0];
      if (relativePath.endsWith('.tmp') || relativePath.endsWith('.json.lock')
        || topLevel === 'artifacts' || topLevel === 'contexts' || topLevel === 'state') {
        return;
      }

      const timer = pending.get(relativePath);

      if (timer !== undefined) {
        clearTimeout(timer);
      }

      pending.set(
        relativePath,
        setTimeout(() => {
          pending.delete(relativePath);
          onChange(relativePath);
        }, 150),
      );
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    console.warn(`Не удалось включить наблюдение за ${dir}: ${message}. Обновления придётся перезапрашивать вручную.`);

    return () => undefined;
  }

  watcher.on('error', () => undefined);

  return () => {
    watcher.close();

    for (const timer of pending.values()) {
      clearTimeout(timer);
    }
  };
}

function listen(server: Server, port: number, host: string): Promise<number> {
  const tryPort = (candidate: number): Promise<boolean> =>
    new Promise<boolean>((resolveAttempt, rejectAttempt) => {
      const onError = (error: NodeJS.ErrnoException): void => {
        cleanup();

        if (error.code === 'EADDRINUSE') {
          resolveAttempt(false);
        } else {
          rejectAttempt(error);
        }
      };

      const onListening = (): void => {
        cleanup();
        resolveAttempt(true);
      };

      const cleanup = (): void => {
        server.off('error', onError);
        server.off('listening', onListening);
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(candidate, host);
    });

  return (async (): Promise<number> => {
    for (let offset = 0; offset < 20; offset += 1) {
      const candidate = port + offset;

      if (await tryPort(candidate)) {
        const address = server.address();

        return typeof address === 'object' && address !== null ? address.port : candidate;
      }
    }

    throw new Error(`Не удалось занять ни один порт из диапазона ${port}–${port + 19}`);
  })();
}

function projectList(hub: Hub): ProjectInfo[] {
  return [...hub.projects.values()].map((entry) => entry.info);
}

function requireProject(hub: Hub, id: string | null): ProjectEntry | null {
  if (id !== null) {
    return hub.projects.get(id) ?? null;
  }

  const only = hub.projects.size === 1 ? [...hub.projects.values()][0] : undefined;

  return only ?? null;
}

function readStateRoots(stateFile: string | null): string[] {
  const parsed = stateFile === null ? undefined : readJson(stateFile);
  return isRecord(parsed) && Array.isArray(parsed.projects)
    ? parsed.projects.filter((item): item is string => typeof item === 'string') : [];
}

function resolveInside(dir: string, relativePath: string): string | null {
  const root = resolve(dir);
  const target = resolve(root, normalize(relativePath));

  if (target !== root && !target.startsWith(root + sep)) {
    return null;
  }

  return target;
}

function isAllowedOrigin(request: IncomingMessage, port: number): boolean {
  const origin = request.headers.origin;

  if (origin === undefined) {
    return true;
  }

  return origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`;
}

function parseMatrix(value: unknown): Record<string, StepStatus> | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const matrix: Record<string, StepStatus> = {};

  for (const [key, status] of Object.entries(value)) {
    if (isStepStatus(status)) {
      matrix[key] = status;
    }
  }

  return matrix;
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    const buffer = chunk as Buffer;

    size += buffer.length;

    if (size > MAX_BODY_BYTES) {
      throw new Error('Слишком большой запрос');
    }

    chunks.push(buffer);
  }

  const text = Buffer.concat(chunks).toString('utf8');

  if (text.trim().length === 0) {
    return {};
  }

  const parsed: unknown = JSON.parse(text);

  if (!isRecord(parsed)) {
    throw new Error('Ожидался JSON-объект');
  }

  return parsed;
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  response.end(JSON.stringify(payload));
}
