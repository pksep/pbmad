import type { ParsedArgs, HubInfo } from './cli-types.js';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, cpSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

import { CONFIG_DIR, findProjectDir, loadProject } from './core/project.js';
import { parseDocument } from './core/frontmatter.js';
import { applyInit, planInit } from './core/init.js';
import { applyConfigImport, exportConfig, planConfigImport } from './core/config-bundle.js';
import { diagnoseProject, printDoctorReport } from './core/doctor.js';
import { cleanLocalRuns } from './core/retention.js';
import { MAX_STEP_RESULT_FILE_BYTES } from './core/step-result.js';
import { refreshStepContext, startRunWithContext } from './core/run-context.js';
import { verifyRunStep } from './core/verify.js';
import {
  addRunMessage,
  askRunQuestions,
  listRuns,
  readRun,
  runFile,
  setRunControl,
  updateRunStep,
} from './core/runs.js';
import { defaultStateFile, startServer } from './server/server.js';
import type { ServerHandle } from './server/types.js';
import { STEP_STATUSES, isRunId, isStepStatus, pendingClarification } from './shared/run-state.js';
import { runTourAudit } from './core/tour-audit.js';
import { isProjectInfo, isRecord } from './shared/guards.js';
import type { Pipeline, ProjectInfo, ProjectSnapshot, Run, RunControl, StepStatus } from './shared/types.js';

const TEMPLATE_DIR = fileURLToPath(new URL('../templates/starter/', import.meta.url));
const TOUR_TEMPLATE_DIR = fileURLToPath(new URL('../templates/erp-tour/', import.meta.url));
const LEGACY_DOCS_PROFILE_HASH = '32e21c4b60767c46fb2494410cd0899e47b3a04281deddf7c80593149c3570fe';
const LEGACY_TOUR_PROFILE_HASH = '52102fa621f0c59c50898afee5c16399ee20ef596476a061253b91545d54bde1';
const DEFAULT_PORT = 4173;
const HUB_TIMEOUT_MS = 1500;
const HUB_WAIT_ATTEMPTS = 50;

