import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { loadProject } from './project.js';
import { runtimeRoot } from './layout.js';
import type { Problem, ProjectSnapshot } from '../shared/types.js';

export type DoctorStatus = 'ok' | 'warning' | 'error';

export interface DoctorCheck {
  status: DoctorStatus;
  name: string;
  message: string;
}

export interface DoctorReport {
  root: string;
  checks: DoctorCheck[];
  errors: number;
  warnings: number;
}

function isDirectory(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isFile(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isFile() === true;
}

function check(status: DoctorStatus, name: string, message: string): DoctorCheck {
  return { status, name, message };
}

function addProblemChecks(checks: DoctorCheck[], problems: Problem[]): void {
  for (const problem of problems) {
    checks.push(check(problem.level === 'error' ? 'error' : 'warning', problem.file, problem.message));
  }
}

function checkBunVersion(version: string | null): DoctorCheck {
  if (version === null) return check('error', 'Bun', 'PBMAD должен запускаться внутри Bun.');
  const parsed = version.split('.').map(Number);
  const supported = parsed.length >= 2 && Number.isFinite(parsed[0]) && Number.isFinite(parsed[1])
    && (parsed[0] > 1 || (parsed[0] === 1 && parsed[1] >= 3));
  return supported
    ? check('ok', 'Bun', `версия ${version}`)
    : check('error', 'Bun', `версия ${version} ниже требуемой 1.3.14`);
}

function checkAgentsInstruction(root: string): DoctorCheck {
  const file = join(root, 'AGENTS.md');
  if (!isFile(file)) return check('warning', 'AGENTS.md', 'файл не найден. Запустите pbmad init.');
  const text = readFileSync(file, 'utf8');
  if (!text.includes('<!-- pbmad:start -->') || !text.includes('<!-- pbmad:end -->')
    || !text.includes('.pbmad/WORKFLOW.md')) {
    return check('warning', 'AGENTS.md', 'блок инструкций PBMAD отсутствует или повреждён.');
  }
  return check('ok', 'AGENTS.md', 'блок инструкций PBMAD подключён');
}

function checkProjectStructure(dir: string): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  for (const file of ['project.json', 'WORKFLOW.md']) {
    checks.push(isFile(join(dir, file))
      ? check('ok', file, 'файл найден')
      : check('error', file, 'файл отсутствует. Запустите pbmad init или импортируйте профиль.'));
  }
  for (const folder of ['agents', 'rules', 'pipelines']) {
    checks.push(isDirectory(join(dir, folder))
      ? check('ok', folder, 'каталог найден')
      : check('error', folder, 'каталог отсутствует. Запустите pbmad init.'));
  }
  const stateLayout = join(dir, 'state', 'layout.json');
  const legacy = ['runs', 'contexts', 'artifacts'].some(name => existsSync(join(dir, name)));
  if (isFile(stateLayout)) {
    checks.push(check('ok', 'state', 'используется разделённый layout .pbmad/state'));
    if (legacy) checks.push(check('warning', 'state', 'обнаружены legacy-каталоги runtime. Они имеют приоритет до миграции.'));
  } else if (legacy) {
    checks.push(check('warning', 'state', 'проект использует legacy runtime-каталоги. Выполните init для нового layout.'));
  } else {
    checks.push(check('warning', 'state', 'описание state layout отсутствует. Повторите pbmad init.'));
  }
  return checks;
}

function checkStepRepositories(snapshot: ProjectSnapshot): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const repos = new Set(snapshot.pipelines.flatMap(pipeline => pipeline.steps
    .map(step => step.repo).filter((repo): repo is string => repo !== null)));
  for (const repo of repos) {
    const path = resolve(snapshot.root, repo);
    checks.push(isDirectory(path)
      ? check('ok', `repo:${repo}`, path)
      : check('warning', `repo:${repo}`, `каталог не найден по пути ${path}`));
  }
  if (!repos.size) checks.push(check('ok', 'repos', 'шаги не ссылаются на отдельные репозитории'));
  return checks;
}

export function diagnoseProject(root: string, bunVersion: string | null = process.versions.bun ?? null): DoctorReport {
  const projectRoot = resolve(root);
  const dir = join(projectRoot, '.pbmad');
  const checks: DoctorCheck[] = [checkBunVersion(bunVersion)];
  if (!isDirectory(dir)) {
    checks.push(check('error', '.pbmad', 'каталог отсутствует. Запустите pbmad init.'));
  } else {
    checks.push(...checkProjectStructure(dir));
    checks.push(checkAgentsInstruction(projectRoot));
    const snapshot = loadProject(dir, false);
    addProblemChecks(checks, snapshot.problems);
    checks.push(...checkStepRepositories(snapshot));
    const runtime = runtimeRoot(dir);
    checks.push(check('ok', 'runtime', `активный каталог состояния ${runtime}`));
  }
  const errors = checks.filter(item => item.status === 'error').length;
  const warnings = checks.filter(item => item.status === 'warning').length;
  return { root: projectRoot, checks, errors, warnings };
}

export function printDoctorReport(report: DoctorReport): void {
  const labels: Record<DoctorStatus, string> = { ok: 'OK', warning: 'WARN', error: 'ERROR' };
  console.log(`Проект: ${report.root}`);
  for (const item of report.checks) console.log(`[${labels[item.status]}] ${item.name}: ${item.message}`);
  console.log(`Итог: ошибок ${report.errors}, предупреждений ${report.warnings}.`);
}
