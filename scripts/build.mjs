import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { build } from 'esbuild';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outDir = join(root, 'dist');
const publicDir = join(outDir, 'public');

const FONT_SOURCES = [
  { package: '@fontsource-variable/ibm-plex-sans', style: 'wght.css' },
  { package: '@fontsource/ibm-plex-mono', style: '400.css' },
];

mkdirSync(publicDir, { recursive: true });

await build({
  entryPoints: [join(root, 'src/cli.ts')],
  outfile: join(outDir, 'cli.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  sourcemap: true,
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as createPbmadRequire } from 'node:module';\nconst require = createPbmadRequire(import.meta.url);" },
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

copyFonts();
cpSync(join(root, 'src/client/index.html'), join(publicDir, 'index.html'));
cpSync(join(root, 'src/client/styles.css'), join(publicDir, 'styles.css'));

console.log('Сборка завершена: dist/cli.js, dist/public/');

function copyFonts() {
  const fontsDir = join(publicDir, 'fonts');

  mkdirSync(fontsDir, { recursive: true });

  const chunks = FONT_SOURCES.map(({ package: name, style }) => {
    const packageDir = join(root, 'node_modules', name);
    const css = readFileSync(join(packageDir, style), 'utf8').replace(
      /,\s*url\(\.\/files\/[^)]+\.woff\)\s*format\('woff'\)/g,
      '',
    );

    return css.replace(/url\(\.\/files\/([^)]+\.woff2)\)/g, (_match, file) => {
      cpSync(join(packageDir, 'files', file), join(fontsDir, file));

      return `url(/assets/fonts/${file})`;
    });
  });

  writeFileSync(join(publicDir, 'fonts.css'), chunks.join('\n'));
}
