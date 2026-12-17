import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONFIG_DIR, findProjectDir, loadProject } from './core/project.js';
import { STEP_STATUSES, createRun, isStepStatus, listRuns, readRun, runFile, updateRunStep } from './core/runs.js';
import { startServer } from './server/server.js';
import type { ProjectSnapshot, Run, StepStatus } from './shared/types.js';

const TEMPLATE_DIR = fileURLToPath(new URL('../templates/starter/', import.meta.url));
const DEFAULT_PORT = 4173;

const USAGE = `pbmad — пайплайны, правила и агенты проекта

Использование:
  pbmad view [--port <n>] [--no-open] [--dir <path>]
      Открыть веб-интерфейс проекта (по умолчанию порт ${DEFAULT_PORT}).

  pbmad init [--dir <path>] [--force]
      Создать каталог .pbmad со стартовым набором правил, агентов и пайплайнов.

  pbmad list [--dir <path>]
      Показать пайплайны проекта.

  pbmad check [--dir <path>]
      Проверить пайплайны, агентов и правила.

  pbmad run start <pipeline> [--id <id>] [--dir <path>]
      Начать запуск пайплайна.

  pbmad run step <run> <step> <status> [--agent <id>] [--note <text>] [--matrix <name=status,...>]
      Обновить состояние шага. Статусы: ${STEP_STATUSES.join(', ')}.

  pbmad run show [<run>] [--dir <path>]
      Показать состояние запуска (по умолчанию — последнего).
`;

interface ParsedArgs {
  command: string[];
  flags: Map<string, string | boolean>;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const command: string[] = [];
  const flags = new Map<string, string | boolean>();

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? '';

    if (!token.startsWith('--')) {
      command.push(token);

      continue;
    }

    const name = token.slice(2);
    const next = argv[index + 1];

    if (next !== undefined && !next.startsWith('--')) {
      flags.set(name, next);
      index += 1;
    } else {
      flags.set(name, true);
    }
  }

  return { command, flags };
}

function flagText(flags: Map<string, string | boolean>, name: string): string | null {
  const value = flags.get(name);

  return typeof value === 'string' ? value : null;
}

function startDirectory(flags: Map<string, string | boolean>): string {
  const explicit = flagText(flags, 'dir');

  return resolve(explicit ?? process.cwd());
}

function requireProjectDir(flags: Map<string, string | boolean>): string {
  const dir = findProjectDir(startDirectory(flags));

  if (dir === null) {
    throw new Error(`Каталог ${CONFIG_DIR} не найден. Запустите "pbmad init" в корне проекта.`);
  }

  return dir;
}

