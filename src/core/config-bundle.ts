import { gunzipSync, gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

import { writeAtomic } from './files.js';

const BUNDLE_SCHEMA_VERSION = 1;
const CONFIG_FILES = ['project.json', 'WORKFLOW.md', 'manifest.json'];
const CONFIG_DIRECTORIES = ['agents', 'pipelines', 'rules', 'skills'];
const STATE_FILES = ['state/.gitignore', 'state/layout.json'];

interface ConfigBundleFile {
  path: string;
  encoding: 'base64';
  data: string;
  sha256: string;
}

interface ConfigBundle {
  schemaVersion: number;
  kind: 'pbmad-config';
  createdAt: string;
  files: ConfigBundleFile[];
}

export interface ConfigBundleChange {
  path: string;
  action: 'create' | 'replace' | 'skip';
}

export interface ConfigBundleImportPlan {
  root: string;
  changes: ConfigBundleChange[];
  conflicts: string[];
  files: ConfigBundleFile[];
}

function normalized(path: string): string {
  return path.replaceAll('\\', '/');
}

function isPortablePath(path: string): boolean {
  if (!path || path.startsWith('/') || path.includes('..') || path.includes('\0')) return false;
  return CONFIG_FILES.includes(path)
    || STATE_FILES.includes(path)
    || CONFIG_DIRECTORIES.some(directory => path.startsWith(directory + '/'));
}

function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

function collectFiles(root: string, directory: string, output: string[]): void {
  const path = join(root, directory);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return;
  if (!stat.isDirectory()) throw new Error(`Ожидался каталог конфигурации: ${directory}`);

  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const relativePath = normalized(join(directory, entry.name));
    const file = join(root, relativePath);
    if (entry.isDirectory()) {
      collectFiles(root, relativePath, output);
    } else if (entry.isFile()) {
      output.push(relativePath);
    } else {
      throw new Error(`Ссылки и специальные файлы нельзя экспортировать: ${relativePath}`);
    }
    if (lstatSync(file).isSymbolicLink()) {
      throw new Error(`Ссылки и специальные файлы нельзя экспортировать: ${relativePath}`);
    }
  }
}

function bundleFiles(dir: string): string[] {
  const files = [...CONFIG_FILES, ...STATE_FILES];
  for (const directory of CONFIG_DIRECTORIES) collectFiles(dir, directory, files);
  return [...new Set(files)].filter(path => lstatSync(join(dir, path), { throwIfNoEntry: false })?.isFile());
}

function assertSafeDestination(root: string, path: string): void {
  let current = join(root, '.pbmad');
  const configStat = lstatSync(current, { throwIfNoEntry: false });
  if (configStat?.isSymbolicLink()) throw new Error('Путь назначения содержит ссылку: .pbmad');
  if (configStat && !configStat.isDirectory()) throw new Error('Путь назначения .pbmad не является каталогом');
  const parts = path.split('/');
  const last = parts.at(-1);
  for (const part of parts) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (stat?.isSymbolicLink()) throw new Error(`Путь назначения содержит ссылку: .pbmad/${path}`);
    if (stat && part !== last && !stat.isDirectory()) {
      throw new Error(`Путь назначения содержит файл вместо каталога: .pbmad/${path}`);
    }
  }
}

