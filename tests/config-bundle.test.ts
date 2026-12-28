import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'bun:test';

import { applyConfigImport, exportConfig, planConfigImport, readConfigBundle } from '../src/core/config-bundle.js';

function project(): string {
  return mkdtempSync(join(tmpdir(), 'pbmad-bundle-'));
}

function write(root: string, path: string, text: string): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

test('экспорт переносит только конфигурацию и импортирует её в новый проект', () => {
  const source = project();
  const config = join(source, '.pbmad');
  write(config, 'project.json', '{"name":"source"}\n');
  write(config, 'WORKFLOW.md', 'workflow\n');
  write(config, 'agents/dev.md', '---\nid: dev\n---\n');
  write(config, 'agents/dev.jpg', 'binary-avatar');
  write(config, 'rules/org.md', 'rule\n');
  write(config, 'pipelines/general.md', 'pipeline\n');
  write(config, 'state/layout.json', '{"schemaVersion":1}\n');
  write(config, 'state/.gitignore', '*\n');
  write(config, 'state/runs/old.json', 'local run\n');
  write(source, 'AGENTS.md', 'project instructions\n');

  const bundlePath = join(source, 'profile.json.gz');
  const exported = exportConfig(config, bundlePath);
  assert.equal(exported.files, 8);
  const bundle = readConfigBundle(bundlePath);
  assert.ok(bundle.files.some(file => file.path === 'agents/dev.jpg'));
  assert.ok(!bundle.files.some(file => file.path.startsWith('state/runs/')));

  const target = project();
  const plan = planConfigImport(target, bundlePath);
  assert.equal(plan.conflicts.length, 0);
  applyConfigImport(plan);
  assert.equal(readFileSync(join(target, '.pbmad', 'agents', 'dev.jpg'), 'utf8'), 'binary-avatar');
  assert.equal(readFileSync(join(target, '.pbmad', 'project.json'), 'utf8'), '{"name":"source"}\n');
  assert.equal(existsSync(join(target, 'AGENTS.md')), false);
});

test('импорт требует force для конфликтов и сохраняет dry-run без записи', () => {
  const source = project();
  const config = join(source, '.pbmad');
  write(config, 'project.json', '{"name":"source"}\n');
  write(config, 'agents/dev.md', 'from bundle\n');
  const bundlePath = join(source, 'profile.json');
  exportConfig(config, bundlePath);

  const target = project();
  write(join(target, '.pbmad'), 'agents/dev.md', 'local edit\n');
  const plan = planConfigImport(target, bundlePath);
  assert.deepEqual(plan.conflicts, ['.pbmad/agents/dev.md']);
  assert.throws(() => applyConfigImport(plan), /конфликтующ/);
  assert.equal(readFileSync(join(target, '.pbmad', 'agents', 'dev.md'), 'utf8'), 'local edit\n');
  applyConfigImport(plan, true);
  assert.equal(readFileSync(join(target, '.pbmad', 'agents', 'dev.md'), 'utf8'), 'from bundle\n');
});

test('импорт отклоняет путь за пределами .pbmad', () => {
  const source = project();
  const bundle = {
    schemaVersion: 1,
    kind: 'pbmad-config',
    createdAt: new Date().toISOString(),
    files: [{ path: '../outside.txt', encoding: 'base64', data: '', sha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' }],
  };
  const file = join(source, 'bad.json');
  writeFileSync(file, JSON.stringify(bundle));
  assert.throws(() => readConfigBundle(file), /некорректный путь/);
});
