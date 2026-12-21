import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { loadProject } from '../src/core/project.js';
import { startRunWithContext } from '../src/core/run-context.js';
import { readRun, runFile, setRunControl, updateRunStep } from '../src/core/runs.js';
import { verifyRunStep } from '../src/core/verify.js';

function fixture(): { dir: string; repo: string; runId: string } {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-verify-'));
  const dir = join(root, '.pbmad');
  const repo = join(root, 'repo');
  mkdirSync(repo);
  mkdirSync(join(dir, 'agents'), { recursive: true });
  mkdirSync(join(dir, 'pipelines'), { recursive: true });
  writeFileSync(join(dir, 'agents', 'qa.md'), '---\nid: qa\n---\nПроверь результат.');
  writeFileSync(join(dir, 'pipelines', 'demo.md'), [
    '---', 'steps:', '  - { id: prepare, agent: qa }',
    '  - { id: browser, agent: qa, needs: [prepare] }',
    '  - { id: suite, agent: qa, needs: [prepare], matrix: [lint, types] }',
    '  - { id: approve, type: gate }', '---',
  ].join('\n'));
  const snapshot = loadProject(dir);
  const pipeline = snapshot.pipelines[0];
  assert.ok(pipeline);
  const { run } = startRunWithContext(snapshot, pipeline, 'demo', { repo });
  return { dir, repo, runId: run.id };
}

test('запускает проверку в каталоге шага, сохраняет лог, код выхода и результат', async () => {
  const { dir, repo, runId } = fixture();
  updateRunStep(dir, runId, 'prepare', { status: 'success' });
  const check = { dir, runId, stepId: 'browser' };
  const success = await verifyRunStep({ ...check, command: [process.execPath, '-e', 'console.log(process.cwd()); console.error("check passed")'] });
  assert.equal(success.code, 0);
  assert.doesNotMatch(success.summary, /check passed/);
  const log = readFileSync(success.log, 'utf8');
  assert.match(log, /check passed/);
  assert.ok(log.includes(repo));
  assert.match(readRun(runFile(dir, runId))?.steps.browser?.result?.summary ?? '', /код 0/);

  const failure = await verifyRunStep({ ...check, command: [process.execPath, '-e', 'console.error("assertion failed"); process.exit(7)'] });
  assert.equal(failure.code, 7);
  assert.notEqual(failure.log, success.log);
  assert.match(readFileSync(failure.log, 'utf8'), /assertion failed/);
  assert.equal(readRun(runFile(dir, runId))?.steps.browser?.status, 'failure');
});

test('записывает состояние отдельной проверки и закрывает шаг после всей матрицы', async () => {
  const { dir, runId } = fixture();
  const command: [string, ...string[]] = [process.execPath, '-e', ''];
  updateRunStep(dir, runId, 'prepare', { status: 'success' });
  const suite = { dir, runId, stepId: 'suite', command };
  await assert.rejects(verifyRunStep(suite), /--check/);
  assert.equal((await verifyRunStep({ ...suite, check: 'lint' })).code, 0);
  assert.equal(readRun(runFile(dir, runId))?.steps.suite?.status, 'in_progress');
  assert.deepEqual(readRun(runFile(dir, runId))?.steps.suite?.matrix, { lint: 'success' });
  assert.equal((await verifyRunStep({ ...suite, check: 'types' })).code, 0);
  const result = readRun(runFile(dir, runId))?.steps.suite;
  assert.equal(result?.status, 'success');
  assert.deepEqual(result?.matrix, { lint: 'success', types: 'success' });
});

test('пропускает запуск команды при незавершённых зависимостях, гейте или паузе', async () => {
  const { dir, repo, runId } = fixture();
  const command: [string, ...string[]] = [process.execPath, '-e', 'require("node:fs").writeFileSync("unexpected.txt", "")'];
  const options = { dir, runId, command, stepId: 'browser' };
  await assert.rejects(verifyRunStep(options), /Завершите зависимости/);
  await assert.rejects(verifyRunStep({ ...options, stepId: 'approve' }), /не является шагом агента/);
  updateRunStep(dir, runId, 'prepare', { status: 'success' });
  setRunControl(dir, runId, 'paused');
  await assert.rejects(verifyRunStep(options), /на паузе/);
  assert.equal(existsSync(join(repo, 'unexpected.txt')), false);
});

test('блокирует параллельную проверку того же шага и сохраняет ручное обновление', async () => {
  const { dir, runId } = fixture();
  updateRunStep(dir, runId, 'prepare', { status: 'success' });
  const options = { dir, runId, stepId: 'browser' };
  const running = verifyRunStep({ ...options, command: [process.execPath, '-e', 'setTimeout(() => {}, 40)'] });
  await assert.rejects(verifyRunStep({ ...options, command: [process.execPath, '-e', ''] }), /уже запущена проверка/);
  updateRunStep(dir, runId, 'browser', { status: 'waiting', note: 'Ручная проверка' });
  await assert.rejects(running, /Шаг изменился во время проверки/);
  assert.equal(readRun(runFile(dir, runId))?.steps.browser?.status, 'waiting');
  assert.equal((await verifyRunStep({ ...options, command: [process.execPath, '-e', ''] })).code, 0);
});
