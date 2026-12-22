import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'bun:test';

import { canonicalClient, contextPath, latestTourContextEvidence, saveTourContextEvidence } from '../src/core/context-store.js';
import { cleanCheckoutRevision } from '../src/core/git.mjs';
import { loadProject } from '../src/core/project.js';
import { compactContext, refreshStepContext, startRunWithContext } from '../src/core/run-context.js';
import { createRun, updateRunStep, writeRun } from '../src/core/runs.js';

test('ограничивает размер UTF-8, пропускает слишком длинные блоки и удаляет повторы', () => {
  const context = compactContext(['Тур', 'Тур', 'длинная строка', '✓'], 12);
  assert.equal(context, 'Тур\n\n✓\n');
  assert.equal(Buffer.byteLength(context), 12);
  assert.equal(compactContext(['Тур'], 6), '');
});

test('передаёт только результаты непосредственных зависимостей внутри запуска и сохраняет контрольный режим', () => {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-handoff-'));
  const dir = join(root, '.pbmad');
  function write(path: string, value: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  write(join(dir, 'agents', 'analyst.md'), '---\nid: analyst\n---\nРазбери требования.\n');
  write(join(dir, 'agents', 'architect.md'), '---\nid: architect\ncontext: { maxTokens: 1400 }\n---\nСоставь план.\n');
  write(join(dir, 'pipelines', 'demo.md'), [
    '---', 'steps:', '  - { id: research, agent: analyst }', '  - { id: analyze, agent: analyst, repo: library, needs: [research] }',
    '  - { id: verify, agent: analyst }', '  - { id: spare, agent: analyst }',
    '  - { id: plan, agent: architect, needs: [analyze, verify] }', '---',
    '## research', 'Исследование.', '## analyze', 'Анализ.', '## verify', 'Проверка.', '## spare', 'Побочная работа.', '## plan', 'План.',
  ].join('\n'));
  mkdirSync(join(root, 'library'));
  const snapshot = loadProject(dir);
  const [pipeline] = snapshot.pipelines;
  assert.ok(pipeline);

  const result = { summary: 'Маршрут и право проверены.', facts: [{ text: 'Право general.time-tracking:view.',
    source: { path: 'src\\router\\routes.ts', line: 145 } }], openQuestions: ['Что проверить в браузере?'] };
  const longResult = { summary: 'Контроль размера.', facts: Array.from({ length: 8 }, (_, index) => ({
    text: `${index}: ${'А'.repeat(145)}`, source: { path: 'src/routes.ts' },
  })) };
  for (const [id, handoff] of [['with', true], ['without', false]] as const) {
    const { contexts } = startRunWithContext(loadProject(dir), pipeline, id, { handoff });
    assert.deepEqual(contexts, []);
    assert.equal(existsSync(contextPath(dir, id, 'plan')), false);
    updateRunStep(dir, id, 'research', { status: 'success', result: { summary: 'Транзитивный факт' } });
    updateRunStep(dir, id, 'spare', { status: 'success', result: { summary: 'Чужой факт' } });
    updateRunStep(dir, id, 'analyze', { status: 'success', note: 'Внутренняя заметка', result });
    const run = updateRunStep(dir, id, 'verify', { status: 'failure', matrix: { router: 'failure' },
      result: { summary: 'Не прошла проверка.' } });
    const context = refreshStepContext(dir, run, 'plan');
    assert.ok(context);
    assert.match(context.text, /verify: failure \(router=failure\)/);
    assert.doesNotMatch(context.text, /Транзитивный факт|Чужой факт|Внутренняя заметка/);
    if (handoff) {
      assert.match(context.text, /src\/router\/routes\.ts:145/);
      assert.match(context.text, /analyze \(success\).*Маршрут и право/);
      assert.match(context.text, /репозиторий источников: .*\/library/);
      assert.match(context.text, /verify \(failure\).*Не прошла проверка/);
      assert.match(context.text, /Что проверить в браузере\?/);
    } else {
      assert.doesNotMatch(context.text, /Результаты зависимых шагов|Маршрут и право|Не прошла проверка/);
    }
  }

  const reopened = updateRunStep(dir, 'with', 'analyze', { status: 'in_progress' });
  assert.equal(reopened.steps.analyze?.result, undefined);
  assert.doesNotMatch(refreshStepContext(loadProject(dir), reopened, 'plan')?.text ?? '', /Маршрут и право/);
  const updated = updateRunStep(dir, 'with', 'analyze', { status: 'success', result: longResult });
  const refreshed = refreshStepContext(loadProject(dir), updated, 'plan');
  assert.ok(refreshed);
  assert.ok(refreshed.tokensUpperBound <= refreshed.maxTokens);
  assert.match(refreshed.text, /Контроль размера/);
  assert.doesNotMatch(refreshed.text, /Маршрут и право|7: А/);
  assert.equal(readFileSync(refreshed.path, 'utf8'), refreshed.text);
});

test('профиль получает факты выбранного пакета и обновляет их без исполнения скриптов', () => {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-project-context-'));
  const dir = join(root, '.pbmad');
  const repo = join(root, 'widget');
  function write(path: string, value: string): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  write(join(dir, 'agents', 'qa.md'), '---\nid: qa\ncontext: { project: [checks, package, sources] }\n---\nПроверь виджет.\n');
  write(join(dir, 'rules', 'widget.md'), '---\ntitle: Правила виджета\n---\n- Проверяй публичные импорты виджета.\n');
  write(join(dir, 'pipelines', 'demo.md'), '---\nrules: [widget]\nsteps: [{ id: check, agent: qa }]\n---\n## check\nЗапусти целевые проверки.\n');
  write(join(repo, 'AGENTS.md'), 'Инструкции пакета');
  write(join(repo, 'src', 'index.ts'), 'export {};');
  const pkg = join(repo, 'package.json');
  write(pkg, JSON.stringify({ name: '@example/widget', packageManager: 'pnpm@10.0.0', private: true,
    exports: { '.': './dist/index.js', './styles': './dist/style.css' },
    scripts: { lint: 'should-not-be-copied --fix', 'test:widget': 'should-not-be-copied' } }));

  const snapshot = loadProject(dir);
  const [pipeline] = snapshot.pipelines;
  assert.ok(pipeline);
  assert.deepEqual(snapshot.problems, []);
  const { run, contexts } = startRunWithContext(snapshot, pipeline, 'demo', { repo, focus: ['src\\index.ts'], eagerContexts: true });
  const packet = contexts[0];
  assert.ok(packet);
  assert.match(packet.text, /Найденные файлы задачи: src\/index\.ts/);
  assert.match(packet.text, /Перед выполнением шага прочитай правила рабочего каталога в `AGENTS\.md`\./);
  assert.match(packet.text, /@example\/widget · pnpm@10\.0\.0 · private/);
  assert.match(packet.text, /Публичные импорты: \., \.\/styles/);
  assert.match(packet.text, /Проверяй публичные импорты виджета/);
  assert.match(packet.text, /Скрипты package\.json \(pnpm@10\.0\.0\): test:widget/);
  assert.match(packet.text, /Меняют файлы: lint/);
  assert.doesNotMatch(packet.text, /should-not-be-copied|Исходники:|Область:/);

  const fallback = startRunWithContext(snapshot, pipeline, 'unknown', { repo, focus: ['Missing.vue'] });
  const fallbackPacket = refreshStepContext(dir, fallback.run, 'check');
  assert.match(fallbackPacket?.text ?? '', /Область: Missing\.vue/);
  assert.match(fallbackPacket?.text ?? '', /Исходники: src\/index\.ts/);

  const concise = refreshStepContext(dir, run, 'check', true);
  assert.ok(concise);
  assert.equal(concise.maxTokens, Math.floor(packet.maxTokens * 0.8));
  assert.ok(concise.tokensUpperBound <= concise.maxTokens);
  assert.ok(concise.tokensUpperBound < packet.tokensUpperBound);
  assert.match(concise.text, /Перед выполнением шага прочитай правила рабочего каталога в `AGENTS\.md`\./);
  assert.match(concise?.text ?? '', /Запусти целевые проверки\./);
  assert.match(concise?.text ?? '', /test:widget/);
  assert.match(concise?.text ?? '', /\.pbmad\/rules\/widget\.md/);
  assert.doesNotMatch(concise?.text ?? '', /Проверяй публичные импорты виджета|Публичные импорты|@example\/widget|Исходники:/);

  write(pkg, JSON.stringify({ scripts: { 'test:layout': 'bun test' } }));
  write(join(repo, 'bun.lock'), '{}');

  const updated = refreshStepContext(loadProject(dir), run, 'check');

  assert.ok(updated);
  assert.match(updated.text, /Скрипты package\.json \(bun\): test:layout/);
  assert.doesNotMatch(updated.text, /test:widget/);
  assert.ok(updated.tokensUpperBound <= updated.maxTokens);
});

test('собирает контекст из последнего успешного аудита для области и роли шага', () => {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-context-'));
  const client = canonicalClient(root);
  const dir = join(client, '.pbmad');
  function write(file: string, value: string): void {
    const path = join(client, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }
  function git(...args: string[]): void {
    execFileSync('git', args, { cwd: client, stdio: 'ignore' });
  }

  write('src/router/routes.ts', 'export const routes = [];');
  git('init');
  git('add', 'src');
  git('-c', 'user.name=PBMAD', '-c', 'user.email=test@example.test', '-c', 'commit.gpgsign=false', 'commit', '-m', 'fixture');
  const revision = cleanCheckoutRevision(client);
  assert.ok(revision);

  write('.pbmad/agents/pew.md', '---\nid: pew\ncontext: { maxTokens: 1400, tourAudit: findings }\n---\nСверь интерфейс.\n');
  write('.pbmad/agents/qa.md', '---\nid: qa\ncontext: { maxTokens: 1200, tourAudit: qa }\n---\nПроверь запуск.\n');
  write('.pbmad/pipelines/erp-tour-audit.md', '---\nsteps: [{ id: report, agent: pew }]\n---\n## report\nОтчёт\n');
  write('.pbmad/pipelines/update.md', ['---', 'steps:', '  - { id: edit, agent: pew }',
    '  - { id: verify, agent: qa, needs: [edit] }', '---', '## edit', 'Исправь тур.',
    '## verify', 'Сверь результат.'].join('\n'));
  write('.pbmad/report.md', 'Полный отчёт');
  const snapshot = loadProject(dir);
  const audit = snapshot.pipelines.find(pipeline => pipeline.id === 'erp-tour-audit');
  const update = snapshot.pipelines.find(pipeline => pipeline.id === 'update');
  assert.ok(audit && update);

  const report = join(dir, 'report.md');
  const evidence = { client, revision, report, routes: 4, uncovered: 1, steps: 2, menuPassed: 6,
    checks: { menu: 'success', browser: 'skipped' } as const, rows: [
      { group: 'wording', rule: 'filter', file: 'Settings.tour.ts', line: 12, title: '', message: 'Уточнить фильтр', references: ['src/Settings.vue'] },
      { group: 'coverage', rule: 'control', file: 'src/Settings.vue', line: 21, title: '', message: 'Дополнить тур', references: ['/settings'] },
      { group: 'coverage', rule: 'control', file: 'src/OtherSettings.vue', line: 4, title: '', message: 'Чужой экран', references: [] },
    ] };
  const stored = createRun(dir, audit, 'stored');
  updateRunStep(dir, stored.id, 'report', { status: 'success' });
  saveTourContextEvidence(dir, stored.id, evidence);

  for (const [id, mismatch] of [
    ['zz-newer-commit', { revision: 'different' }], ['zz-newer-checkout', { client: join(client, 'different') }],
  ] as const) {
    createRun(dir, audit, id);
    updateRunStep(dir, id, 'report', { status: 'success' });
    saveTourContextEvidence(dir, id, { ...evidence, ...mismatch, rows: [] });
  }
  createRun(dir, audit, 'zz-failed');
  updateRunStep(dir, 'zz-failed', 'report', { status: 'failure' });
  saveTourContextEvidence(dir, 'zz-failed', { ...evidence, rows: [] });

  assert.equal(latestTourContextEvidence(dir, loadProject(dir).runs, client, revision)?.runId, stored.id);
  const storedState = updateRunStep(dir, stored.id, 'report', { status: 'success' });
  writeRun(dir, { ...storedState, updatedAt: new Date(Date.now() + 1000).toISOString() });
  const { run, contexts } = startRunWithContext(loadProject(dir), update, 'work', { focus: ['Settings.vue'], eagerContexts: true });
  const [pew, qa] = contexts;
  assert.ok(pew && qa);
  assert.ok(pew.tokensUpperBound <= pew.maxTokens && qa.tokensUpperBound <= qa.maxTokens);
  assert.match(pew.text, /Аудит stored/);
  assert.match(pew.text, /Settings\.tour\.ts:12/);
  assert.match(qa.text, /menu=success, browser=skipped/);
  assert.doesNotMatch(pew.text + qa.text, /Чужой экран/);
  assert.ok(pew.text.indexOf('filter') < pew.text.indexOf('control'));
  assert.ok(qa.text.indexOf('control') < qa.text.indexOf('filter'));
  assert.match(refreshStepContext(dir, run, 'verify')?.text ?? '', /Аудит stored/);

  write('src/router/routes.ts', 'export const routes = [1];');
  const updated = updateRunStep(dir, run.id, 'edit', { status: 'success', matrix: { docs: 'success' } });
  const refreshed = refreshStepContext(dir, updated, 'verify');
  assert.ok(refreshed);
  assert.equal(refreshed.path, qa.path);
  assert.equal(readFileSync(qa.path, 'utf8'), refreshed.text);
  assert.match(refreshed.text, /edit: success \(docs=success\)/);
  assert.match(refreshed.text, /Сверь результат/);
  assert.doesNotMatch(refreshed.text, /Аудит stored|Settings\.tour\.ts:12/);
});
