import type { RunContextScope, AuditContextRow, SavedTourContext, StoredTourEvidence, TourContextEvidence } from './types.js';
import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readJson, writeAtomic, writeJson } from './files.js';
import { runtimeDir } from './layout.js';

import type { Run, StepStatus } from '../shared/types.js';
import { isRecord } from '../shared/guards.js';
import { isRunId, isStepStatus } from '../shared/run-state.js';

const DEFAULT_SCOPE: RunContextScope = { client: null, focus: [] };
export const TOUR_PIPELINE = 'erp-tour-audit';

export function runContextDir(dir: string, runId: string): string {
  if (!isRunId(runId)) throw new Error('Некорректный id запуска');

  return join(runtimeDir(dir, 'contexts'), 'run-' + runId);
}

export function contextPath(dir: string, runId: string, stepId: string): string {
  return join(runContextDir(dir, runId), 'step-' + encodeURIComponent(stepId) + '.md');
}

export function saveRunContextScope(dir: string, runId: string, scope: RunContextScope): void {
  writeJson(join(runContextDir(dir, runId), 'scope.json'), scope, 0);
}

export function readRunContextScope(dir: string, runId: string): RunContextScope {
  const raw = readJson(join(runContextDir(dir, runId), 'scope.json'));
  if (!isRecord(raw) || (raw.client !== null && typeof raw.client !== 'string')) return DEFAULT_SCOPE;

  const focus = Array.isArray(raw.focus) ? raw.focus.filter((entry): entry is string => typeof entry === 'string') : [];
  return { client: raw.client, focus, ...(typeof raw.repo === 'string' ? { repo: raw.repo } : {}),
    ...(raw.handoff === false ? { handoff: false } : {}) };
}

export function writeStepContext(dir: string, runId: string, stepId: string, text: string): string {
  const file = contextPath(dir, runId, stepId);
  writeAtomic(file, text);
  return file;
}

export function canonicalClient(path: string): string {
  return realpathSync(resolve(path));
}

export function saveTourContextEvidence(dir: string, runId: string, evidence: TourContextEvidence): void {
  writeJson(tourEvidenceFile(dir, runId), evidence, 0);
}

export function tourEvidenceFile(dir: string, runId: string): string {
  return join(runContextDir(dir, runId), 'tour-audit.json');
}

function readTourEvidence(file: string): StoredTourEvidence | null {
  const raw = readJson(file);
  if (!isRecord(raw) || typeof raw.client !== 'string' || typeof raw.revision !== 'string'
    || typeof raw.report !== 'string' || typeof raw.routes !== 'number' || typeof raw.uncovered !== 'number'
    || typeof raw.steps !== 'number' || !Array.isArray(raw.rows) || !isRecord(raw.checks)) return null;

  return {
    client: raw.client, revision: raw.revision, report: raw.report, routes: raw.routes,
    uncovered: raw.uncovered, steps: raw.steps, rows: raw.rows, checks: raw.checks,
    menuPassed: typeof raw.menuPassed === 'number' ? raw.menuPassed : null,
  };
}

export function tourEvidenceClient(file: string): string | null {
  return readTourEvidence(file)?.client ?? null;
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
): SavedTourContext | null {
  const candidates = runs.filter(run => run.pipeline === TOUR_PIPELINE && run.status === 'success'
    && isRunId(run.id)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  for (const run of candidates) {
    const raw = readTourEvidence(tourEvidenceFile(dir, run.id));
    if (!raw || raw.client !== client || raw.revision !== revision) continue;

    return {
      ...raw, runId: run.id,
      checks: Object.fromEntries(Object.entries(raw.checks).filter((entry): entry is [string, StepStatus] => isStepStatus(entry[1]))),
      rows: raw.rows.map(parseRow).filter((row): row is AuditContextRow => row !== null),
    };
  }

  return null;
}