const USAGE = `pbmad — пайплайны, правила и агенты проекта

Использование:
  pbmad view [--port <n>] [--no-open] [--dir <path>] [--foreground]
      Открыть интерфейс проекта. Сервер запускается в фоне; если он уже
      запущен, проект добавляется к нему. --foreground оставляет сервер
      в текущем терминале.

  pbmad stop [--port <n>]
      Остановить сервер.

  pbmad projects [--port <n>]
      Показать проекты, открытые на сервере.

  pbmad init [--dir <path>] [--dry-run] [--force]
      Установить или обновить базовые правила, профили, пайплайны и инструкции для ИИ.
      --dry-run покажет изменения без записи. --force подтвердит перечисленные замены без вопроса.

  pbmad init --interactive [--dir <path>]
      Мастер первого запуска с выбором имени проекта и связанных репозиториев.

  pbmad config export <file> [--dir <path>]
      Экспортировать переносимую конфигурацию PBMAD без локальных запусков и артефактов.

  pbmad config import <file> [--dir <path>] [--dry-run] [--force]
      Импортировать переносимую конфигурацию. --dry-run покажет изменения, --force заменит конфликты.

  pbmad list [--dir <path>]
      Показать пайплайны проекта.

  pbmad check [--dir <path>]
      Проверить пайплайны, агентов и правила.

  pbmad doctor [--dir <path>]
      Проверить окружение, структуру проекта и связанные репозитории без записи файлов.

  pbmad clean [--dir <path>] [--dry-run]
      Очистить старые локальные данные. --dry-run показывает кандидатов на удаление.

  pbmad tour init [--dir <path>] [--force]
      Установить переносимый профиль туров ERP.

  pbmad tour audit --client <path> [--dir <path>] [--id <id> | --resume <id>] [--out <path>] [--url <origin>]
      Запустить аудит туров клиента SEP ERP и сохранить Markdown, JSON и метрики.

  pbmad run start <pipeline> [--id <id>] [--dir <path>] [--repo <path>] [--client <path>] [--focus <components,...>] [--no-handoff] [--eager-contexts]
      Начать запуск. Контекст собирается при активации шага или по запросу.

  pbmad run context <run> <step> [--dir <path>]
      Обновить и вывести контекст шага.

  pbmad run ask <run> <step> <вопрос> [<вопрос> ...] [--dir <path>]
      Показать вопросы над агентом на палубе и приостановить шаг до ответа пользователя.

  pbmad run answers <run> <step> [<id вопросов>] [--wait] [--dir <path>]
      Вывести вопросы и ответы в JSON. --wait ждёт до 30 секунд. Код 2 означает, что шаг ещё ждёт.

  pbmad run say <run> <step> <текст> [--dir <path>]
      Опубликовать короткую реплику агента на палубе.

  pbmad run step <run> <step> <status> [--agent <id>] [--note <text>] [--matrix <name=status,...>] [--summary <text> | --result <json-file>] [--context [brief|none]] [--force]
      Обновить состояние шага. Статусы: ${STEP_STATUSES.join(', ')}.
      --context выводит пакет при in_progress, brief сокращает пакет, none пропускает сборку.
      --summary сохраняет короткий результат.
      На паузе и после отмены обновления отклоняются; --force обходит это.

  pbmad run verify <run> <step> [--check <id>] [--dir <path>] -- <программа> [аргументы...]
      Выполнить локальную проверку из рабочего каталога шага и записать результат. --check выбирает ячейку матрицы.

  pbmad run pause <run> [--dir <path>]
      Поставить запуск на паузу.

  pbmad run resume <run> [--dir <path>]
      Снять паузу.

  pbmad run cancel <run> [--dir <path>]
      Отменить запуск.

  pbmad run show [<run>] [--dir <path>]
      Показать состояние запуска (по умолчанию — последнего).

  pbmad serve [--port <n>] [--dir <path>]
      Запустить сервер в текущем терминале (без открытия браузера).
`;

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

function parsePort(value: string | null): number {
  if (value === null) {
    return DEFAULT_PORT;
  }

  const port = Number(value);

  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`Некорректный порт: ${value}`);
  }

  return port;
}

function hubUrl(port: number, path: string): string {
  return `http://127.0.0.1:${port}${path}`;
}

function projectUrl(port: number, id: string): string {
  return `${hubUrl(port, '/')}?project=${id}`;
}

function hubLogFile(): string {
  return join(dirname(defaultStateFile()), 'hub.log');
}

async function fetchHub(port: number): Promise<HubInfo | null> {
  let response: Response;

  try {
    response = await fetch(hubUrl(port, '/api/hub'), { signal: AbortSignal.timeout(HUB_TIMEOUT_MS) });
  } catch {
    return null;
  }

  const data: unknown = await response.json().catch(() => null);

  if (!response.ok || !isRecord(data) || data.pbmad !== true) {
    throw new Error(`Порт ${port} занят другим приложением`);
  }

  return { pid: typeof data.pid === 'number' ? data.pid : 0, port };
}

async function waitForHub(port: number): Promise<boolean> {
  for (let attempt = 0; attempt < HUB_WAIT_ATTEMPTS; attempt += 1) {
    if ((await fetchHub(port)) !== null) {
      return true;
    }

    await new Promise<void>((resolveDelay) => {
      setTimeout(resolveDelay, 100);
    });
  }

  return false;
}

function readStatePort(): number | null {
  const file = defaultStateFile();

  if (!existsSync(file)) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(readFileSync(file, 'utf8'));

    return isRecord(parsed) && typeof parsed.port === 'number' ? parsed.port : null;
  } catch {
    return null;
  }
}

async function resolvePort(flags: Map<string, string | boolean>): Promise<number> {
  const explicit = flagText(flags, 'port');

  if (explicit !== null) {
    return parsePort(explicit);
  }

  const saved = readStatePort();

  if (saved !== null && (await fetchHub(saved)) !== null) {
    return saved;
  }

  return DEFAULT_PORT;
}

