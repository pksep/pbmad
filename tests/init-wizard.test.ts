import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'bun:test';

const entry = join(import.meta.dir, '../src/entry.ts');

function project(): string {
  return mkdtempSync(join(tmpdir(), 'pbmad-wizard-'));
}

function run(root: string, input: string): { status: number | null; output: string } {
  const result = spawnSync(process.execPath, [entry, 'init', '--interactive', '--dir', root], { input, encoding: 'utf8' });
  return { status: result.status, output: result.stdout + result.stderr };
}

test('interactive init собирает имя, repos и показывает следующие команды', () => {
  const root = project();
  const result = run(root, 'Demo Workspace\napp, library\n');

  assert.equal(result.status, 0, result.output);
  const projectFile = JSON.parse(readFileSync(join(root, '.pbmad', 'project.json'), 'utf8')) as { name: string; repos: string[] };
  assert.equal(projectFile.name, 'Demo Workspace');
  assert.deepEqual(projectFile.repos, ['app', 'library']);
  assert.match(result.output, /Следующие шаги/);
  assert.match(result.output, /pbmad doctor/);
});

test('interactive init отклоняет некорректный repo и не создаёт проект', () => {
  const root = project();
  const result = run(root, 'Demo\npath with spaces\n');

  assert.equal(result.status, 1);
  assert.match(result.output, /Идентификаторы репозиториев/);
  assert.equal(existsSync(join(root, '.pbmad')), false);
});

test('interactive init на существующем проекте не запускает мастер повторно', () => {
  const root = project();
  const first = run(root, '\n-\n');
  assert.equal(first.status, 0, first.output);
  const second = run(root, 'This input must not be read\n');

  assert.equal(second.status, 0, second.output);
  assert.match(second.output, /Проект уже инициализирован/);
  assert.match(second.output, /Изменений нет/);
});
