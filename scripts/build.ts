import { chmodSync, cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const outDir = join(root, 'dist');
const publicDir = join(outDir, 'public');

const FONT_SOURCES = [
  { package: '@fontsource-variable/ibm-plex-sans', style: 'wght.css' },
  { package: '@fontsource/ibm-plex-mono', style: '400.css' },
];

mkdirSync(publicDir, { recursive: true });

await Bun.build({
  entrypoints: [join(root, 'src/entry.ts')],
  outdir: outDir,
  naming: 'cli.js',
  target: 'bun',
  sourcemap: 'linked',
});

if (process.platform !== 'win32') {
  chmodSync(join(outDir, 'cli.js'), 0o755);
}

await Bun.build({
  entrypoints: [join(root, 'src/client/main.ts')],
  outdir: publicDir,
  naming: 'app.js',
  target: 'browser',
  sourcemap: 'linked',
});

copyFonts();
cpSync(join(root, 'src/client/index.html'), join(publicDir, 'index.html'));
cpSync(join(root, 'src/client/styles.css'), join(publicDir, 'styles.css'));

console.log('Сборка завершена: dist/cli.js, dist/public/');

function copyFonts(): void {
  const fontsDir = join(publicDir, 'fonts');

  mkdirSync(fontsDir, { recursive: true });

  const chunks = FONT_SOURCES.map(({ package: name, style }) => {
    const packageDir = join(root, 'node_modules', name);
    const css = readFileSync(join(packageDir, style), 'utf8').replace(
      /,\s*url\(\.\/files\/[^)]+\.woff\)\s*format\('woff'\)/g,
      '',
    );

    return css.replace(/url\(\.\/files\/([^)]+\.woff2)\)/g, (_match, file: string) => {
      cpSync(join(packageDir, 'files', file), join(fontsDir, file));

      return `url(/assets/fonts/${file})`;
    });
  });

  writeFileSync(join(publicDir, 'fonts.css'), chunks.join('\n'));
}