function spawnHub(port: number, root: string): void {
  const logFile = hubLogFile();

  mkdirSync(dirname(logFile), { recursive: true });

  const log = openSync(logFile, 'a');
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), 'serve', '--port', String(port), '--dir', root], {
    detached: true,
    stdio: ['ignore', log, log],
    windowsHide: true,
  });

  child.on('error', () => undefined);
  child.unref();
  closeSync(log);
}

async function registerRemote(port: number, root: string): Promise<ProjectInfo> {
  const response = await fetch(hubUrl(port, '/api/projects'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ root }),
  });
  const data: unknown = await response.json().catch(() => null);

  if (!response.ok || !isRecord(data) || !isProjectInfo(data.project)) {
    const message = isRecord(data) && typeof data.error === 'string' ? data.error : 'Не удалось добавить проект';

    throw new Error(message);
  }

  return data.project;
}

async function waitForStop(handle: ServerHandle): Promise<void> {
  const signal = new Promise<void>((resolveSignal) => {
    process.once('SIGINT', () => resolveSignal());
    process.once('SIGTERM', () => resolveSignal());
  });

  await Promise.race([handle.closed, signal]);
  await handle.close();
}

async function commandView(flags: Map<string, string | boolean>): Promise<number> {
  const root = resolve(requireProjectDir(flags), '..');
  const noOpen = flags.get('no-open') === true;

  if (flags.get('foreground') === true) {
    const handle = await startServer({ port: parsePort(flagText(flags, 'port')) });
    const project = handle.register(root);
    const url = projectUrl(handle.port, project.id);

    printView(project, url);

    if (!noOpen) {
      openBrowser(url);
    }

    await waitForStop(handle);

    return 0;
  }

  const port = await resolvePort(flags);

  if ((await fetchHub(port)) === null) {
    spawnHub(port, root);

    if (!(await waitForHub(port))) {
      throw new Error(`Сервер не ответил на порту ${port}. Лог: ${hubLogFile()}`);
    }
  }

  const project = await registerRemote(port, root);
  const url = projectUrl(port, project.id);

  printView(project, url);

  if (!noOpen) {
    openBrowser(url);
  }

  return 0;
}

function printView(project: ProjectInfo, url: string): void {
  console.log(`PBMAD — ${project.name}`);
  console.log(`Интерфейс: ${url}`);
}

async function commandServe(flags: Map<string, string | boolean>): Promise<number> {
  const handle = await startServer({ port: parsePort(flagText(flags, 'port')) });
  const start = flagText(flags, 'dir');

  if (start !== null) {
    const dir = findProjectDir(resolve(start));

    if (dir === null) {
      await handle.close();

      throw new Error(`Каталог ${CONFIG_DIR} не найден рядом с ${start}`);
    }

    handle.register(resolve(dir, '..'));
  }

  console.log(`PBMAD: ${handle.url} — проектов: ${handle.projects().length}`);

  await waitForStop(handle);

  return 0;
}

async function commandStop(flags: Map<string, string | boolean>): Promise<number> {
  const port = await resolvePort(flags);

  if ((await fetchHub(port)) === null) {
    console.log('Сервер не запущен');

    return 0;
  }

  await fetch(hubUrl(port, '/api/hub/shutdown'), { method: 'POST' });
  console.log('Сервер остановлен');

  return 0;
}

async function commandProjects(flags: Map<string, string | boolean>): Promise<number> {
  const port = await resolvePort(flags);

  if ((await fetchHub(port)) === null) {
    console.log('Сервер не запущен');

    return 0;
  }

  const response = await fetch(hubUrl(port, '/api/projects'));
  const data: unknown = await response.json().catch(() => null);
  const projects = isRecord(data) && Array.isArray(data.projects) ? data.projects.filter(isProjectInfo) : [];

  for (const project of projects) {
    console.log(`${project.name} — ${project.root}`);
  }

  return 0;
}

