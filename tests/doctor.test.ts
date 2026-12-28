import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'bun:test';

import { diagnoseProject } from '../src/core/doctor.js';

function project(): string {
  return mkdtempSync(join(tmpdir(), 'pbmad-doctor-'));
}

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, text);
}

function healthy(root: string): void {
  write(root, '.pbmad/project.json', '{"name":"demo","repos":[]}\n');
  write(root, '.pbmad/WORKFLOW.md', 'workflow\n');
  write(root, '.pbmad/state/layout.json', '{"schemaVersion":1}\n');
  write(root, '.pbmad/state/.gitignore', '*\n');
  write(root, '.pbmad/agents/dev.md', '---\nid: dev\n---\nОписание.\n');
  write(root, '.pbmad/rules/org.md', '---\nid: org\n---\nПравило.\n');
  write(root, '.pbmad/pipelines/general.md', [
    '---', 'id: general', 'rules: [org]', 'steps: [{ id: work, agent: dev, repo: library }]', '---',
    '## work', 'Работай.',
  ].join('\n'));
  mkdirSync(join(root, 'library'), { recursive: true });
  write(root, 'AGENTS.md', '<!-- pbmad:start -->\nПрочитай `.pbmad/WORKFLOW.md`.\n<!-- pbmad:end -->\n');
}

test('doctor подтверждает исправный новый проект без записи файлов', () => {
  const root = project();
  healthy(root);
  const report = diagnoseProject(root, '1.3.14');

  assert.equal(report.errors, 0);
  assert.equal(report.warnings, 0);
  assert.ok(report.checks.some(item => item.name === 'runtime' && item.status === 'ok'));
});

test('doctor сообщает о повреждённой конфигурации, legacy runtime и отсутствующем repo', () => {
  const root = project();
  healthy(root);
  write(root, '.pbmad/pipelines/general.md', [
    '---', 'id: general', 'rules: [missing]', 'steps: [{ id: work, agent: nobody, repo: absent }]', '---',
  ].join('\n'));
  mkdirSync(join(root, '.pbmad', 'runs'), { recursive: true });

  const report = diagnoseProject(root, '1.3.14');
  const messages = report.checks.map(item => item.message).join('\n');

  assert.ok(report.errors >= 1);
  assert.match(messages, /неизвестного агента|неизвестное правило/);
  assert.match(messages, /legacy-каталоги/);
  assert.match(messages, /каталог не найден/);
});

test('doctor обнаруживает отсутствие проекта и неподдерживаемый Bun', () => {
  const root = project();
  const report = diagnoseProject(root, '1.2.10');

  assert.ok(report.errors >= 2);
  assert.ok(report.checks.some(item => item.name === 'Bun' && item.status === 'error'));
  assert.ok(report.checks.some(item => item.name === '.pbmad' && item.status === 'error'));
});
