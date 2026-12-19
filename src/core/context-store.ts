import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import type { Run, StepStatus } from '../shared/types.js';
import { isRecord } from '../shared/guards.js';
import { isStepStatus } from './runs.js';

export interface RunContextScope {
  client: string | null;
  focus: string[];
}

export interface AuditContextRow {
  group: string;
  rule: string;
  file: string;
  line: number | null;
  title: string;
  message: string;
  references: string[];
}

export interface TourContextEvidence {
  client: string;
  revision: string;
  report: string;
  routes: number;
  uncovered: number;
  steps: number;
  menuPassed: number | null;
  checks: Record<string, StepStatus>;
  rows: AuditContextRow[];
}

const SAFE_RUN_ID = /^[A-Za-z0-9._-]+$/;
const DEFAULT_SCOPE: RunContextScope = { client: null, focus: [] };

function dataDir(dir: string, runId: string): string {
  if (!SAFE_RUN_ID.test(runId)) throw new Error('Некорректный id запуска');

  return join(dir, 'contexts', 'run-' + runId);
}

export function contextPath(dir: string, runId: string, stepId: string): string {
  return join(dataDir(dir, runId), 'step-' + encodeURIComponent(stepId) + '.md');
}

function writeAtomic(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  const temporary = file + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, text, 'utf8');
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

export function saveRunContextScope(dir: string, runId: string, scope: RunContextScope): void {
  writeAtomic(join(dataDir(dir, runId), 'scope.json'), JSON.stringify(scope) + '\n');
}

export function readRunContextScope(dir: string, runId: string): RunContextScope {
  const raw = readJson(join(dataDir(dir, runId), 'scope.json'));
  if (!isRecord(raw) || (raw.client !== null && typeof raw.client !== 'string')) return DEFAULT_SCOPE;

  const focus = Array.isArray(raw.focus) ? raw.focus.filter((entry): entry is string => typeof entry === 'string') : [];
  return { client: raw.client, focus };
}

export function writeStepContext(dir: string, runId: string, stepId: string, text: string): string {
  const file = contextPath(dir, runId, stepId);
  writeAtomic(file, text);
  return file;
}

export function canonicalClient(path: string): string {
  return realpathSync(resolve(path));
}

export function cleanCheckoutRevision(client: string): string | null {
  const git = (args: string[]): string => execFileSync('git', ['--no-optional-locks', ...args], {
    cwd: client, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true
  }).trim();
  try {
    return git(['status', '--porcelain', '--untracked-files=normal', '--', '.', ':(exclude,top).pbmad'])
      ? null : git(['rev-parse', '--verify', 'HEAD']);
  } catch {
    return null;
  }
}

export function saveTourContextEvidence(dir: string, runId: string, evidence: TourContextEvidence): void {
  writeAtomic(join(dataDir(dir, runId), 'tour-audit.json'), JSON.stringify(evidence) + '\n');
}

function parseRow(value: unknown): AuditContextRow | null {
  if (!isRecord(value) || typeof value.group !== 'string' || typeof value.rule !== 'string'
    || typeof value.file !== 'string' || typeof value.title !== 'string' || typeof value.message !== 'string') {
    return null;
  }
  return {
    group: value.group, rule: value.rule, file: value.file, title: value.title, message: value.message,
    line: typeof value.line === 'number' ? value.line : null,
    references: Array.isArray(value.references)
      ? value.references.filter((reference): reference is string => typeof reference === 'string')
      : [],
  };
}

export function latestTourContextEvidence(
  dir: string, runs: Run[], client: string, revision: string,
): (TourContextEvidence & { runId: string }) | null {
  const candidates = runs.filter(run => run.pipeline === 'erp-tour-audit' && run.status === 'success'
    && SAFE_RUN_ID.test(run.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  for (const run of candidates) {
    const raw = readJson(join(dataDir(dir, run.id), 'tour-audit.json'));
    if (!isRecord(raw) || raw.client !== client || raw.revision !== revision || typeof raw.report !== 'string'
      || typeof raw.routes !== 'number' || typeof raw.uncovered !== 'number' || typeof raw.steps !== 'number'
      || !Array.isArray(raw.rows) || !isRecord(raw.checks)) continue;

    return {
      runId: run.id, client, revision, report: raw.report, routes: raw.routes, uncovered: raw.uncovered, steps: raw.steps,
      menuPassed: typeof raw.menuPassed === 'number' ? raw.menuPassed : null,
      checks: Object.fromEntries(Object.entries(raw.checks).filter((entry): entry is [string, StepStatus] => isStepStatus(entry[1]))),
      rows: raw.rows.map(parseRow).filter((row): row is AuditContextRow => row !== null),
    };
  }

  return null;
}