async function confirmInit(): Promise<boolean> {
  if (!process.stdin.isTTY) {
    console.error('Нет интерактивного терминала. Для подтверждения перечисленных замен повторите команду с --force.');

    return false;
  }

  const input = createInterface({ input: process.stdin, output: process.stdout });

  try {
    const answer = await input.question('Применить все изменения? [да/Нет] ');

    return /^(да|д|yes|y)$/i.test(answer.trim());
  } finally {
    input.close();
  }
}

function templateRepos(): string[] {
  const parsed: unknown = JSON.parse(readFileSync(join(TEMPLATE_DIR, 'project.json'), 'utf8'));
  return isRecord(parsed) && Array.isArray(parsed.repos)
    ? parsed.repos.filter((repo): repo is string => typeof repo === 'string') : [];
}

function parseInitOptions(root: string, nameAnswer: string, reposAnswer: string): { projectName: string; repos: string[] } {
  const defaultName = basename(root);
  const defaults = templateRepos();
  const projectName = nameAnswer.trim() || defaultName;
  if (projectName.length > 120 || /[\u0000-\u001f]/u.test(projectName)) {
    throw new Error('Название проекта должно содержать от 1 до 120 печатных символов.');
  }
  const defaultRepos = defaults.join(', ');
  const repos = reposAnswer.trim() === '-'
    ? []
    : (reposAnswer.trim() || defaultRepos).split(',').map(repo => repo.trim()).filter(Boolean);
  if (repos.some(repo => !/^[\w./-]+$/u.test(repo))) {
    throw new Error('Идентификаторы репозиториев могут содержать буквы, цифры, _, ., / и -.');
  }
  return { projectName, repos: [...new Set(repos)] };
}

async function collectInitOptions(root: string): Promise<{ projectName: string; repos: string[] }> {
  const defaults = templateRepos();
  const defaultName = basename(root);
  const defaultRepos = defaults.join(', ');
  if (!process.stdin.isTTY) {
    const answers = readFileSync(0, 'utf8').split(/\r?\n/u);
    return parseInitOptions(root, answers[0] ?? '', answers[1] ?? '');
  }
  const input = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const nameAnswer = await input.question(`Название проекта [${defaultName}]: `);
    const reposAnswer = await input.question(`Репозитории через запятую [${defaultRepos || 'нет'}], «-» для пустого списка: `);
    return parseInitOptions(root, nameAnswer, reposAnswer);
  } finally {
    input.close();
  }
}

async function commandInit(flags: Map<string, string | boolean>): Promise<number> {
  const root = startDirectory(flags);
  const interactive = flags.get('interactive') === true;
  const firstInit = !existsSync(join(root, CONFIG_DIR, 'project.json'));
  const options = interactive && firstInit ? await collectInitOptions(root) : undefined;
  if (interactive && !firstInit) console.log('Проект уже инициализирован. Мастер первого запуска пропущен.');
  const plan = planInit(root, TEMPLATE_DIR, options);
  const created = plan.changes.filter(change => change.action === 'create');
  const replaced = plan.changes.filter(change => change.action === 'replace');
  const migrated = plan.changes.filter(change => change.action === 'migrate');
  const append = plan.changes.some(change => change.action === 'append');
  const preview = flags.get('dry-run') === true;

  console.log(`Проект: ${plan.root}`);

  if (!plan.changes.length) {
    console.log('Изменений нет.');

    return 0;
  }

  if (preview || replaced.length || migrated.length) {
    for (const change of created) console.log(`Добавить ${change.path}`);
    for (const change of migrated) console.log(`Обновить ${change.path}`);
  }
  if (append) console.log('В AGENTS.md добавится инструкция PBMAD. Текст проекта сохранится.');

  if (replaced.length) {
    console.warn('Внимание! Локальные изменения в следующих файлах будут перезаписаны:');
    for (const { path } of replaced) {
      console.warn('  ' + path + (path === 'AGENTS.md' ? ' (только блок PBMAD)' : ''));
    }
  }

  if (preview) {
    console.log('Предпросмотр. Файлы не изменены.');

    return 0;
  }

  if (replaced.length && flags.get('force') !== true && !(await confirmInit())) {
    console.log('Обновление отменено. Файлы не изменены.');

    return 2;
  }

  applyInit(plan);
  console.log(`Создано файлов: ${created.length}. Обновлено: ${plan.changes.length - created.length}.`);
  if (interactive && firstInit) {
    console.log('Следующие шаги:');
    console.log(`  pbmad doctor --dir "${root}"`);
    console.log(`  pbmad view --dir "${root}"`);
    console.log(`  pbmad list --dir "${root}"`);
  }

  return 0;
}

