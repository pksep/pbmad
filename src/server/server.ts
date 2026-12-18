import { existsSync, watch, type FSWatcher } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { extname, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadProject, toRelativePath } from '../core/project.js';
import { createRun, isStepStatus, updateRunStep } from '../core/runs.js';
import { asString } from '../core/values.js';
import { isRecord } from '../shared/guards.js';
import type { ChangeEvent, StepStatus } from '../shared/types.js';

const MAX_BODY_BYTES = 5 * 1024 * 1024;
const HEARTBEAT_MS = 15000;
const ORIGIN_MEMORY_MS = 2000;
const PUBLIC_DIR = fileURLToPath(new URL('./public/', import.meta.url));

const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

export interface ServerOptions {
  dir: string;
  port: number;
  host?: string;
}

export interface ServerHandle {
  url: string;
  port: number;
  close: () => Promise<void>;
}

interface RequestContext {
  dir: string;
  clients: Set<ServerResponse>;
  recentOrigins: Map<string, string>;
  port: () => number;
}

export async function startServer(options: ServerOptions): Promise<ServerHandle> {
  const dir = resolve(options.dir);
  const host = options.host ?? '127.0.0.1';
  const clients = new Set<ServerResponse>();
  const recentOrigins = new Map<string, string>();

  const broadcast = (event: ChangeEvent): void => {
    const payload = `data: ${JSON.stringify(event)}\n\n`;

    for (const client of clients) {
      client.write(payload);
    }
  };

  const stopWatching = watchDirectory(dir, (path) => {
    const origin = recentOrigins.get(path) ?? null;

    recentOrigins.delete(path);
    broadcast({ path, origin });
  });

  const heartbeat = setInterval(() => {
    for (const client of clients) {
      client.write(': ping\n\n');
    }
  }, HEARTBEAT_MS);

  heartbeat.unref();

  const context: RequestContext = { dir, clients, recentOrigins, port: () => boundPort };

  const server = createServer((request, response) => {
    handleRequest(request, response, context).catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);

      if (!response.headersSent) {
        sendJson(response, 500, { error: message });
      } else {
        response.end();
      }
    });
  });

  let boundPort = await listen(server, options.port, host);

  return {
    url: `http://${host}:${boundPort}/`,
    port: boundPort,
    close: () =>
      new Promise<void>((resolveClose, rejectClose) => {
        clearInterval(heartbeat);
        stopWatching();

        for (const client of clients) {
          client.end();
        }

        server.closeAllConnections();
        server.close((error) => (error === undefined ? resolveClose() : rejectClose(error)));
      }),
  };
}

async function handleRequest(
  request: IncomingMessage,
  response: ServerResponse,
  context: RequestContext,
): Promise<void> {
  const url = new URL(request.url ?? '/', 'http://localhost');
  const method = request.method ?? 'GET';
  const path = url.pathname;

  if (method === 'GET' && path === '/api/state') {
    sendJson(response, 200, loadProject(context.dir));

    return;
  }

  if (method === 'GET' && path === '/api/file') {
    await handleReadFile(url.searchParams.get('path') ?? '', context, response);

    return;
  }

  if (method === 'PUT' && path === '/api/file') {
    if (!isAllowedOrigin(request, context.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    await handleWriteFile(request, context, response);

    return;
  }

  if (method === 'GET' && path === '/api/events') {
    openEventStream(request, response, context);

    return;
  }

  if (method === 'POST' && path === '/api/runs/start') {
    if (!isAllowedOrigin(request, context.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    await handleRunStart(request, context, response);

    return;
  }

  if (method === 'POST' && path === '/api/runs/step') {
    if (!isAllowedOrigin(request, context.port())) {
      sendJson(response, 403, { error: 'Запрос с чужого источника' });

      return;
    }

    await handleRunStep(request, context, response);

    return;
  }

  if (method === 'GET' || method === 'HEAD') {
    await serveStatic(path, response);

    return;
  }

  sendJson(response, 404, { error: 'Не найдено' });
}

async function handleReadFile(relativePath: string, context: RequestContext, response: ServerResponse): Promise<void> {
  const file = resolveInside(context.dir, relativePath);

  if (file === null || !existsSync(file)) {
    sendJson(response, 404, { error: 'Файл не найден' });

    return;
  }

  const text = await readFile(file, 'utf8');

  sendJson(response, 200, { path: toRelativePath(context.dir, file), text });
}

async function handleWriteFile(
  request: IncomingMessage,
  context: RequestContext,
  response: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(request);
  const relativePath = asString(body.path) ?? '';
  const text = typeof body.text === 'string' ? body.text : null;
  const clientId = asString(body.clientId);
  const file = resolveInside(context.dir, relativePath);

  if (file === null || text === null) {
    sendJson(response, 400, { error: 'Ожидаются path и text' });

    return;
  }

  if (!existsSync(file)) {
    sendJson(response, 404, { error: 'Файл не найден' });

    return;
  }

  await writeFile(file, text, 'utf8');

  const saved = toRelativePath(context.dir, file);

  if (clientId !== null) {
    context.recentOrigins.set(saved, clientId);

    const timer = setTimeout(() => {
      if (context.recentOrigins.get(saved) === clientId) {
        context.recentOrigins.delete(saved);
      }
    }, ORIGIN_MEMORY_MS);

    timer.unref();
  }

  sendJson(response, 200, { path: saved });
}

function openEventStream(request: IncomingMessage, response: ServerResponse, context: RequestContext): void {
  response.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  response.write(': connected\n\n');
  context.clients.add(response);

  request.on('close', () => {
    context.clients.delete(response);
  });
}

async function handleRunStart(
  request: IncomingMessage,
  context: RequestContext,
  response: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(request);
  const pipelineId = asString(body.pipeline);
  const snapshot = loadProject(context.dir);
  const pipeline = snapshot.pipelines.find((item) => item.id === pipelineId);

  if (pipeline === undefined) {
    sendJson(response, 404, { error: 'Пайплайн не найден' });

    return;
  }

  const run = createRun(context.dir, pipeline, asString(body.id) ?? undefined);

  sendJson(response, 201, run);
}

async function handleRunStep(
  request: IncomingMessage,
  context: RequestContext,
  response: ServerResponse,
): Promise<void> {
  const body = await readJsonBody(request);
  const runId = asString(body.runId);
  const stepId = asString(body.step);
  const status = body.status;

  if (runId === null || stepId === null || !isStepStatus(status)) {
    sendJson(response, 400, { error: 'Ожидаются runId, step и корректный status' });

    return;
  }

  try {
    const run = updateRunStep(context.dir, runId, stepId, {
      status,
      agent: asString(body.agent),
      note: asString(body.note) ?? undefined,
      matrix: parseMatrix(body.matrix),
    });

    sendJson(response, 200, run);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    sendJson(response, 404, { error: message });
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

      if (relativePath.endsWith('.tmp')) {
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
        return candidate;
      }
    }

    throw new Error(`Не удалось занять ни один порт из диапазона ${port}–${port + 19}`);
  })();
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
