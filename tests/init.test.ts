import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { test } from 'bun:test';

import { applyInit, planInit } from '../src/core/init.js';
import { loadProject } from '../src/core/project.js';
import { isEditableFile } from '../src/shared/guards.js';

const entry = join(import.meta.dir, '../src/entry.ts');
const starter = join(import.meta.dir, '../templates/starter');

function project(): string {
  return mkdtempSync(join(tmpdir(), 'pbmad-init-'));
}

function cli(root: string, args: string[], status = 0): string {
  const result = spawnSync(process.execPath, [entry, ...args, '--dir', root], { encoding: 'utf8' });
  const output = result.stdout + result.stderr;

  assert.equal(result.status, status, result.error?.message ?? output);

  return output;
}

test('init устанавливает базовые сценарии и подключает инструкции для агента вне редактора', () => {
  const root = project();
  const dir = join(root, '.pbmad');

  assert.match(cli(root, ['init', '--dry-run']), /pipelines\/ui-bugfix\.md/);
  assert.ok(!existsSync(dir));
  assert.ok(!existsSync(join(root, 'AGENTS.md')));

  cli(root, ['init']);
  const snapshot = loadProject(dir);

  assert.equal(snapshot.name, basename(root));
  assert.deepEqual(snapshot.problems, []);
  assert.ok(snapshot.agents.some(agent => agent.id === 'analyst'));
  assert.ok(snapshot.rules.some(rule => rule.id === 'frontend'));
  assert.deepEqual(snapshot.pipelines.map(item => item.id).sort(), [
    'docs-coverage', 'erp-backend-change', 'erp-tour-create', 'general', 'new-component', 'page-optimize', 'ui-bugfix', 'ui-layout',
  ]);
  assert.equal(readFileSync(join(dir, 'pipelines', '.gitignore'), 'utf8'), '*\n!.gitignore\n');
  assert.equal(readFileSync(join(dir, 'state', 'layout.json'), 'utf8'), '{\n  "schemaVersion": 1,\n  "layout": "separated-state"\n}\n');
  assert.equal(readFileSync(join(dir, 'state', '.gitignore'), 'utf8'), '*\n!.gitignore\n!layout.json\n');
  assert.match(readFileSync(join(root, 'AGENTS.md'), 'utf8'), /\.pbmad\/WORKFLOW\.md/);
  assert.match(readFileSync(join(dir, 'WORKFLOW.md'), 'utf8'), /pbmad run start/);
  assert.equal(isEditableFile('WORKFLOW.md'), false);
  assert.ok(!snapshot.rules.some(rule => rule.file === 'WORKFLOW.md'));

  cli(root, ['run', 'start', 'general', '--id', 'demo']);
  assert.ok(existsSync(join(dir, 'state', 'runs', 'demo.json')));
  assert.ok(!existsSync(join(dir, 'runs', 'demo.json')));
  const context = cli(root, ['run', 'step', 'demo', 'work', 'in_progress', '--context', 'brief']);

  assert.match(context, /\.pbmad\/WORKFLOW\.md/);
  assert.match(cli(root, ['init']), /Изменений нет/);
}, 15_000);

test('без подтверждения init перечисляет конкретные замены и не применяет даже новые файлы', () => {
  const root = project();
  const dir = join(root, '.pbmad');
  const rule = join(dir, 'rules', 'frontend.md');
  const scenario = join(dir, 'pipelines', 'ui-bugfix.md');
  const profile = join(dir, 'agents', 'qa.md');
  const missing = join(dir, 'pipelines', 'ui-layout.md');

  cli(root, ['init']);
  writeFileSync(rule, 'Правило проекта');
  writeFileSync(scenario, 'Локальная версия');
  writeFileSync(profile, 'Текущий профиль');
  unlinkSync(missing);

  for (const output of [cli(root, ['init', '--dry-run', '--force']), cli(root, ['init'], 2)]) {
    assert.match(output, /перезаписаны/);
    assert.match(output, /\.pbmad\/rules\/frontend\.md/);
    assert.match(output, /\.pbmad\/pipelines\/ui-bugfix\.md/);
    assert.match(output, /\.pbmad\/agents\/qa\.md/);
    assert.match(output, /Добавить \.pbmad\/pipelines\/ui-layout\.md/);
    assert.doesNotMatch(output, /rules\/org\.md/);
  }

  assert.equal(readFileSync(rule, 'utf8'), 'Правило проекта');
  assert.equal(readFileSync(scenario, 'utf8'), 'Локальная версия');
  assert.equal(readFileSync(profile, 'utf8'), 'Текущий профиль');
  assert.ok(!existsSync(missing));

  const output = cli(root, ['init', '--force']);

  assert.match(output, /rules\/frontend\.md/);
  assert.match(output, /pipelines\/ui-bugfix\.md/);
  assert.deepEqual(readFileSync(rule), readFileSync(join(starter, 'rules', 'frontend.md')));
  assert.deepEqual(readFileSync(scenario), readFileSync(join(starter, 'pipelines', 'ui-bugfix.md')));
  assert.deepEqual(readFileSync(profile), readFileSync(join(starter, 'agents', 'qa.md')));
  assert.ok(existsSync(missing));
  assert.deepEqual(loadProject(dir).problems, []);
}, 15_000);