function commandConfig(command: string[] | undefined, flags: Map<string, string | boolean>): number {
  const action = command?.[0];
  const file = command?.[1];
  if ((action !== 'export' && action !== 'import') || !file) {
    throw new Error('Ожидается «pbmad config export <file>» или «pbmad config import <file>»');
  }

  if (action === 'export') {
    const result = exportConfig(requireProjectDir(flags), file);
    console.log(`Экспортировано файлов: ${result.files}. Bundle: ${result.path} (${result.bytes} байт).`);
    return 0;
  }

  const plan = planConfigImport(startDirectory(flags), file);
  for (const change of plan.changes) {
    if (change.action !== 'skip') console.log(`${change.action === 'create' ? 'Добавить' : 'Заменить'} ${change.path}`);
  }
  if (!plan.changes.some(change => change.action !== 'skip')) {
    console.log('Изменений нет.');
    return 0;
  }
  if (plan.conflicts.length) {
    console.warn('Внимание! Импорт заменит существующие файлы:');
    for (const path of plan.conflicts) console.warn('  ' + path);
  }
  if (flags.get('dry-run') === true) {
    console.log('Предпросмотр. Файлы не изменены.');
    return 0;
  }
  if (plan.conflicts.length && flags.get('force') !== true) {
    console.log('Импорт отменён. Для замены конфликтов повторите команду с --force.');
    return 2;
  }
  applyConfigImport(plan, flags.get('force') === true);
  console.log(`Импортировано файлов: ${plan.changes.filter(change => change.action !== 'skip').length}.`);
  return 0;
}

async function commandTour(command: string | undefined, flags: Map<string, string | boolean>): Promise<number> {
  if (command === 'init') {
    const target = join(startDirectory(flags), CONFIG_DIR);
    const result = { created: 0, skipped: 0 };
    copyTree(TOUR_TEMPLATE_DIR, target, flags.get('force') === true, result);
    for (const file of ['bones.jpg', 'qa.md', 'flint.jpg']) {
      copyTemplateFile(join(TEMPLATE_DIR, 'agents', file), join(target, 'agents', file), false, result);
    }
    installTourWriter(target, flags.get('force') === true, result);
    console.log('Профиль туров ERP установлен в ' + target + '. Файлов: ' + result.created
      + ', пропущено: ' + result.skipped + '.');
    return 0;
  }

  if (command !== 'audit') throw new Error('Ожидается «pbmad tour init» или «pbmad tour audit»');

  const client = flagText(flags, 'client');
  if (!client) throw new Error('Укажите путь к клиенту ERP в --client');

  const url = new URL(flagText(flags, 'url') ?? 'http://localhost:8080');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password
    || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('В --url нужен адрес ERP без пути, параметров и учётных данных');
  }
  return runTourAudit({
    client,
    dir: requireProjectDir(flags),
    id: flagText(flags, 'id') ?? undefined,
    resume: flagText(flags, 'resume') ?? undefined,
    output: flagText(flags, 'out') ?? undefined,
    origin: url.origin
  });
}

