import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'bun:test';

import { runtimeDir, runtimeRoot } from '../src/core/layout.js';
import { runContextDir } from '../src/core/context-store.js';
import { runsDir } from '../src/core/runs.js';

function project(): string {
  return mkdtempSync(join(tmpdir(), 'pbmad-state-'));
}

test('новый layout направляет runtime-данные в .pbmad/state', () => {
  const dir = join(project(), '.pbmad');
  mkdirSync(join(dir, 'state'), { recursive: true });
  writeFileSync(join(dir, 'state', 'layout.json'), '{"schemaVersion":1}');

  assert.equal(runtimeRoot(dir), join(dir, 'state'));
  assert.equal(runsDir(dir), join(dir, 'state', 'runs'));
  assert.equal(runContextDir(dir, 'demo',), join(dir, 'state', 'contexts', 'run-demo'));
  assert.equal(runtimeDir(dir, 'artifacts'), join(dir, 'state', 'artifacts'));
});

test('legacy runtime сохраняется при наличии старых каталогов', () => {
  const dir = join(project(), '.pbmad');
  mkdirSync(join(dir, 'state'), { recursive: true });
  writeFileSync(join(dir, 'state', 'layout.json'), '{"schemaVersion":1}');
  mkdirSync(join(dir, 'runs'), { recursive: true });

  assert.equal(runtimeRoot(dir), dir);
  assert.equal(runsDir(dir), join(dir, 'runs'));
  assert.equal(runContextDir(dir, 'demo'), join(dir, 'contexts', 'run-demo'));
});