async function commandView(flags: Map<string, string | boolean>): Promise<number> {
  const dir = requireProjectDir(flags);
  const portText = flagText(flags, 'port');
  const port = portText === null ? DEFAULT_PORT : Number(portText);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Некорректный порт: ${portText}`);
  }

  const snapshot = loadProject(dir);
  const handle = await startServer({ dir, port });

  console.log(`PBMAD — ${snapshot.name}`);
  console.log(`Каталог: ${dir}`);
  console.log(`Пайплайнов: ${snapshot.pipelines.length}, правил: ${snapshot.rules.length}, агентов: ${snapshot.agents.length}`);
  console.log(`Интерфейс: ${handle.url}`);
  console.log('Остановить: Ctrl+C');

  if (flags.get('no-open') !== true) {
    openBrowser(handle.url);
  }

  await new Promise<void>((resolveStop) => {
    const stop = (): void => {
      void handle.close().finally(resolveStop);
    };

    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });

  return 0;
}

function commandInit(flags: Map<string, string | boolean>): number {
  if (!existsSync(TEMPLATE_DIR)) {
    throw new Error(`Шаблон не найден: ${TEMPLATE_DIR}`);
  }

  const target = join(startDirectory(flags), CONFIG_DIR);
  const force = flags.get('force') === true;
  const result = { created: 0, skipped: 0 };

  copyTree(TEMPLATE_DIR, target, force, result);

  console.log(`Каталог ${target}`);
  console.log(`Создано файлов: ${result.created}, пропущено существующих: ${result.skipped}`);
  console.log('Дальше: "pbmad view" — открыть интерфейс, "pbmad check" — проверить.');

  return 0;
}

function commandList(flags: Map<string, string | boolean>): number {
  const snapshot = loadProject(requireProjectDir(flags));

  for (const pipeline of snapshot.pipelines) {
    console.log(`${pipeline.id} — ${pipeline.name}`);

    if (pipeline.when.length > 0) {
      console.log(`  когда: ${pipeline.when}`);
    }

    for (const step of pipeline.steps) {
      const executor = step.type === 'gate' ? 'гейт' : step.agent ?? 'агент не указан';
      const needs = step.needs.length > 0 ? ` ← ${step.needs.join(', ')}` : '';

      console.log(`  - ${step.id}: ${step.name} [${executor}]${needs}`);
    }
  }

  printProblems(snapshot);

  return 0;
}

function commandCheck(flags: Map<string, string | boolean>): number {
  const snapshot = loadProject(requireProjectDir(flags));

  printProblems(snapshot);

  const errors = snapshot.problems.filter((problem) => problem.level === 'error').length;
  const warnings = snapshot.problems.length - errors;

  console.log(
    `Проверено: пайплайнов ${snapshot.pipelines.length}, агентов ${snapshot.agents.length}, правил ${snapshot.rules.length}. Ошибок: ${errors}, предупреждений: ${warnings}.`,
  );

  return errors > 0 ? 1 : 0;
}

function commandRun(command: string[], flags: Map<string, string | boolean>): number {
  const dir = requireProjectDir(flags);
  const action = command[0];

  if (action === 'start') {
    return runStart(dir, command[1], flags);
  }

  if (action === 'step') {
    return runStep(dir, command.slice(1), flags);
  }

  if (action === 'show') {
    return runShow(dir, command[1]);
  }

  console.log(USAGE);

  return 1;
}

function runStart(dir: string, pipelineId: string | undefined, flags: Map<string, string | boolean>): number {
  const snapshot = loadProject(dir);
  const pipeline = snapshot.pipelines.find((item) => item.id === pipelineId);

  if (pipeline === undefined) {
    throw new Error(`Пайплайн "${pipelineId ?? ''}" не найден. Доступные: ${snapshot.pipelines.map((item) => item.id).join(', ')}`);
  }

  const run = createRun(dir, pipeline, flagText(flags, 'id') ?? undefined);

  console.log(`Запуск создан: ${run.id}`);
  console.log(`Пайплайн: ${pipeline.name}`);
  console.log(`Шаги: ${pipeline.steps.map((step) => step.id).join(', ')}`);

  return 0;
}

function runStep(dir: string, args: string[], flags: Map<string, string | boolean>): number {
  const [runId, stepId, status] = args;

  if (runId === undefined || stepId === undefined || !isStepStatus(status)) {
    throw new Error(`Ожидается: pbmad run step <run> <step> <status>. Статусы: ${STEP_STATUSES.join(', ')}`);
  }

  const run = updateRunStep(dir, runId, stepId, {
    status,
    agent: flagText(flags, 'agent'),
    note: flagText(flags, 'note') ?? undefined,
    matrix: parseMatrixFlag(flagText(flags, 'matrix')),
  });

  console.log(`${run.id} / ${stepId}: ${status}. Запуск: ${run.status}.`);

  return 0;
}

function runShow(dir: string, runId: string | undefined): number {
  const run = runId === undefined ? listRuns(dir)[0] : readRun(runFile(dir, runId));

  if (run === undefined || run === null) {
    throw new Error(runId === undefined ? 'Запусков пока нет' : `Запуск "${runId}" не найден`);
  }

  printRun(run);

  return 0;
}

function printRun(run: Run): void {
  console.log(`${run.id} — ${run.pipeline} — ${run.status}`);

  for (const [stepId, state] of Object.entries(run.steps)) {
    const agent = state.agent === null ? '' : ` [${state.agent}]`;
    const note = state.note.length > 0 ? ` — ${state.note}` : '';

    console.log(`  ${stepId}: ${state.status}${agent}${note}`);
  }
}

function printProblems(snapshot: ProjectSnapshot): void {
  for (const problem of snapshot.problems) {
    const label = problem.level === 'error' ? 'ошибка' : 'предупреждение';

    console.log(`${label}: ${problem.file}: ${problem.message}`);
  }
}

function parseMatrixFlag(value: string | null): Record<string, StepStatus> | undefined {
  if (value === null) {
    return undefined;
  }

  const matrix: Record<string, StepStatus> = {};

  for (const pair of value.split(',')) {
    const [name, status] = pair.split('=').map((part) => part.trim());

    if (name === undefined || name.length === 0 || !isStepStatus(status)) {
      throw new Error(`Некорректная пара матрицы: "${pair}". Ожидается name=status.`);
    }

    matrix[name] = status;
  }

  return matrix;
}

function copyTree(
  source: string,
  target: string,
  force: boolean,
  result: { created: number; skipped: number },
): void {
  mkdirSync(target, { recursive: true });

  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);

    if (entry.isDirectory()) {
      copyTree(from, to, force, result);

      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    if (existsSync(to) && !force) {
      result.skipped += 1;

      continue;
    }

    cpSync(from, to);
    result.created += 1;
  }
}

function openBrowser(url: string): void {
  const isWindows = process.platform === 'win32';
  const command = isWindows ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = isWindows ? ['/c', 'start', '', url] : [url];

  const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true });

  child.on('error', () => undefined);
  child.unref();
}

async function main(): Promise<number> {
  const { command, flags } = parseArgs(process.argv.slice(2));
  const name = command[0] ?? 'help';

  switch (name) {
    case 'view':
      return commandView(flags);
    case 'init':
      return commandInit(flags);
    case 'list':
      return commandList(flags);
    case 'check':
      return commandCheck(flags);
    case 'run':
      return commandRun(command.slice(1), flags);
    case 'help':
      console.log(USAGE);

      return 0;
    default:
      console.error(`Неизвестная команда: ${name}`);
      console.log(USAGE);

      return 1;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);

    console.error(`Ошибка: ${message}`);
    process.exitCode = 1;
  });