function installTourWriter(target: string, force: boolean, result: { created: number; skipped: number }): void {
  const writer = join(target, 'agents', 'docs.md');
  const legacy = join(target, 'agents', 'erp-tour-auditor.md');
  copyTemplateFile(join(TEMPLATE_DIR, 'agents', 'docs.md'), writer,
    force || hasProfileHash(writer, LEGACY_DOCS_PROFILE_HASH), result);

  const { frontmatter } = parseDocument(readFileSync(writer, 'utf8'));
  if (!Array.isArray(frontmatter.skills) || !frontmatter.skills.includes('erp-tour')) {
    console.warn('Сохранён пользовательский профиль docs. Добавьте в него навык erp-tour и настройки контекста туров.');
    return;
  }
  const backup = legacy + '.bak';
  if (hasProfileHash(legacy, LEGACY_TOUR_PROFILE_HASH) && !existsSync(backup)) {
    renameSync(legacy, backup);
  }
}

function hasProfileHash(file: string, hash: string): boolean {
  if (!existsSync(file)) return false;
  const text = readFileSync(file, 'utf8').trim().replaceAll('\r\n', '\n');
  return createHash('sha256').update(text).digest('hex') === hash;
}

function commandList(flags: Map<string, string | boolean>): number {
  const snapshot = loadProject(requireProjectDir(flags), false);

  for (const pipeline of snapshot.pipelines) {
    console.log(`${pipeline.id} — ${pipeline.name}`);

    if (pipeline.when.length > 0) {
      console.log(`  когда: ${pipeline.when}`);
    }

    for (const step of pipeline.steps) {
      const executor = step.type === 'gate' ? (step.blocking ? 'гейт' : 'проверка') : step.agent ?? 'агент не указан';
      const needs = step.needs.length > 0 ? ` ← ${step.needs.join(', ')}` : '';

      console.log(`  - ${step.id}: ${step.name} [${executor}]${needs}`);
    }
  }

  printProblems(snapshot);

  return 0;
}

function commandCheck(flags: Map<string, string | boolean>): number {
  const snapshot = loadProject(requireProjectDir(flags), false);

  printProblems(snapshot);

  const errors = snapshot.problems.filter((problem) => problem.level === 'error').length;
  const warnings = snapshot.problems.length - errors;

  console.log(
    `Проверено: пайплайнов ${snapshot.pipelines.length}, агентов ${snapshot.agents.length}, правил ${snapshot.rules.length}. Ошибок: ${errors}, предупреждений: ${warnings}.`,
  );

  return errors > 0 ? 1 : 0;
}

function commandDoctor(flags: Map<string, string | boolean>): number {
  const report = diagnoseProject(startDirectory(flags));
  printDoctorReport(report);
  return report.errors > 0 ? 1 : 0;
}