function parseBundle(data: Uint8Array): ConfigBundle {
  let parsed: unknown;
  try {
    const raw = Buffer.from(data);
    const text = raw.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b]))
      ? gunzipSync(raw).toString('utf8') : raw.toString('utf8');
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`Не удалось прочитать bundle PBMAD: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!isRecord(parsed) || parsed.kind !== 'pbmad-config' || parsed.schemaVersion !== BUNDLE_SCHEMA_VERSION
    || !Array.isArray(parsed.files) || typeof parsed.createdAt !== 'string') {
    throw new Error(`Неподдерживаемый bundle PBMAD. Ожидается schemaVersion=${BUNDLE_SCHEMA_VERSION}.`);
  }

  const files: ConfigBundleFile[] = [];
  const seen = new Set<string>();
  for (const item of parsed.files) {
    if (!isRecord(item) || typeof item.path !== 'string' || item.encoding !== 'base64'
      || typeof item.data !== 'string' || typeof item.sha256 !== 'string' || !isPortablePath(item.path)) {
      throw new Error('Bundle содержит некорректный путь или содержимое файла.');
    }
    const path = normalized(item.path);
    if (seen.has(path)) throw new Error(`Bundle содержит дубликат файла: ${path}`);
    seen.add(path);
    let bytes: Buffer;
    try {
      bytes = Buffer.from(item.data, 'base64');
    } catch {
      throw new Error(`Bundle содержит некорректный base64: ${path}`);
    }
    if (sha256(bytes) !== item.sha256) throw new Error(`Повреждено содержимое файла в bundle: ${path}`);
    files.push({ path, encoding: 'base64', data: item.data, sha256: item.sha256 });
  }
  return { schemaVersion: BUNDLE_SCHEMA_VERSION, kind: 'pbmad-config', createdAt: parsed.createdAt, files };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function exportConfig(dir: string, output: string): { path: string; files: number; bytes: number } {
  const root = resolve(dir);
  const files = bundleFiles(root).map(path => {
    const data = readFileSync(join(root, path));
    return { path, encoding: 'base64' as const, data: data.toString('base64'), sha256: sha256(data) };
  });
  if (!files.length) throw new Error('В проекте нет переносимой конфигурации PBMAD.');
  const bundle: ConfigBundle = { schemaVersion: BUNDLE_SCHEMA_VERSION, kind: 'pbmad-config', createdAt: new Date().toISOString(), files };
  const data = JSON.stringify(bundle, null, 2) + '\n';
  const outputPath = resolve(output);
  const bytes = outputPath.endsWith('.gz') || outputPath.endsWith('.tgz')
    ? gzipSync(Buffer.from(data)) : Buffer.from(data);
  writeAtomic(outputPath, bytes);
  return { path: outputPath, files: files.length, bytes: bytes.byteLength };
}

export function readConfigBundle(file: string): ConfigBundle {
  return parseBundle(readFileSync(resolve(file)));
}

export function planConfigImport(root: string, file: string): ConfigBundleImportPlan {
  const target = resolve(root);
  const bundle = readConfigBundle(file);
  const changes: ConfigBundleChange[] = [];
  const conflicts: string[] = [];
  for (const entry of bundle.files) {
    assertSafeDestination(target, entry.path);
    const destination = join(target, '.pbmad', entry.path);
    const existing = lstatSync(destination, { throwIfNoEntry: false });
    if (existing && !existing.isFile()) throw new Error(`Путь назначения не является файлом: .pbmad/${entry.path}`);
    if (!existing) {
      changes.push({ path: '.pbmad/' + entry.path, action: 'create' });
      continue;
    }
    const current = readFileSync(destination);
    if (sha256(current) === entry.sha256) changes.push({ path: '.pbmad/' + entry.path, action: 'skip' });
    else {
      changes.push({ path: '.pbmad/' + entry.path, action: 'replace' });
      conflicts.push('.pbmad/' + entry.path);
    }
  }
  return { root: target, changes, conflicts, files: bundle.files };
}

export function applyConfigImport(plan: ConfigBundleImportPlan, force = false): void {
  if (plan.conflicts.length && !force) {
    throw new Error('Импорт содержит конфликтующие файлы. Используйте --force после проверки списка.');
  }
  for (const entry of plan.files) {
    assertSafeDestination(plan.root, entry.path);
    const destination = join(plan.root, '.pbmad', entry.path);
    const change = plan.changes.find(item => item.path === '.pbmad/' + entry.path);
    if (!change || change.action === 'skip') continue;
    writeAtomic(destination, Buffer.from(entry.data, 'base64'));
  }
}
