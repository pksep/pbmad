import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'bun:test';

import { startServer } from '../src/server/server.js';
import { addRunMessage, askRunQuestions, readRun, runFile, updateRunStep } from '../src/core/runs.js';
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

function idsOf(data: unknown, key: 'rules' | 'pipelines'): string[] {
  if (!isRecord(data) || !Array.isArray(data[key])) {
    return [];
  }

  return data[key].filter(isRecord).map((item) => (typeof item.id === 'string' ? item.id : ''));
}

test('вопросы блокируют шаг, пока браузер не сохранит все ответы', async () => {
  const root = createProject('questions');
  const dir = join(root, '.pbmad');
  const handle = await startServer({ port: 0, stateFile: null });
  try {
    const project = handle.register(root).id;
    const runId = 'clarify';
    const step = 'build';
    const post = (name: string, body: Record<string, unknown>) => call(`${handle.url}api/runs/${name}`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ project, runId, step, ...body }),
    });
    const read = () => readRun(runFile(dir, runId));
    assert.equal((await post('start', { pipeline: 'demo', id: runId })).status, 201);
    assert.equal((await post('step', { status: 'in_progress' })).status, 200);
    const { id } = askRunQuestions(dir, runId, step, ['Какой вариант?', 'Для какой роли?']);
    assert.equal(read()?.status, 'waiting');
    assert.throws(() => updateRunStep(dir, runId, step, { status: 'success' }, { force: true }), /ожидает ответа/);
    assert.equal((await post('answer', { id, answers: ['Второй'] })).status, 400);
    assert.equal((await post('answer', { id, answers: ['Второй', '  '] })).status, 400);
    assert.equal(read()?.steps.build?.clarifications?.[0]?.answers, null);

    await post('control', { action: 'pause' });
    const answers = ['Второй', 'Администратор'];
    assert.equal((await post('answer', { id, answers })).status, 200);
    assert.equal(read()?.status, 'paused');
    assert.deepEqual(read()?.steps.build?.clarifications?.[0]?.answers, answers);
    assert.equal((await post('answer', { id, answers })).status, 200);
    assert.equal((await post('answer', { id, answers: ['Первый', 'Администратор'] })).status, 400);
    await post('control', { action: 'resume' });
    assert.equal(read()?.status, 'in_progress');

    const next = askRunQuestions(dir, runId, step, ['Какой период?']);
    assert.equal((await post('answer', { id, answers })).status, 400);
    assert.equal((await post('answer', { id: next.id, answers: ['Неделя'] })).status, 200);
    assert.equal((await post('step', { status: 'success' })).status, 200);
    assert.equal(read()?.steps.build?.clarifications?.length, 2);
  } finally {
    await handle.close();
  }
});

test('реплика агента доступна через API и остаётся после завершения шага', async () => {
  const root = createProject('speech');
  const dir = join(root, '.pbmad');
  const handle = await startServer({ port: 0, stateFile: null });
  try {
    const project = handle.register(root).id;
    const runId = 'speech';
    const started = await call(`${handle.url}api/runs/start`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ project, pipeline: 'demo', id: runId }),
    });
    assert.equal(started.status, 201);
    assert.throws(() => addRunMessage(dir, runId, 'build', 'Начинаю разбор'), /Шаг должен быть/);
    updateRunStep(dir, runId, 'build', { status: 'in_progress' });
    assert.throws(() => addRunMessage(dir, runId, 'build', ' '.repeat(2)), /от 1 до 280/);
    addRunMessage(dir, runId, 'build', '  Причину нашёл, проверяю решение.  ');
    updateRunStep(dir, runId, 'build', { status: 'success', result: { summary: 'Готово' } });

    const state = await call(`${handle.url}api/state?project=${project}`);
    const saved = readRun(runFile(dir, runId))?.steps.build?.messages;
    assert.equal(state.status, 200);
    assert.ok(isRecord(state.data) && Array.isArray(state.data.runs));
    assert.deepEqual(state.data.runs[0]?.steps?.build?.messages, saved);
    assert.equal(saved?.[0]?.text, 'Причину нашёл, проверяю решение.');
    assert.equal(saved?.[0]?.agent, 'dev');
  } finally {
    await handle.close();
  }
});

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

test('веб-запуск собирает контекст при активации шага или по явному запросу на старте', async () => {
  const root = createProject('context');
  const handle = await startServer({ port: 0, stateFile: null });

  try {
    const project = handle.register(root).id;
    const post = (name: string, body: Record<string, unknown>) => call(`${handle.url}api/runs/${name}`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ project, ...body }),
    });
    const started = await post('start', { pipeline: 'demo', id: 'check' });
    assert.equal(started.status, 201);
    const path = join(root, '.pbmad', 'contexts', 'run-check', 'step-build.md');
    assert.equal(existsSync(path), false);

    assert.equal((await post('start', { pipeline: 'demo', id: 'preview', eagerContexts: true })).status, 201);
    const preview = join(root, '.pbmad', 'contexts', 'run-preview', 'step-build.md');
    assert.match(readFileSync(preview, 'utf8'), /Собери\./);

    writeFileSync(join(root, '.pbmad', 'agents', 'dev.md'), '---\nid: dev\n---\nПроверь сборку.\n', 'utf8');
    const active = await post('step', { runId: 'check', step: 'build', status: 'in_progress' });
    assert.equal(active.status, 200);
    assert.match(readFileSync(path, 'utf8'), /Проверь сборку\./);
  } finally {
    await handle.close();
  }
});

