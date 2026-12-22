import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { basename, join } from 'node:path';

import { isRecord } from '../shared/guards.js';
import { writeAtomic } from './files.js';
import { CONFIG_DIR } from './project.js';

const START = '<!-- pbmad:start -->';
const END = '<!-- pbmad:end -->';
const INSTRUCTION = 'Каждую задачу проекта выполняй через PBMAD. Перед началом прочитай и выполни инструкции из `.pbmad/WORKFLOW.md`.';

interface InitChange {
  path: string;
  before: Buffer | undefined;
  after: Buffer;
  action: 'create' | 'replace' | 'append';
}

export interface InitPlan {
  root: string;
  changes: InitChange[];
}

// Проверяем и каталоги, чтобы init не менял файлы за пределами проекта через ссылки.
function currentFile(root: string, path: string): Buffer | undefined {
  const parts = path.split('/');
  let file = root;

  for (const [index, part] of parts.entries()) {
    file = join(file, part);
    const stat = lstatSync(file, { throwIfNoEntry: false });

    if (!stat) return undefined;
    if (stat.isSymbolicLink() || (index === parts.length - 1 ? !stat.isFile() : !stat.isDirectory())) {
      throw new Error(`Проверьте путь ${file}. Ожидается обычный файл или каталог без ссылок.`);
    }
  }

  return readFileSync(file);
}

function agentInstructions(before: Buffer | undefined): string {
  const text = before?.toString('utf8') ?? '';
  if (before && !Buffer.from(text).equals(before)) {
    throw new Error('Сохраните AGENTS.md в UTF-8 и повторите init.');
  }

  const newline = text.includes('\r\n') ? '\r\n' : '\n';
  const block = [START, INSTRUCTION, END].join(newline);
  const start = text.indexOf(START);
  const end = text.indexOf(END);

  if (start === -1 && end === -1) {
    const separator = !text ? '' : text.endsWith('\n') ? newline : newline.repeat(2);

    return text + separator + block + newline;
  }

  if (start === -1 || end < start || start !== text.lastIndexOf(START) || end !== text.lastIndexOf(END)) {
    throw new Error(`Проверьте границы блока PBMAD в AGENTS.md (${START} и ${END}).`);
  }

  return text.slice(0, start) + block + text.slice(end + END.length);
}

function* templatePaths(source: string, prefix = ''): Generator<string> {
  for (const entry of readdirSync(source, { withFileTypes: true })) {
    const path = prefix + entry.name;

    if (entry.isDirectory()) {
      yield* templatePaths(join(source, entry.name), path + '/');
    } else if (entry.isFile()) {
      yield path;
    }
  }
}

function sameContent(path: string, before: Buffer, after: Buffer): boolean {
  if (before.equals(after)) return true;
  if (!path.endsWith('.md')) return false;

  return before.toString().replaceAll('\r\n', '\n') === after.toString().replaceAll('\r\n', '\n');
}

export function planInit(root: string, template: string): InitPlan {
  const changes: InitChange[] = [];

  for (const file of templatePaths(template)) {
    const path = CONFIG_DIR + '/' + file;
    const before = currentFile(root, path);
    if (file === 'project.json' && before) continue;

    let after = readFileSync(join(template, file));
    if (file === 'project.json') {
      const project: unknown = JSON.parse(after.toString());
      if (!isRecord(project)) throw new Error('Некорректный шаблон project.json');

      after = Buffer.from(JSON.stringify({ ...project, name: basename(root) }, null, 2) + '\n');
    }

    if (before && sameContent(path, before, after)) continue;

    changes.push({ path, before, after, action: before ? 'replace' : 'create' });
  }

  const ignore = CONFIG_DIR + '/pipelines/.gitignore';
  if (!currentFile(root, ignore)) {
    changes.push({ path: ignore, before: undefined, after: Buffer.from('*\n!.gitignore\n'), action: 'create' });
  }

  const before = currentFile(root, 'AGENTS.md');
  const after = Buffer.from(agentInstructions(before));
  if (!before?.equals(after)) {
    const action = !before ? 'create' : before.includes(START) ? 'replace' : 'append';

    changes.push({ path: 'AGENTS.md', before, after, action });
  }

  return { root, changes };
}

export function applyInit({ root, changes }: InitPlan): void {
  // Пока пользователь читал список, файлы мог изменить редактор.
  for (const { path, before } of changes) {
    const actual = currentFile(root, path);

    if (before ? !actual?.equals(before) : actual !== undefined) {
      throw new Error(`Файл ${path} изменился после проверки. Повторите pbmad init.`);
    }
  }

  for (const { path, after } of changes) {
    writeAtomic(join(root, path), after);
  }
}
