import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sidebarPipelines } from '../src/client/selectors.js';
import type { ProjectSnapshot, Run, RunControl, StepStatus } from '../src/shared/types.js';

test('пайплайны с активным запуском идут первыми, затем по дате последнего завершения', () => {
  const date = (hour: number): string => new Date(Date.UTC(2026, 11, 21, hour)).toISOString();
  function run(
    pipeline: string, start: number, updated: number, status: StepStatus, finished: number | null,
    control: RunControl = 'active',
  ): Run {
    return {
      id: `${pipeline}-${start}`, pipeline, control,
      status: control === 'active' ? status : control,
      startedAt: date(start), updatedAt: date(updated),
      steps: {
        build: {
          status, startedAt: date(start), finishedAt: finished === null ? null : date(finished),
          agent: null, note: '', matrix: {},
        },
      },
    };
  }

  const snapshot: ProjectSnapshot = {
    name: 'Проект', root: '', dir: '', agents: [], rules: [], repos: [], problems: [],
    pipelines: ['unused-a', 'earlier', 'recent', 'paused', 'cancelled', 'active', 'unused-b'].map(id => ({
      id, name: id, file: '', description: '', when: '', rules: [], steps: [],
    })),
    runs: [
      run('active', 12, 12, 'waiting', null),
      run('paused', 11, 13, 'in_progress', null, 'paused'),
      run('cancelled', 10, 11, 'in_progress', null, 'cancelled'),
      run('recent', 7, 9, 'success', 9),
      run('earlier', 6, 14, 'failure', 8),
      run('recent', 1, 10, 'success', 10),
    ],
  };

  const rows = sidebarPipelines(snapshot);
  assert.deepEqual(rows.map(({ pipeline }) => pipeline.id), [
    'active', 'paused', 'cancelled', 'recent', 'earlier', 'unused-a', 'unused-b',
  ]);
  assert.equal(rows.find(({ pipeline }) => pipeline.id === 'recent')?.run?.id, 'recent-7');
  assert.equal(snapshot.pipelines[0]?.id, 'unused-a');
});
