import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { createRun, listRuns, readRun, runFile, updateRunStep } from '../src/core/runs.js';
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