async function commandRun(command: string[], flags: Map<string, string | boolean>, executable: string[]): Promise<number> {
  const dir = requireProjectDir(flags);
  const action = command[0];

  if (action === 'start') {
    return runStart(dir, command[1], flags);
  }

  if (action === 'step') {
    return runStep(dir, command.slice(1), flags);
  }

  if (action === 'ask') {
    const [, runId, stepId, ...questions] = command;
    if (!isRunId(runId) || !stepId) throw new Error('Ожидается: pbmad run ask <run> <step> <вопрос> [<вопрос> ...]');
    const clarification = askRunQuestions(dir, runId, stepId, questions);
    console.log(`Вопросы опубликованы на палубе. Шаг «${stepId}» ждёт ответа пользователя.`);
    console.log(`pbmad run answers ${runId} ${stepId} ${clarification.id} --wait`);
    return 0;
  }

  if (action === 'answers') {
    return runAnswers(dir, command[1], command[2], command[3], flags.get('wait') === true);
  }

  if (action === 'say') {
    const [, runId, stepId, ...text] = command;
    if (!isRunId(runId) || !stepId) throw new Error('Ожидается: pbmad run say <run> <step> <текст>');
    addRunMessage(dir, runId, stepId, text.join(' '));
    console.log(`Реплика опубликована · ${runId} / ${stepId}`);
    return 0;
  }

  if (action === 'verify') {
    const [, runId, stepId] = command;
    const [program, ...args] = executable;
    if (!isRunId(runId) || !stepId || command.length !== 3 || !program) {
      throw new Error('Ожидается: pbmad run verify <run> <step> -- <программа> [аргументы...]');
    }
    const check = flagText(flags, 'check');
    if (flags.has('check') && !check) throw new Error('Укажите имя проверки после --check');
    const result = await verifyRunStep({ dir, runId, stepId, command: [program, ...args], check: check ?? undefined });
    console.log(result.summary);
    return result.code;
  }

  if (action === 'context') {
    return runContext(dir, command[1], command[2]);
  }

  if (action === 'show') {
    return runShow(dir, command[1]);
  }

  if (action === 'pause' || action === 'resume' || action === 'cancel') {
    const control: RunControl = action === 'pause' ? 'paused' : action === 'resume' ? 'active' : 'cancelled';

    return runControl(dir, command[1], control);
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

  const { run, contexts } = startRunWithContext(snapshot, pipeline, flagText(flags, 'id') ?? undefined, {
    repo: flagText(flags, 'repo') ?? undefined,
    client: flagText(flags, 'client') ?? undefined,
    focus: flagText(flags, 'focus')?.split(','),
    handoff: flags.get('no-handoff') !== true,
    eagerContexts: flags.get('eager-contexts') === true,
  });

  console.log(`Запуск создан: ${run.id}`);
  console.log(`Пайплайн: ${pipeline.name}`);
  console.log(`Шаги: ${pipeline.steps.map((step) => step.id).join(', ')}`);
  for (const context of contexts) printContextPath(context);

  return 0;
}

function runStep(dir: string, args: string[], flags: Map<string, string | boolean>): number {
  const [runId, stepId, status] = args;

  if (runId === undefined || stepId === undefined || !isStepStatus(status)) {
    throw new Error(`Ожидается: pbmad run step <run> <step> <status>. Статусы: ${STEP_STATUSES.join(', ')}`);
  }
  const contextMode = flags.get('context');
  if (contextMode !== undefined && ((contextMode !== true && contextMode !== 'brief' && contextMode !== 'none') || status !== 'in_progress')) {
    throw new Error('Укажите --context, --context brief или --context none при in_progress');
  }

  const run = updateRunStep(dir, runId, stepId, {
    status,
    agent: flagText(flags, 'agent') ?? undefined,
    note: flagText(flags, 'note') ?? undefined,
    matrix: parseMatrixFlag(flagText(flags, 'matrix')),
    result: readStepResult(flags),
  }, { force: flags.get('force') === true });

  console.log(`${run.id} / ${stepId}: ${status}. Запуск: ${run.status}.`);
  if (status === 'in_progress' && contextMode !== 'none') {
    const context = refreshStepContext(dir, run, stepId, contextMode === 'brief');
    if (context) {
      if (contextMode !== undefined) process.stdout.write(context.text);
      else printContextPath(context);
    }
  }

  return 0;
}

function readStepResult(flags: Map<string, string | boolean>): unknown {
  if (flags.has('summary')) {
    if (flags.has('result')) throw new Error('Укажите один флаг: --summary или --result');
    const summary = flagText(flags, 'summary');
    if (!summary?.trim()) throw new Error('В --summary укажите краткий результат шага');
    return { summary };
  }
  if (!flags.has('result')) return undefined;

  const path = flagText(flags, 'result');
  const file = path ? statSync(path, { throwIfNoEntry: false }) : undefined;
  if (!path || !file?.isFile()) throw new Error('В --result укажите путь к существующему JSON-файлу');
  if (file.size > MAX_STEP_RESULT_FILE_BYTES) throw new Error(`Файл --result превышает ${MAX_STEP_RESULT_FILE_BYTES} байт`);

  const text = readFileSync(path, 'utf8');
  if (Buffer.byteLength(text) > MAX_STEP_RESULT_FILE_BYTES) throw new Error(`Файл --result превышает ${MAX_STEP_RESULT_FILE_BYTES} байт`);
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as unknown;
  } catch {
    throw new Error('В --result нужен корректный JSON');
  }
}

function printContextPath(context: NonNullable<ReturnType<typeof refreshStepContext>>): void {
  console.log(`Контекст (верхняя оценка ${context.tokensUpperBound}/${context.maxTokens} байт, примерно ${context.estimatedTokens} токенов): ${context.path}`);
}

