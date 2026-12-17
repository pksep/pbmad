import { cpSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'dist');
const publicDir = join(outDir, 'public');

mkdirSync(publicDir, { recursive: true });

await build({
  entryPoints: [join(root, 'src/cli.ts')],
  outfile: join(outDir, 'cli.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  sourcemap: true,
  banner: { js: '#!/usr/bin/env node' },
});

await build({
  entryPoints: [join(root, 'src/client/main.ts')],
  outfile: join(publicDir, 'app.js'),
  bundle: true,
  platform: 'browser',
  format: 'esm',
  target: 'es2022',
  sourcemap: true,
});

cpSync(join(root, 'src/client/index.html'), join(publicDir, 'index.html'));
cpSync(join(root, 'src/client/styles.css'), join(publicDir, 'styles.css'));

console.log('Сборка завершена: dist/cli.js, dist/public/');
