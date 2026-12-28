import { existsSync, readdirSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

import { isRecord } from '../shared/guards.js';
import type { ProjectContextSection } from '../shared/types.js';
import { readJson } from './files.js';
import { checkoutState, trackedFiles } from './git.mjs';
import type { ProjectFacts, RunContextScope } from './types.js';

const SOURCE_PATHS = [
  'src/router/routes.ts', 'src/router/index.ts', 'src/index.ts', 'src/main.ts',
  'src/views', 'src/components', 'src/stores', 'src/api', 'src/services',
  'src/client', 'src/core', 'src/server', 'packages', 'src',
];
const NEST_SOURCE_PATHS = [
  'src/main.ts', 'src/app.module.ts', 'src/modules', 'src/worker-app.module.ts',
  'src/configs', 'packages/zod-shared', 'migrations', 'src/utils',
];
const DOC_PATHS = ['README.md', 'docs', 'CHANGELOG.md', 'doc', '.github/pull_request_template.md', '.github/workflows'];
const LOCKFILES = { bun: ['bun.lock', 'bun.lockb'], pnpm: ['pnpm-lock.yaml'], yarn: ['yarn.lock'], npm: ['package-lock.json'] };

export function projectTarget(root: string, scope: RunContextScope, repo: string | null): string {
  if (repo) {
    const candidate = resolve(root, repo);
    if (statSync(candidate, { throwIfNoEntry: false })?.isDirectory()) return candidate;
    if (scope.client && basename(scope.client) === basename(repo.replaceAll('\\', '/'))) return scope.client;
  }
  return scope.repo ?? scope.client ?? root;
}

function inheritedPaths(root: string): string[] {
  const paths = [root];
  if (existsSync(join(root, '.git'))) return paths;

  for (let parent = dirname(root); parent !== dirname(parent); parent = dirname(parent)) {
    if (existsSync(join(parent, '.git'))) {
      paths.push(parent);
      break;
    }
  }
  return paths;
}

function packageManager(paths: string[], manifest: Record<string, unknown> | null): string | null {
  const declared = isRecord(manifest) ? manifest.packageManager : null;
  if (typeof declared === 'string' && /^(bun|pnpm|yarn|npm)@[\w.+-]+$/.test(declared)) return declared;

  const localPath = paths[0];
  if (localPath) {
    for (const [manager, names] of Object.entries(LOCKFILES)) {
      if (names.some(name => existsSync(join(localPath, name)))) return manager;
    }
  }

  for (const path of paths.slice(1)) {
    const data = readJson(join(path, 'package.json'));
    const inherited = isRecord(data) ? data.packageManager : null;
    if (typeof inherited === 'string' && /^(bun|pnpm|yarn|npm)@[\w.+-]+$/.test(inherited)) return inherited;
  }
  for (const path of paths.slice(1)) {
    for (const [manager, names] of Object.entries(LOCKFILES)) {
      if (names.some(name => existsSync(join(path, name)))) return manager;
    }
  }
  return null;
}

function focusPaths(root: string, focus: string[]): string[] {
  const normalized = focus.map(path => path.replaceAll('\\', '/'));
  const explicit = new Set(normalized.filter(path => /^[\w./-]+\.[\w-]+$/.test(path) && !isAbsolute(path)
    && !path.split('/').includes('..') && statSync(join(root, path), { throwIfNoEntry: false })?.isFile()));
  const names = normalized.filter(path => /^[\w.-]+\.[\w-]+$/.test(path) && !explicit.has(path));
  for (const path of trackedFiles(root, names)) {
    if (explicit.size >= 6) break;
    if (statSync(join(root, path), { throwIfNoEntry: false })?.isFile()) explicit.add(path);
  }
  return [...explicit].slice(0, 6);
}

export function readProjectFacts(root: string, focus: string[], sections: ReadonlySet<ProjectContextSection>): ProjectFacts {
  const paths = inheritedPaths(root);
  const rules = paths.find(path => existsSync(join(path, 'AGENTS.md')));
  const facts: ProjectFacts = {
    root,
    instructions: rules ? relative(root, join(rules, 'AGENTS.md')).split(sep).join('/') : null,
    files: focusPaths(root, focus),
    sections: {},
  };
  const data = sections.has('package') || sections.has('checks') || sections.has('docs') ? readJson(join(root, 'package.json')) : null;
  const manifest = isRecord(data) ? data : null;
  const scripts = manifest && isRecord(manifest.scripts) ? manifest.scripts : {};
  const isNestProject = existsSync(join(root, 'src/app.module.ts'));
  if (sections.has('sources')) {
    const candidates = isNestProject ? [...NEST_SOURCE_PATHS, ...SOURCE_PATHS] : SOURCE_PATHS;
    const existing = [...new Set(candidates)].filter(path => existsSync(join(root, path)));
    if (existing.length) facts.sections.sources = ['Исходники: ' + existing.slice(0, 8).join(', ')];
  }
  if (sections.has('docs')) {
    const existing = paths.flatMap(directory => DOC_PATHS.filter(path => existsSync(join(directory, path)))
      .map(path => relative(root, join(directory, path)).split(sep).join('/'))).slice(0, 7);
    const generators = Object.keys(scripts).filter(name => /^docs?(?::[\w:-]+)?$/.test(name)).slice(0, 4);
    const generated = facts.files.filter(path => path.startsWith('src/') && path.endsWith('.tour.ts'))
      .map(path => 'docs/generated/' + path.slice(4, -'.tour.ts'.length) + '.md')
      .filter(path => existsSync(join(root, path)));
    facts.sections.docs = [
      ...(generated.length ? ['Связанная справка: ' + generated.join(', ')] : []),
      ...(generators.length ? ['Скрипты документации: ' + generators.join(', ')] : []),
      ...(existing.length ? ['Документация и PR: ' + existing.join(', ')] : []),
    ];
  }
  if (sections.has('package') || sections.has('checks')) {
    const manager = packageManager(paths, manifest);
    if (sections.has('package') && manifest) {
      const { name, version } = manifest;
      const info = typeof name === 'string' && /^[@\w./-]+$/.test(name) ? ' · ' + name : '';
      const release = typeof version === 'string' && /^\d[\w.+-]*$/.test(version) ? '@' + version : '';
      const exports = isRecord(manifest.exports) ? Object.keys(manifest.exports)
        .filter(path => /^\.(?:\/[\w./-]+)?$/.test(path)).slice(0, 8) : [];
      facts.sections.package = ['package.json' + info + release + (manager ? ' · ' + manager : '')
        + (manifest.private === true ? ' · private' : ''),
      ...(exports.length ? ['Публичные импорты: ' + exports.join(', ')] : [])];
    }
    if (sections.has('checks')) {
      const discovered = Object.keys(scripts).filter(name => /^(?:build|check|lint|test|typecheck)(?::[\w:-]+)?$/.test(name));
      const preferred = isNestProject ? ['test:unit', 'test:typing', 'lint', 'build', 'test:all', 'test:e2e'] : [];
      const names = [...new Set([...preferred.filter(name => Object.hasOwn(scripts, name)), ...discovered])].slice(0, 10);
      const writes = names.filter(name => typeof scripts[name] === 'string' && /(?:^|\s)(?:--fix|--write|-w)(?:\s|$)/.test(scripts[name]));
      const stems = new Set(facts.files.map(path => basename(path).split('.')[0] ?? '').filter(stem => /^[\w-]+$/.test(stem)));
      const tests = trackedFiles(root, [...stems].flatMap(stem => [stem + '.test.ts', stem + '-*.test.ts', stem + '.spec.ts']))
        .filter(path => existsSync(join(root, path))).slice(0, 4);
      const configs = statSync(root, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(root)
        .filter(name => /^(?:jest|vitest|playwright|cypress)(?:[.\w-]*)\.config\.[cm]?[jt]s$/.test(name)) : [];
      facts.sections.checks = [
        ...(tests.length ? ['Тесты по задаче: ' + tests.join(', ')] : []),
        ...(names.length > writes.length ? ['Скрипты package.json' + (manager ? ' (' + manager + ')' : '') + ': '
          + names.filter(name => !writes.includes(name)).join(', ')] : []),
        ...(writes.length ? ['Меняют файлы: ' + writes.join(', ')] : []),
        ...(configs.length && !tests.length ? ['Конфиги тестов: ' + configs.slice(0, 6).join(', ')] : []),
      ];
    }
  }
  if (sections.has('git')) {
    const state = checkoutState(root);
    if (state) facts.sections.git = ['Git: ' + (state.branch ?? 'без ветки') + (state.revision ? ' @ ' + state.revision.slice(0, 12) : '')
      + (state.dirty ? ' · есть локальные изменения' : ' · чистая рабочая копия')];
  }
  return facts;
}