test('API сохраняет результат и применяет переключатель передачи к следующему шагу', async () => {
  const root = createProject('handoff');
  const dir = join(root, '.pbmad');
  writeFileSync(join(dir, 'pipelines', 'demo.md'), [
    '---', 'steps:', '  - { id: build, agent: dev }', '  - { id: review, agent: dev, needs: [build] }',
    '---', '## build', 'Собери.', '## review', 'Проверь.',
  ].join('\n'));
  const handle = await startServer({ port: 0, stateFile: null });
  try {
    const project = handle.register(root).id;
    const post = (name: string, body: Record<string, unknown>) => call(`${handle.url}api/runs/${name}`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify({ project, ...body }),
    });
    for (const [runId, handoff] of [['with', true], ['without', false]] as const) {
      assert.equal((await post('start', { pipeline: 'demo', id: runId, handoff })).status, 201);
      assert.equal((await post('step', { runId, step: 'build', status: 'success', result: { facts: [] } })).status, 400);
      const saved = await post('step', { runId, step: 'build', status: 'success', result: { summary: 'Отчёт собран.' } });
      assert.equal(saved.status, 200);
      assert.match(JSON.stringify(saved.data), /Отчёт собран/);
      assert.equal((await post('step', { runId, step: 'review', status: 'in_progress' })).status, 200);
      const packet = readFileSync(join(dir, 'contexts', 'run-' + runId, 'step-review.md'), 'utf8');
      assert.match(packet, /build: success/);
      assert.equal(packet.includes('Отчёт собран.'), handoff);
    }
  } finally {
    await handle.close();
  }
});

test('остановка сервера завершает открытый поток обновлений и допускает повторное закрытие', async () => {
  const handle = await startServer({ port: 0, stateFile: null });

  try {
    const stream = await fetch(`${handle.url}api/events`, { signal: AbortSignal.timeout(4000) });
    const reader = stream.body?.getReader();

    assert.ok(reader);
    assert.equal((await reader.read()).done, false);

    const shutdown = await call(`${handle.url}api/hub/shutdown`, { method: 'POST' });

    assert.equal(shutdown.status, 202);
    await handle.closed;
    assert.equal((await reader.read()).done, true);
  } finally {
    await handle.close();
  }
});

test('создание и удаление правил и пайплайнов', async () => {
  const root = createProject('files');
  const handle = await startServer({ port: 0, stateFile: null });

  try {
    const added = await call(`${handle.url}api/projects`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ root }),
    });
    const id = projectId(added.data);
    const create = (kind: string, name: string): Promise<{ status: number; data: unknown }> =>
      call(`${handle.url}api/file/create`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ project: id, kind, name }),
      });
    const remove = (path: string): Promise<{ status: number; data: unknown }> =>
      call(`${handle.url}api/file/delete`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ project: id, path }),
      });

    const rule = await create('rule', 'Новое правило');

    assert.equal(rule.status, 201);
    assert.ok(isRecord(rule.data) && rule.data.path === 'rules/новое-правило.md');

    const pipeline = await create('pipeline', 'Мой пайплайн');

    assert.equal(pipeline.status, 201);

    const duplicate = await create('rule', 'Новое правило');

    assert.equal(duplicate.status, 409);

    const state = await call(`${handle.url}api/state?project=${id}`);

    assert.ok(idsOf(state.data, 'rules').includes('новое-правило'));
    assert.ok(idsOf(state.data, 'pipelines').includes('мой-пайплайн'));

    const removed = await remove('rules/новое-правило.md');

    assert.equal(removed.status, 200);

    const after = await call(`${handle.url}api/state?project=${id}`);

    assert.ok(!idsOf(after.data, 'rules').includes('новое-правило'));
    assert.ok(idsOf(after.data, 'pipelines').includes('мой-пайплайн'));

    const agent = await remove('agents/dev.md');

    assert.equal(agent.status, 404);
  } finally {
    await handle.close();
  }
});

test('управление запуском через API', async () => {
  const root = createProject('control');
  const handle = await startServer({ port: 0, stateFile: null });

  try {
    const added = await call(`${handle.url}api/projects`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ root }),
    });
    const id = projectId(added.data);
    const control = (action: string): Promise<{ status: number; data: unknown }> =>
      call(`${handle.url}api/runs/control`, {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ project: id, runId: 'run-1', action }),
      });

    const started = await call(`${handle.url}api/runs/start`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ project: id, pipeline: 'demo', id: 'run-1' }),
    });

    assert.equal(started.status, 201);

    const paused = await control('pause');

    assert.equal(paused.status, 200);
    assert.ok(isRecord(paused.data) && paused.data.status === 'paused');

    const blocked = await call(`${handle.url}api/runs/step`, {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({ project: id, runId: 'run-1', step: 'build', status: 'in_progress' }),
    });

    assert.equal(blocked.status, 409);

    const resumed = await control('resume');

    assert.equal(resumed.status, 200);
    assert.ok(isRecord(resumed.data) && resumed.data.status === 'queued');

    const cancelled = await control('cancel');

    assert.ok(isRecord(cancelled.data) && cancelled.data.status === 'cancelled');
  } finally {
    await handle.close();
  }
});
