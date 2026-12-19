import { spawnSync } from 'node:child_process';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';

import { analyzeInventory, renderReport, verifyAudit } from '../tour/findings.mjs';
import { collectInventory } from '../tour/inventory.mjs';
import { canonicalClient, cleanCheckoutRevision, saveTourContextEvidence } from './context-store.js';
import { loadProject } from './project.js';
import { startRunWithContext } from './run-context.js';
import { readRun, runFile, updateRunStep } from './runs.js';
import type { StepStatus } from '../shared/types.js';

export const TOUR_PIPELINE = 'erp-tour-audit';

interface TourAuditOptions {
  dir: string;
  client: string;
  output?: string;
  id?: string;
  resume?: string;
  origin: string;
}

interface MenuReview {
  status: StepStatus;
  note: string;
  passed: number | null;
}

function writeArtifact(directory: string, name: string, content: string): void {
  const file = join(directory, name);
  const temporary = file + '.tmp';
  writeFileSync(temporary, content, 'utf8');
  renameSync(temporary, file);
}

function writeJson(directory: string, name: string, content: unknown): void {
  writeArtifact(directory, name, JSON.stringify(content, null, 2) + '\n');
}

function cachedArtifact<T>(file: string): T | undefined {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

function reviewMenu(client: string, directory: string): MenuReview {
  const config = 'vitest.menu.config.ts';
  const cli = join(client, 'node_modules', 'vitest', 'vitest.mjs');
  if (!existsSync(join(client, config)) || !existsSync(cli)) {
    return { status: 'skipped', note: 'конфигурация или Vitest отсутствуют', passed: null };
  }

  const result = spawnSync(process.execPath, [cli, 'run', '--config', config], {
    cwd: client, encoding: 'utf8', windowsHide: true, timeout: 90_000
  });
  const log = (result.stdout ?? '') + (result.stderr ?? '') + (result.error?.message ?? '');
  writeArtifact(directory, 'menu-test.log', log);
  if (result.status !== 0) {
    return { status: 'failure', note: 'проверка завершилась ошибкой, см. menu-test.log', passed: null };
  }

  const passed = log.replace(/\x1b\[[\d;]*m/g, '').match(/Tests\s+(\d+)\s+passed/);
  return {
    status: 'success',
    note: passed ? 'прошло тестов — ' + passed[1] : 'проверка пройдена',
    passed: passed ? Number(passed[1]) : null
  };
}

export async function runTourAudit(options: TourAuditOptions): Promise<number> {
  const started = performance.now();
  if (!existsSync(join(options.client, 'src/router/routes.ts'))) {
    throw new Error('В --client нужен корень sep_erp_client с src/router/routes.ts');
  }
  const client = canonicalClient(options.client);

  const snapshot = loadProject(options.dir);
  const pipeline = snapshot.pipelines.find(item => item.id === TOUR_PIPELINE);
  if (!pipeline) throw new Error('Установите профиль командой «pbmad tour init»');

  if ([options.id, options.resume].some(id => id !== undefined && !/^[A-Za-z0-9_-][A-Za-z0-9._-]*$/.test(id))) {
    throw new Error('В идентификаторе запуска допустимы только латиница, цифры, дефис, точка и подчёркивание');
  }
  if (options.id && options.resume) throw new Error('Используйте --id для нового запуска или --resume для продолжения');

  const run = options.resume ? readRun(runFile(options.dir, options.resume))
    : startRunWithContext(snapshot, pipeline, options.id, { client }).run;
  if (!run || run.pipeline !== TOUR_PIPELINE) throw new Error('Запуск аудита туров не найден');
  if (run.control !== 'active' || run.status === 'success') {
    throw new Error('Продолжение доступно для незавершённого активного аудита');
  }
  const runId = run.id;
  const initialSteps = run.steps;

  const output = resolve(options.output ?? join(options.dir, 'artifacts'));
  const directory = join(output, runId);
  const manifest = { client, revision: cleanCheckoutRevision(client), schemaVersion: 1 };
  if (options.resume) {
    const saved = cachedArtifact<typeof manifest>(join(directory, 'input.json'));
    if (!saved || !existsSync(saved.client) || canonicalClient(saved.client) !== client) {
      throw new Error('Укажите тот же --client и --out, что у исходного запуска');
    }
  } else {
    mkdirSync(output, { recursive: true });
    mkdirSync(directory);
  }

  let step = 'inventory';
  const phases: Record<string, number> = {};
  const reused: string[] = [];
  let phaseStarted = started;

  const lockFile = join(directory, 'audit.lock');
  const lock = openSync(lockFile, 'wx');

  function begin(id: string): void {
    step = id;
    phaseStarted = performance.now();
    updateRunStep(options.dir, runId, step, { status: 'in_progress', agent: 'erp-tour-auditor' });
  }

  function finish(note: string, matrix?: Record<string, StepStatus>, status: StepStatus = 'success'): void {
    phases[step] = Math.round(performance.now() - phaseStarted);
    updateRunStep(options.dir, runId, step, { status, note, matrix });
  }

  function reuse<T>(id: string, name: string, allowed: boolean): T | undefined {
    if (!allowed || initialSteps[id]?.status !== 'success') return undefined;

    const artifact = cachedArtifact<T>(join(directory, name));
    if (artifact !== undefined) reused.push(id);
    return artifact;
  }

  try {
    const saved = options.resume ? cachedArtifact<typeof manifest>(join(directory, 'input.json')) : undefined;
    const sameInputs = Boolean(saved?.revision && saved.revision === manifest.revision && saved.schemaVersion === manifest.schemaVersion);
    writeJson(directory, 'input.json', manifest);
    let inventory = reuse<Awaited<ReturnType<typeof collectInventory>>>('inventory', 'inventory.json', sameInputs);
    if (!inventory) {
      begin('inventory');
      inventory = await collectInventory(client);
      writeJson(directory, 'inventory.json', inventory);
      finish('Маршруты, шаблоны и экспорты туров сохранены в inventory.json');
    }

    let audit = reuse<ReturnType<typeof analyzeInventory>>('audit', 'findings.json', reused.includes('inventory'));
    if (!audit) {
      begin('audit');
      audit = analyzeInventory(inventory);
      writeJson(directory, 'findings.json', { schemaVersion: 1, ...audit });
      finish('Маршрутов без тура — ' + audit.stats.uncoveredRoutes + '. Находок — ' + audit.stats.findings);
    }

    begin('review');
    const review = { ...verifyAudit(client, audit), menu: reviewMenu(client, directory), browser: 'skipped' };
    const matrix = {
      router: review.unresolvedRoutes.length ? 'failure' : 'success',
      sources: 'success',
      menu: review.menu.status,
      browser: 'skipped'
    } satisfies Record<string, StepStatus>;
    const failed = matrix.router === 'failure' || matrix.menu === 'failure';
    writeJson(directory, 'review.json', review);
    finish('Vue Router — ' + audit.stats.routeSamples + '/' + audit.stats.pageRoutes
      + '. Меню — ' + review.menu.note + '. Браузер пропущен.', matrix, failed ? 'failure' : 'success');

    begin('report');
    writeArtifact(directory, 'report.md', renderReport(client, directory, options.origin, audit, review));
    if (!failed && manifest.revision && audit.revision === manifest.revision
      && cleanCheckoutRevision(client) === manifest.revision) {
      saveTourContextEvidence(options.dir, runId, {
        client,
        revision: manifest.revision,
        report: join(directory, 'report.md'),
        routes: audit.stats.pageRoutes,
        uncovered: audit.stats.uncoveredRoutes,
        steps: audit.stats.wordingSteps,
        menuPassed: review.menu.passed,
        checks: matrix,
        rows: [
          ...audit.coverage.filter(route => route.status === 'missing').map(route => ({
            group: 'coverage', rule: 'missing-tour', file: route.file, line: null,
            title: route.title ?? '', message: 'Не найдена регистрация тура для ' + route.path,
            references: [route.pattern],
          })),
          ...audit.findings.map(issue => ({
            group: issue.group, rule: issue.rule, file: issue.source.file, line: issue.source.line,
            title: issue.title ?? '', message: (issue.confidence === 'candidate' ? 'Сверить. ' : '') + issue.message,
            references: [...issue.components, ...issue.routes],
          })),
        ],
      });
    }
    const metrics = {
      schemaVersion: 1,
      runId,
      revision: audit.revision,
      elapsedMs: Math.round(performance.now() - started),
      phasesMs: { ...phases, report: Math.round(performance.now() - phaseStarted) },
      reused,
      llmCalls: 0,
      ...audit.stats
    };
    writeJson(directory, 'metrics.json', metrics);
    finish('Отчёт и метрики — ' + directory);
    console.log(JSON.stringify({ ...metrics, menu: review.menu, artifacts: directory }));
    return failed ? 1 : 0;
  } catch (error) {
    const note = error instanceof Error ? error.message : String(error);
    if (readRun(runFile(options.dir, runId))?.control === 'active') finish(note, undefined, 'failure');
    throw error;
  } finally {
    closeSync(lock);
    unlinkSync(lockFile);
  }
}
