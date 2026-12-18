import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { startServer } from '../src/server/server.js';
import { isRecord } from '../src/shared/guards.js';

const JSON_HEADERS = { 'Content-Type': 'application/json' };

function createProject(name: string): string {
  const root = mkdtempSync(join(tmpdir(), `pbmad-hub-${name}-`));
  const dir = join(root, '.pbmad');

  mkdirSync(join(dir, 'agents'), { recursive: true });
  mkdirSync(join(dir, 'pipelines'), { recursive: true });
  writeFileSync(join(dir, 'project.json'), JSON.stringify({ name }), 'utf8');
  writeFileSync(join(dir, 'agents', 'dev.md'), '---\nid: dev\nname: Разработчик\n---\n', 'utf8');
  writeFileSync(
    join(dir, 'pipelines', 'demo.md'),
    ['---', 'id: demo', 'steps:', '  - id: build', '    agent: dev', '---', '', '## build', '', 'Собери.', ''].join('\n'),
    'utf8',
  );

  return root;
}

function createStateFile(): string {
  return join(mkdtempSync(join(tmpdir(), 'pbmad-state-')), 'hub.json');
}

async function call(url: string, init?: RequestInit): Promise<{ status: number; data: unknown }> {
  const response = await fetch(url, init);
  const data: unknown = await response.json();

  return { status: response.status, data };
}

function projectId(data: unknown): string {
  assert.ok(isRecord(data) && isRecord(data.project) && typeof data.project.id === 'string');

  return data.project.id;
}

test('хаб обслуживает несколько проектов и не выходит за каталог проекта', async () => {
  const first = createProject('first');
  const second = createProject('second');
  const handle = await startServer({ port: 0, stateFile: createStateFile() });

  try {
    assert.equal(handle.projects().length, 0);

    const added = await call(`${handle.url}api/projects`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ root: first }),
    });

    assert.equal(added.status, 201);

    const firstId = projectId(added.data);

    await call(`${handle.url}api/projects`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ root: second }),
    });

    assert.equal(handle.projects().length, 2);

    const state = await call(`${handle.url}api/state?project=${firstId}`);

    assert.equal(state.status, 200);
    assert.ok(isRecord(state.data) && state.data.name === 'first');

    const file = await call(`${handle.url}api/file?project=${firstId}&path=pipelines/demo.md`);

    assert.equal(file.status, 200);
    assert.ok(isRecord(file.data) && typeof file.data.text === 'string' && file.data.text.includes('id: demo'));

    const outside = await call(`${handle.url}api/file?project=${firstId}&path=${encodeURIComponent('../../outside.md')}`);

    assert.equal(outside.status, 404);

    const missing = await call(`${handle.url}api/state?project=nosuch`);

    assert.equal(missing.status, 404);

    const removed = await call(`${handle.url}api/projects/remove`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ project: firstId }),
    });

    assert.equal(removed.status, 200);
    assert.equal(handle.projects().length, 1);
    assert.equal(handle.projects()[0]?.name, 'second');
  } finally {
    await handle.close();
  }
});

test('проекты восстанавливаются из файла состояния', async () => {
  const root = createProject('restored');
  const stateFile = createStateFile();
  const first = await startServer({ port: 0, stateFile });

  first.register(root);
  await first.close();

  const second = await startServer({ port: 0, stateFile });

  try {
    assert.equal(second.projects().length, 1);
    assert.equal(second.projects()[0]?.name, 'restored');
  } finally {
    await second.close();
  }
});

test('остановка через эндпоинт закрывает сервер', async () => {
  const handle = await startServer({ port: 0, stateFile: null });

  await fetch(`${handle.url}api/hub/shutdown`, { method: 'POST' });
  await handle.closed;
  await handle.close();
});
