import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'bun:test';

import { loadProject } from '../src/core/project.js';

test('init устанавливает профили, а личные пайплайны создаются и обновляются отдельно', () => {
  const root = mkdtempSync(join(tmpdir(), 'pbmad-init-'));
  const dir = join(root, '.pbmad');
  const entry = fileURLToPath(new URL('../src/entry.ts', import.meta.url));

  function init(...flags: string[]): void {
    const result = spawnSync(process.execPath, [entry, 'init', '--dir', root, ...flags], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
  }

  init();
  const project = loadProject(dir);
  assert.ok(project.agents.some(agent => agent.id === 'analyst'));
  assert.ok(project.rules.some(rule => rule.id === 'frontend'));
  assert.deepEqual(project.pipelines, []);
  assert.equal(readFileSync(join(dir, 'pipelines', '.gitignore'), 'utf8'), '*\n!.gitignore\n');

  const personal = join(dir, 'pipelines', 'ui-bugfix.md');
  const content = '---\nid: ui-bugfix\nname: Мой сценарий\nsteps: [{ id: read, agent: analyst }]\n---\n\n## read\n\nПроверь задачу.\n';
  writeFileSync(personal, content);
  init('--force');

  assert.equal(readFileSync(personal, 'utf8'), content);
  const updated = loadProject(dir);
  assert.deepEqual(updated.pipelines.map(pipeline => pipeline.name), ['Мой сценарий']);
  assert.deepEqual(updated.problems, []);
});