function runContext(dir: string, runId: string | undefined, stepId: string | undefined): number {
  if (!isRunId(runId) || !stepId) {
    throw new Error('Ожидается: pbmad run context <run> <step>');
  }

  const run = readRun(runFile(dir, runId));
  if (!run) throw new Error(`Запуск "${runId}" не найден`);

  const context = refreshStepContext(dir, run, stepId);
  if (!context) throw new Error(`У шага "${stepId}" нет профиля агента`);

  process.stdout.write(context.text);
  return 0;
}

async function runAnswers(
  dir: string, runId: string | undefined, stepId: string | undefined, id: string | undefined, wait: boolean,
): Promise<number> {
  if (!isRunId(runId) || !stepId) throw new Error('Ожидается: pbmad run answers <run> <step> [<id вопросов>] [--wait]');

  const file = runFile(dir, runId);
  const deadline = performance.now() + (wait ? 30_000 : 0);
  do {
    const run = readRun(file);
    if (!run) throw new Error(`Запуск "${runId}" не найден`);
    if (run.control === 'cancelled') throw new Error(`Запуск "${runId}" отменён`);

    const rounds = Object.hasOwn(run.steps, stepId) ? run.steps[stepId]?.clarifications : undefined;
    const clarification = id === undefined ? rounds?.at(-1) : rounds?.find(item => item.id === id);
    if (!clarification) throw new Error(`У шага "${stepId}" нет такого набора вопросов`);
    id = clarification.id;
    if (clarification.answers !== null && run.control === 'active') {
      console.log(JSON.stringify(clarification, null, 2));
      return 0;
    }

    if (performance.now() >= deadline) {
      console.error(run.control === 'paused' ? 'Запуск на паузе.' : 'Шаг ждёт ответа пользователя на палубе.');
      return 2;
    }
    await delay(500);
  } while (true);
}

function runControl(dir: string, runId: string | undefined, control: RunControl): number {
  if (runId === undefined) {
    throw new Error('Укажите id запуска');
  }

  const run = setRunControl(dir, runId, control);

  console.log(`${run.id}: ${run.status}`);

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
    const questions = pendingClarification(state)?.questions;
    if (questions && run.control !== 'cancelled') {
      for (const question of questions) console.log(`    Вопрос пользователю: ${question}`);
    }
    if (state.result) console.log(`    Результат: ${state.result.summary}`);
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

    copyTemplateFile(from, to, force, result);
  }
}

function copyTemplateFile(from: string, to: string, force: boolean, result: { created: number; skipped: number }): void {
  if (existsSync(to) && !force) {
    result.skipped += 1;
    return;
  }

  cpSync(from, to);
  result.created += 1;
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
  const argv = process.argv.slice(2);
  const separator = argv.indexOf('--');
  const { command, flags } = parseArgs(separator === -1 ? argv : argv.slice(0, separator));
  const name = command[0] ?? 'help';

  switch (name) {
    case 'view':
      return commandView(flags);
    case 'serve':
      return commandServe(flags);
    case 'stop':
      return commandStop(flags);
    case 'projects':
      return commandProjects(flags);
    case 'init':
      return commandInit(flags);
    case 'config':
      return commandConfig(command.slice(1), flags);
    case 'list':
      return commandList(flags);
    case 'check':
      return commandCheck(flags);
    case 'doctor':
      return commandDoctor(flags);
    case 'clean': {
      const dryRun = flags.get('dry-run') === true;
      const result = cleanLocalRuns(requireProjectDir(flags), dryRun);
      if (dryRun) for (const file of result.files) console.log(file);
      console.log(`${dryRun ? 'К удалению' : 'Удалено'}: ${result.files.length} файлов, ${result.bytes} байт.`);
      return 0;
    }
    case 'tour':
      return commandTour(command[1], flags);
    case 'run':
      return commandRun(command.slice(1), flags, separator === -1 ? [] : argv.slice(separator + 1));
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
