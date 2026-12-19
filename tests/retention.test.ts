import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { latestTourContextEvidence, saveTourContextEvidence, TOUR_PIPELINE } from '../src/core/context-store.js';
import { cleanLocalRuns } from '../src/core/retention.js';
import { listRuns, runFile, writeRun } from '../src/core/runs.js';
import type { RunControl, StepStatus } from '../src/shared/types.js';

test('ограничивает историю и тяжёлые артефакты, сохраняет свежие находки и рабочие прогоны', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-retention-'));
  const dir = join(root, '.pbmad');
  const checkout = join(root, 'erp');
  const secondCheckout = join(root, 'other-erp');
  mkdirSync(checkout);
  mkdirSync(secondCheckout);

  function write(path: string, value = path): void {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, value);
  }

  function journal(id: string, day: number, status: StepStatus, pipeline: string, control: RunControl = 'active'): void {
    const time = new Date(Date.UTC(2026, 0, day)).toISOString();
    writeRun(dir, {
      id, pipeline, control, status, startedAt: time, updatedAt: time,
      steps: { step: { status, agent: null, note: '', startedAt: time, finishedAt: null, matrix: {} } },
    });
  }

  function audit(id: string, day: number, client: string, status: StepStatus = 'success', control: RunControl = 'active'): string {
    journal(id, day, status, TOUR_PIPELINE, control);
    const folder = join(dir, 'artifacts', id);
    write(join(folder, 'input.json'), JSON.stringify({ client, schemaVersion: 1 }));
    write(join(folder, 'inventory.json'));
    write(join(folder, 'findings.json'));
    write(join(folder, 'report.md'));
    if (status === 'success') {
      saveTourContextEvidence(dir, id, {
        client, revision: id, report: join(folder, 'report.md'), routes: 1, uncovered: 0, steps: 0,
        menuPassed: 0, checks: {}, rows: [],
      });
    }
    return folder;
  }

  const oldest = audit('oldest', 1, checkout);
  write(join(oldest, 'my-notes.md'));
  write(join(dir, 'contexts', 'run-oldest', 'step-audit.md'));
  const second = audit('other-baseline', 2, secondCheckout);
  const recent = [audit('first-recent', 40, checkout), audit('recent-failure', 41, checkout, 'failure'), audit('latest', 42, checkout)];
  const resumable = audit('resumable', 39, checkout, 'failure');
  const partial = audit('partial-failure', 43, checkout, 'failure');
  unlinkSync(join(partial, 'report.md'));
  const paused = audit('paused', 2, checkout, 'in_progress', 'paused');
  const locked = audit('locked', 1, checkout, 'failure');
  write(join(locked, 'audit.lock'));
  const external = join(root, 'archive');
  write(join(external, 'input.json'), JSON.stringify({ client: checkout, schemaVersion: 1 }));
  write(join(external, 'inventory.json'));
  journal('redirected', 1, 'success', TOUR_PIPELINE);
  try {
    symlinkSync(external, join(dir, 'artifacts', 'redirected'), 'junction');
  } catch (error) {
    if (!['EPERM', 'EACCES', 'ENOSYS'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error;
    t.diagnostic('Среда не разрешает создание ссылки на внешний каталог');
  }

  for (let index = 0; index < 32; index += 1) journal('demo-' + index, 5 + index, 'success', 'demo');

  const plan = cleanLocalRuns(dir, true);
  assert.ok(plan.files.includes('artifacts/oldest/inventory.json'));
  assert.ok(plan.files.includes('runs/oldest.json'));
  assert.ok(existsSync(join(oldest, 'inventory.json')));
  assert.deepEqual(cleanLocalRuns(dir), plan);

  assert.equal(existsSync(join(oldest, 'inventory.json')), false);
  assert.ok(existsSync(join(oldest, 'my-notes.md')));
  assert.equal(existsSync(runFile(dir, 'oldest')), false);
  assert.equal(existsSync(join(dir, 'contexts', 'run-oldest', 'step-audit.md')), false);
  assert.equal(existsSync(join(second, 'inventory.json')), false);
  assert.ok(existsSync(join(second, 'report.md')));
  assert.ok(recent.every(folder => existsSync(join(folder, 'inventory.json'))));
  assert.ok(existsSync(join(resumable, 'input.json')));
  assert.equal(existsSync(join(resumable, 'inventory.json')), false);
  assert.ok(existsSync(join(partial, 'input.json')));
  assert.equal(existsSync(join(partial, 'inventory.json')), false);
  assert.ok(existsSync(join(paused, 'inventory.json')));
  assert.ok(existsSync(join(locked, 'inventory.json')));
  assert.ok(existsSync(join(external, 'inventory.json')));

  const runs = listRuns(dir);
  assert.equal(latestTourContextEvidence(dir, runs, checkout, 'latest')?.runId, 'latest');
  assert.equal(latestTourContextEvidence(dir, runs, secondCheckout, 'other-baseline')?.runId, 'other-baseline');
  assert.equal(latestTourContextEvidence(dir, runs, checkout, 'first-recent'), null);
  assert.deepEqual(cleanLocalRuns(dir), { files: [], bytes: 0 });
});
