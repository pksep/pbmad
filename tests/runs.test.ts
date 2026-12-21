import assert from 'node:assert/strict';
import { mkdtempSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createRun, listRuns, readRun, runFile, runLockFile, setRunControl, updateRunStep } from '../src/core/runs.js';
import type { Pipeline } from '../src/shared/types.js';

const PIPELINE: Pipeline = {
  id: 'demo',
  name: 'Демо',
  description: '',
  when: '',
  rules: [],
  file: 'pipelines/demo.md',
  steps: [
    { id: 'build', name: 'Сборка', type: 'agent', blocking: false, agent: 'dev', needs: [], skills: [], matrix: [], repo: null, description: '' },
    { id: 'approve', name: 'Подтверждение', type: 'gate', blocking: true, agent: null, needs: ['build'], skills: [], matrix: [], repo: null, description: '' },
  ],
};

function createDir(): string {
  return mkdtempSync(join(tmpdir(), 'pbmad-runs-'));
}

test('записывает результат вместе со статусом и отклоняет неверные данные без изменения журнала', () => {
  const dir = createDir();
  const run = createRun(dir, PIPELINE, 'result');
  const file = runFile(dir, run.id);
  const result = { summary: 'Готово', facts: [{ text: 'Проверен экспорт', source: { path: 'src/Export.vue', line: 12 } }] };

  assert.throws(() => updateRunStep(dir, run.id, 'build', { status: 'waiting', result }), /success или failure/);
  assert.throws(() => updateRunStep(dir, run.id, 'typo', { status: 'success', result }), /Шаг.*не найден/);
  for (const invalid of [
    { summary: 'Одна\nдве' }, { summary: 'Пусто', facts: 'строка' }, { summary: 'Я'.repeat(421) },
    { summary: 'Путь', facts: [{ text: 'Текст', source: { path: '../отчёт.md' } }] },
    { summary: 'Строка', facts: [{ text: 'Текст', source: { path: 'src/main.ts', line: 0 } }] },
    { summary: 'Лишнее', log: 'сырой лог' },
  ]) assert.throws(() => updateRunStep(dir, run.id, 'build', { status: 'success', result: invalid }));
  assert.equal(readRun(file)?.steps.build?.status, 'queued');

  const lock = runLockFile(dir, run.id);
  writeFileSync(lock, '', { flag: 'wx' });
  try {
    assert.throws(() => updateRunStep(dir, run.id, 'build', { status: 'success', result }), /уже обновляется/);
    assert.equal(readRun(file)?.steps.build?.status, 'queued');
  } finally {
    unlinkSync(lock);
  }

  updateRunStep(dir, run.id, 'build', { status: 'success', agent: 'dev', result });
  assert.deepEqual(readRun(file)?.steps.build?.result, { ...result, openQuestions: [] });
  updateRunStep(dir, run.id, 'build', { status: 'success', note: 'Уточнили заметку' });
  assert.equal(readRun(file)?.steps.build?.result?.summary, 'Готово');
  updateRunStep(dir, run.id, 'build', { status: 'success', agent: 'other' });
  assert.equal(readRun(file)?.steps.build?.result, undefined);
});

test('новый запуск содержит все шаги в статусе queued', () => {
  const dir = createDir();
  const run = createRun(dir, PIPELINE, 'run-1');

  assert.equal(run.id, 'run-1');
  assert.equal(run.status, 'queued');
  assert.equal(run.steps.build?.status, 'queued');
  assert.equal(run.steps.approve?.status, 'queued');
  assert.notEqual(readRun(runFile(dir, 'run-1')), null);
});

test('статус запуска выводится из шагов', () => {
  const dir = createDir();

  createRun(dir, PIPELINE, 'run-2');

  const running = updateRunStep(dir, 'run-2', 'build', { status: 'in_progress', agent: 'dev' });

  assert.equal(running.status, 'in_progress');
  assert.equal(running.steps.build?.agent, 'dev');
  assert.notEqual(running.steps.build?.startedAt, null);

  const waiting = updateRunStep(dir, 'run-2', 'build', { status: 'success', note: 'готово' });

  assert.equal(waiting.status, 'queued');
  assert.equal(waiting.steps.build?.note, 'готово');
  assert.notEqual(waiting.steps.build?.finishedAt, null);

  const onGate = updateRunStep(dir, 'run-2', 'approve', { status: 'waiting' });

  assert.equal(onGate.status, 'waiting');

  const done = updateRunStep(dir, 'run-2', 'approve', { status: 'success' });

  assert.equal(done.status, 'success');
  assert.equal(listRuns(dir)[0]?.id, 'run-2');
});

test('ошибка на любом шаге делает запуск неуспешным', () => {
  const dir = createDir();

  createRun(dir, PIPELINE, 'run-3');

  updateRunStep(dir, 'run-3', 'build', { status: 'success' });
  updateRunStep(dir, 'run-3', 'approve', { status: 'failure' });

  assert.equal(readRun(runFile(dir, 'run-3'))?.status, 'failure');
});

test('повторный запуск с тем же id получает суффикс', () => {
  const dir = createDir();

  createRun(dir, PIPELINE, 'same');
  const second = createRun(dir, PIPELINE, 'same');

  assert.equal(second.id, 'same-2');
});

test('обновление несуществующего запуска выбрасывает ошибку', () => {
  const dir = createDir();

  assert.throws(() => updateRunStep(dir, 'missing', 'build', { status: 'success' }), /не найден/);
});

test('пауза блокирует обновления шагов, пока её не снять', () => {
  const dir = createDir();

  createRun(dir, PIPELINE, 'run-4');
  updateRunStep(dir, 'run-4', 'build', { status: 'in_progress', agent: 'dev' });

  const paused = setRunControl(dir, 'run-4', 'paused');

  assert.equal(paused.status, 'paused');
  assert.throws(() => updateRunStep(dir, 'run-4', 'build', { status: 'success' }), /на паузе/);

  const forced = updateRunStep(dir, 'run-4', 'build', { status: 'success' }, { force: true });

  assert.equal(forced.status, 'paused');
  assert.equal(setRunControl(dir, 'run-4', 'active').status, 'queued');
});

test('отмена завершает запуск и закрывает его для обновлений', () => {
  const dir = createDir();

  createRun(dir, PIPELINE, 'run-5');
  updateRunStep(dir, 'run-5', 'build', { status: 'in_progress' });

  assert.equal(setRunControl(dir, 'run-5', 'cancelled').status, 'cancelled');
  assert.throws(() => updateRunStep(dir, 'run-5', 'build', { status: 'success' }), /отменён/);
  assert.throws(() => setRunControl(dir, 'run-5', 'active'), /уже отменён/);
});

test('завершённый запуск нельзя поставить на паузу', () => {
  const dir = createDir();

  createRun(dir, PIPELINE, 'run-6');
  updateRunStep(dir, 'run-6', 'build', { status: 'success' });
  updateRunStep(dir, 'run-6', 'approve', { status: 'success' });

  assert.throws(() => setRunControl(dir, 'run-6', 'paused'), /уже завершён/);
});
