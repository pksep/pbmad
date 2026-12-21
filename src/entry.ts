#!/usr/bin/env bun
import { spawnSync } from 'node:child_process';

if (process.versions.bun) {
  await import('./cli.js');
} else {
  // Ранее установленные команды могут явно запускать dist/cli.js через Node.js.
  const result = spawnSync('bun', process.argv.slice(1), { stdio: 'inherit' });

  if (result.error) {
    console.error(`Не удалось запустить Bun. Проверьте установку и PATH. ${result.error.message}`);
  }

  process.exitCode = result.status ?? 1;
}