test('обновление сохраняет параметры проекта, свои файлы, журнал и текст вне блока PBMAD', () => {
  const root = project();
  const dir = join(root, '.pbmad');
  const instructions = join(root, 'AGENTS.md');
  const prefix = '# Наш проект\r\n\r\nСохрани инструкции.';
  const suffix = '\r\n## Ещё правило\r\nНичего не удалять.\r\n';

  writeFileSync(instructions, prefix);
  cli(root, ['init']);
  const initial = readFileSync(instructions, 'utf8');

  assert.ok(initial.startsWith(prefix));
  assert.equal(initial.match(/<!-- pbmad:start -->/g)?.length, 1);
  writeFileSync(instructions, initial.replace('Каждую задачу', 'Старый текст') + suffix);
  writeFileSync(join(dir, 'WORKFLOW.md'), 'Старые инструкции');
  mkdirSync(join(dir, 'runs'), { recursive: true });

  const files = {
    'project.json': '{"name":"Другое имя","repos":["app"],"other":true}',
    'pipelines/.gitignore': '# project',
    'pipelines/personal.md': 'Моя задача',
    'rules/custom.md': 'Личное правило',
    'agents/custom.md': 'Личный профиль',
    'runs/example.json': '{"id":"example"}',
  };

  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);

  assert.match(cli(root, ['init'], 2), /AGENTS\.md \(только блок PBMAD\)/);
  cli(root, ['init', '--force']);

  assert.equal(readFileSync(instructions, 'utf8'), initial + suffix);
  assert.deepEqual(readFileSync(join(dir, 'WORKFLOW.md')), readFileSync(join(starter, 'WORKFLOW.md')));
  for (const [file, text] of Object.entries(files)) assert.equal(readFileSync(join(dir, file), 'utf8'), text);

  assert.match(cli(root, ['init']), /Изменений нет/);
}, 15_000);

test('повреждённые границы блока и изменения после предпросмотра останавливают запись', () => {
  const root = project();
  const instructions = join(root, 'AGENTS.md');

  writeFileSync(instructions, '<!-- pbmad:start -->\nТекст пользователя');
  assert.throws(() => planInit(root, starter), /границы блока/);

  writeFileSync(instructions, 'Исходный текст');
  const plan = planInit(root, starter);

  writeFileSync(instructions, 'Параллельное изменение');
  assert.throws(() => applyInit(plan), /изменился/);
  assert.equal(readFileSync(instructions, 'utf8'), 'Параллельное изменение');
  assert.ok(!existsSync(join(root, '.pbmad')));
});

test('manifest безопасно обновляет не изменённый шаблон и оставляет пользовательскую правку конфликтом', () => {
  const root = project();
  cli(root, ['init']);
  const customTemplate = project();
  cpSync(starter, customTemplate, { recursive: true });
  const templateRule = join(customTemplate, 'rules', 'frontend.md');
  writeFileSync(templateRule, 'Новая версия шаблона\n');

  const migrated = planInit(root, customTemplate);
  assert.equal(migrated.changes.find(change => change.path === '.pbmad/rules/frontend.md')?.action, 'migrate');
  assert.equal(migrated.changes.some(change => change.action === 'replace'), false);
  applyInit(migrated);
  assert.equal(readFileSync(join(root, '.pbmad', 'rules', 'frontend.md'), 'utf8'), 'Новая версия шаблона\n');

  writeFileSync(join(root, '.pbmad', 'rules', 'frontend.md'), 'Моё правило\n');
  writeFileSync(templateRule, 'Следующая версия шаблона\n');
  const conflict = planInit(root, customTemplate);
  assert.equal(conflict.changes.find(change => change.path === '.pbmad/rules/frontend.md')?.action, 'replace');
});

test('повреждённый manifest требует обычного подтверждения обновления', () => {
  const root = project();
  cli(root, ['init']);
  writeFileSync(join(root, '.pbmad', 'manifest.json'), '{broken');
  const plan = planInit(root, starter);

  assert.equal(plan.changes.find(change => change.path === '.pbmad/manifest.json')?.action, 'replace');
});

test('init не обновляет правила через ссылку на внешний каталог', () => {
  const root = project();
  const outside = project();

  mkdirSync(join(root, '.pbmad'));
  try {
    symlinkSync(outside, join(root, '.pbmad', 'rules'), 'junction');
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) return;
    throw error;
  }
  assert.throws(() => planInit(root, starter), /без ссылок/);
  assert.ok(!existsSync(join(outside, 'frontend.md')));
});
