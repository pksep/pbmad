import type { CleanupResult } from './types.js';
import { closeSync, existsSync, lstatSync, openSync, readdirSync, rmdirSync, unlinkSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';

import { isRunFinished, isRunId } from '../shared/run-state.js';
import { isRecord } from '../shared/guards.js';
import type { Run } from '../shared/types.js';
import { runContextDir, TOUR_PIPELINE, tourEvidenceClient, tourEvidenceFile } from './context-store.js';
import { readJson } from './files.js';
import { runtimeDir } from './layout.js';
import { listRuns, readRun, runFile, runLockFile } from './runs.js';

const FULL_AUDITS = 3;
const RECENT_RUNS = 30;
const AUDIT_FILES = ['input.json', 'inventory.json', 'findings.json', 'review.json', 'report.md', 'metrics.json', 'menu-test.log'];

function isDirectory(path: string): boolean {
  return lstatSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function isFinal(run: Run): boolean {
  if (run.control === 'cancelled') return true;
  if (run.control === 'paused') return false;
  return isRunFinished(run) || (run.pipeline === TOUR_PIPELINE && run.status === 'failure'
    && !Object.values(run.steps).some(step => step.status === 'in_progress'));
}

function hasAuditManifest(path: string): boolean {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false;
  const manifest = readJson(path);
  return isRecord(manifest) && manifest.schemaVersion === 1 && typeof manifest.client === 'string'
    && isAbsolute(manifest.client);
}

function removeFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
  }
}

function removeEmptyDir(path: string): void {
  try {
    rmdirSync(path);
  } catch (error) {
    if (!['ENOENT', 'ENOTEMPTY', 'EEXIST'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
  }
}

export function cleanLocalRuns(dir: string, dryRun = false, snapshot?: Run[]): CleanupResult {
  const result: CleanupResult = { files: [], bytes: 0 };
  dir = resolve(dir);
  const runsDirectory = runtimeDir(dir, 'runs');
  if (!isDirectory(dir) || !isDirectory(runsDirectory)) return result;

  const contexts = isDirectory(runtimeDir(dir, 'contexts'));
  const artifacts = isDirectory(runtimeDir(dir, 'artifacts'));
  const runs = (snapshot ?? listRuns(dir)).filter(run => isRunId(run.id) && !run.id.startsWith('.') && isFinal(run))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id));
  const entries = runs.map(run => {
    const folder = join(runtimeDir(dir, 'artifacts'), run.id);
    return { run, folder, hasArtifacts: artifacts && run.pipeline === TOUR_PIPELINE && isDirectory(folder)
      && hasAuditManifest(join(folder, 'input.json')) };
  });
  const full = new Set(entries.filter(({ folder, hasArtifacts }) => hasArtifacts
    && ['inventory.json', 'findings.json', 'report.md'].every(file => lstatSync(join(folder, file), { throwIfNoEntry: false })?.isFile()))
    .slice(0, FULL_AUDITS).map(({ run }) => run.id));
  const evidence = new Set<string>();
  const clients = new Set<string>();
  for (const { run } of entries) {
    if (!contexts || run.pipeline !== TOUR_PIPELINE || run.status !== 'success' || !isDirectory(runContextDir(dir, run.id))) continue;

    const file = tourEvidenceFile(dir, run.id);
    const client = lstatSync(file, { throwIfNoEntry: false })?.isFile() ? tourEvidenceClient(file) : null;
    if (!client || !isAbsolute(client) || !existsSync(client) || clients.has(client)) continue;

    clients.add(client);
    evidence.add(run.id);
  }

  function discard(path: string): void {
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat?.isFile()) return;

    if (!dryRun) removeFile(path);
    result.files.push(relative(dir, path).replaceAll('\\', '/'));
    result.bytes += stat.size;
  }

  for (const [index, { run, folder, hasArtifacts }] of entries.entries()) {
    const keepAudit = full.has(run.id);
    const keepEvidence = evidence.has(run.id);
    const keepRun = index < RECENT_RUNS || keepAudit || keepEvidence;
    const journal = runFile(dir, run.id);
    const contextDir = runContextDir(dir, run.id);
    const removeArtifacts = hasArtifacts && !keepAudit && AUDIT_FILES.some(file => {
      if ((file === 'input.json' && keepRun) || (file === 'report.md' && keepEvidence)) return false;
      return lstatSync(join(folder, file), { throwIfNoEntry: false })?.isFile();
    });
    const hasContext = contexts && isDirectory(contextDir);
    const removeEvidence = !keepEvidence && hasContext
      && lstatSync(tourEvidenceFile(dir, run.id), { throwIfNoEntry: false })?.isFile();
    if (keepRun && !removeArtifacts && !removeEvidence) continue;

    const lockFile = join(folder, 'audit.lock');
    const journalLockFile = runLockFile(dir, run.id);
    if ((hasArtifacts && existsSync(lockFile)) || existsSync(journalLockFile)) continue;

    let lock: number | undefined;
    if (!dryRun && hasArtifacts && !keepAudit) {
      try {
        lock = openSync(lockFile, 'wx');
      } catch (error) {
        if (['EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) continue;
        throw error;
      }
    }

    let journalLock: number | undefined;
    try {
      if (!dryRun) {
        try {
          journalLock = openSync(journalLockFile, 'wx');
        } catch (error) {
          if (['EEXIST', 'ENOENT'].includes((error as NodeJS.ErrnoException).code ?? '')) continue;
          throw error;
        }
      }
      const current = lstatSync(journal, { throwIfNoEntry: false })?.isFile() ? readRun(journal) : null;
      if (!current || current.id !== run.id || current.updatedAt !== run.updatedAt || !isFinal(current)) continue;

      if (removeArtifacts) {
        for (const file of AUDIT_FILES) {
          if ((file === 'input.json' && keepRun) || (file === 'report.md' && keepEvidence)) continue;
          discard(join(folder, file));
        }
      }
      if (hasContext) {
        if (removeEvidence) discard(tourEvidenceFile(dir, run.id));
        if (!keepRun) {
          discard(join(contextDir, 'scope.json'));
          for (const file of readdirSync(contextDir)) {
            if (/^(?:step-.+\.md|verify-.+\.log)$/.test(file)) discard(join(contextDir, file));
          }
          if (!dryRun) removeEmptyDir(contextDir);
        }
      }
      if (!keepRun) discard(journal);
    } finally {
      if (journalLock !== undefined) {
        closeSync(journalLock);
        removeFile(journalLockFile);
      }
      if (lock !== undefined) {
        closeSync(lock);
        removeFile(lockFile);
        if (!keepRun) removeEmptyDir(folder);
      }
    }
  }
  return result;
}

export function maintainLocalRuns(dir: string, snapshot?: Run[]): void {
  try {
    cleanLocalRuns(dir, false, snapshot);
  } catch (error) {
    console.warn('Не удалось очистить локальные данные PBMAD: ' + (error instanceof Error ? error.message : String(error)));
  }
}
