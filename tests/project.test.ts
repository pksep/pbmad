import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { findProjectDir, loadProject } from '../src/core/project.js';
import { refreshStepContext } from '../src/core/run-context.js';
import { readRun } from '../src/core/runs.js';

const AGENT = '---\nid: dev\nname: Разработчик\nmodel: strong\n---\n\nОписание.\n';

test('перенаправляет старые назначения на объединённый профиль без переписывания журналов', () => {
  const journal = JSON.stringify({ id: 'legacy', pipeline: 'tour', steps: { audit: { status: 'in_progress', agent: 'erp-tour-auditor' } } });
  const dir = createProject({
    'agents/docs.md': '---\nid: docs\nname: Билли Бонс\nskills: [docs, erp-tour]\n---\nПроверь тур.\n',
    'pipelines/tour.md': '---\nsteps: [{ id: audit, agent: erp-tour-auditor }]\n---\n## audit\nПроверь.\n',
    'runs/legacy.json': journal,
  });
  const file = join(dir, 'runs/legacy.json');
  const snapshot = loadProject(dir);
  const run = readRun(file);
  assert.ok(run);
  assert.deepEqual(snapshot.problems, []);
  assert.equal(snapshot.pipelines[0]?.steps[0]?.agent, 'docs');
  assert.equal(snapshot.runs[0]?.steps.audit?.agent, 'docs');
  assert.match(refreshStepContext(snapshot, run, 'audit')?.text ?? '', /Билли Бонс/);
  assert.equal(readFileSync(file, 'utf8'), journal);

  writeFileSync(join(dir, 'agents/erp-tour-auditor.md'), '---\nname: Аудитор проекта\n---\nСобственные правила.\n');
  const custom = loadProject(dir);
  assert.equal(custom.pipelines[0]?.steps[0]?.agent, 'erp-tour-auditor');
  assert.equal(custom.runs[0]?.steps.audit?.agent, 'erp-tour-auditor');
});

function createProject(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-project-'));
  const dir = join(root, '.pbmad');

  for (const [path, content] of Object.entries(files)) {
    const file = join(dir, path);

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }

  return dir;
}

test('загружает правила, агентов и пайплайн без проблем', () => {
  const dir = createProject({
    'project.json': '{ "name": "demo", "repos": ["erp"] }',
    'rules/org.md': '---\ntitle: Правила\n---\n\n# Правила\n',
    'agents/dev.md': AGENT,
    'pipelines/demo.md': [
      '---',
      'id: demo',
      'name: Демо',
      'when: тест',
      'rules: [org]',
      'steps:',
      '  - id: build',
      '    name: Сборка',
      '    agent: dev',
      '  - id: approve',
      '    type: gate',
      '    needs: [build]',
      '  - id: review',
      '    type: gate',
      '    blocking: false',
      '    needs: [build]',
      '---',
      '',
      '## build',
      '',
      'Собери.',
      '',
      '## approve',
      '',
      'Подтверди.',
      '',
      '## review',
      '',
      'Покажи.',
      '',
    ].join('\n'),
  });

  const snapshot = loadProject(dir);

  assert.equal(snapshot.name, 'demo');
  assert.deepEqual(snapshot.repos, ['erp']);
  assert.equal(snapshot.rules.length, 1);
  assert.equal(snapshot.rules[0]?.title, 'Правила');
  assert.equal(snapshot.agents[0]?.model, 'strong');
  assert.equal(snapshot.pipelines.length, 1);
  assert.equal(snapshot.pipelines[0]?.steps.length, 3);
  assert.equal(snapshot.pipelines[0]?.steps[1]?.blocking, true);
  assert.equal(snapshot.pipelines[0]?.steps[2]?.blocking, false);
  assert.deepEqual(snapshot.problems, []);
});

test('сообщает о неизвестном агенте, неизвестной зависимости и отсутствующей секции', () => {
  const dir = createProject({
    'agents/dev.md': AGENT,
    'pipelines/broken.md': [
      '---',
      'id: broken',
      'steps:',
      '  - id: one',
      '    agent: nobody',
      '    needs: [missing]',
      '---',
      '',
      '## one',
      '',
    ].join('\n'),
  });

  const messages = loadProject(dir).problems.map((problem) => problem.message);

  assert.ok(messages.some((message) => message.includes('неизвестного агента "nobody"')));
  assert.ok(messages.some((message) => message.includes('неизвестного шага "missing"')));
});

test('обнаруживает цикл зависимостей', () => {
  const dir = createProject({
    'agents/dev.md': AGENT,
    'pipelines/cycle.md': [
      '---',
      'id: cycle',
      'steps:',
      '  - id: a',
      '    agent: dev',
      '    needs: [b]',
      '  - id: b',
      '    agent: dev',
      '    needs: [a]',
      '---',
      '',
      '## a',
      '',
      '## b',
      '',
    ].join('\n'),
  });

  const problems = loadProject(dir).problems;

  assert.ok(problems.some((problem) => problem.message.includes('цикл зависимостей')));
});

test('находит каталог .pbmad выше по дереву', () => {
  const dir = createProject({ 'project.json': '{}' });
  const nested = join(dir, 'rules', 'deep');

  mkdirSync(nested, { recursive: true });

  assert.equal(findProjectDir(nested), dir);
});

test('читает аватар агента и предупреждает о неизвестном', () => {
  const dir = createProject({
    'agents/known.md': '---\nid: known\nname: Джим Хокинс\navatar: jim\n---\n',
    'agents/unknown.md': '---\nid: unknown\nname: Кто-то\navatar: pirate\n---\n',
  });

  const snapshot = loadProject(dir);

  assert.equal(snapshot.agents.find((agent) => agent.id === 'known')?.avatar, 'jim');
  assert.equal(snapshot.agents.find((agent) => agent.id === 'unknown')?.avatar, 'pirate');
  assert.ok(snapshot.problems.some((problem) => problem.message.includes('неизвестный аватар "pirate"')));
});

test('предупреждает об отсутствующем файле аватара', () => {
  const dir = createProject({
    'agents/without.md': '---\nid: without\navatar: nobody.jpg\n---\n',
  });

  assert.ok(loadProject(dir).problems.some((problem) => problem.message.includes('файл аватара не найден')));
});
