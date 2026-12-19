import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { checkoutRevision } from '../core/git.mjs';

const PARAMETER = /:([A-Za-z_]\w*)(?:\(((?:\\.|[^\\)])*)\))?([?+*])?/g;
const WRAPPERS = new Set(['MainLayout.vue', 'MobileAppsLayout.vue', 'SettingsAppsLayout.vue', 'Health.vue', 'NotFound.vue']);

export function projectPath(root, file) {
  return relative(root, file).split(sep).join('/');
}

export function displayPath(path) {
  return path.replace(PARAMETER, (_token, name, _pattern, modifier) =>
    modifier === '?' || modifier === '*' ? '' : ':' + name)
    .replace(/\/{2,}/g, '/').replace(/\/$/, '') || '/';
}

export function samplePath(path) {
  return path.replace(PARAMETER, (_token, name, pattern, modifier) => {
    if (!pattern) return '1';

    const matcher = new RegExp('^(?:' + pattern + ')$');
    const choices = [...pattern.split('|').filter(part => /^[\w-]+$/.test(part)), '1', 'abc'];
    const sample = choices.find(value => matcher.test(value));
    if (sample !== undefined) return sample;
    if (modifier === '?' || modifier === '*') return '';

    throw new Error('Нет примера для параметра ' + name + ' в ' + path);
  });
}

function packageTools(root) {
  const require = createRequire(join(root, 'package.json'));
  try {
    return {
      ts: require('typescript'),
      vue: require('@vue/compiler-sfc'),
      router: require('vue-router')
    };
  } catch (error) {
    throw new Error('Установите зависимости клиента ERP перед аудитом в ' + root, { cause: error });
  }
}

// Evaluate the route and tour definitions of the selected trusted checkout.
// Vue views are represented by their file paths. App services are never initialized.
function sourceModules(root, tools) {
  const src = join(root, 'src');
  const cache = new Map();
  const sources = new Map();
  const imports = new Map();
  const requireProject = createRequire(join(root, 'package.json'));

  function readSource(file) {
    if (!sources.has(file)) sources.set(file, readFileSync(file, 'utf8'));
    return sources.get(file);
  }

  function load(file) {
    if (cache.has(file)) return cache.get(file).exports;
    const localPath = projectPath(src, file);
    if (localPath.startsWith('../') || !localPath || !existsSync(file)) {
      throw new Error('Исходник вне src или отсутствует: ' + file);
    }

    if (file.endsWith('.vue')) return { __esModule: true, default: { file: projectPath(root, file) } };
    if (file.endsWith('.json')) return JSON.parse(readSource(file));

    const module = { exports: {} };
    cache.set(file, module);
    try {
      const source = file.endsWith('.tour.ts') ? readSource(file) : readFileSync(file, 'utf8');
      const js = tools.ts.transpileModule(source, {
        fileName: file,
        compilerOptions: {
          module: tools.ts.ModuleKind.CommonJS,
          target: tools.ts.ScriptTarget.ES2022,
          esModuleInterop: true
        }
      }).outputText;

      function requireSource(specifier) {
        if (specifier === 'vue-router') return tools.router;
        if (specifier === '@pksep/zod-shared') return requireProject(specifier);
        if (specifier === '@/utils/translate') return { $tt: value => value };
        if (['@/stores/auth', '@/stores/permissions', '@/utils/constants/env'].includes(specifier)) return {};

        const base = specifier.startsWith('@/') ? resolve(src, specifier.slice(2))
          : specifier.startsWith('.') ? resolve(dirname(file), specifier) : null;
        if (base && !imports.has(base)) {
          imports.set(base, [base, base + '.ts', base + '.vue', join(base, 'index.ts')]
            .find(path => statSync(path, { throwIfNoEntry: false })?.isFile()));
        }
        const target = base && imports.get(base);
        if (!target) throw new Error('Неподдерживаемый импорт ' + specifier + ' в ' + projectPath(root, file));

        return load(target);
      }

      new Function('require', 'module', 'exports', js)(requireSource, module, module.exports);
      return module.exports;
    } catch (error) {
      cache.delete(file);
      throw error;
    }
  }

  return { load, readSource };
}

function componentInfo(root, file, source, vue) {
  const { descriptor, errors } = vue.parse(source, { filename: file });
  const script = [descriptor.script?.content, descriptor.scriptSetup?.content].filter(Boolean).join('\n');
  const template = (descriptor.template?.content ?? '').replace(/<!--[\s\S]*?-->/g, '');
  const resolveImport = specifier => projectPath(root, specifier.startsWith('@/')
    ? resolve(root, 'src', specifier.slice(2)) : resolve(dirname(file), specifier));
  const imports = [...script.matchAll(/['"]((?:@\/|\.\.?\/)[^'"\r\n]+\.(?:vue|tour(?:\.ts)?))['"]/g)]
    .map(([, specifier]) => resolveImport(specifier));
  const targets = new Set([...template.matchAll(/(?<![:\w-])data-tour-id\s*=\s*['"]([\w-]+)['"]/g)].map(match => match[1]));
  // Some components pass the identifier to a child through a dedicated prop.
  const indirectTargets = [...template.matchAll(/(?:[\w-]+-)?tour-id\s*=\s*['"]([\w-]+)['"]/g)].map(match => match[1]);
  const localLiterals = [...script.matchAll(/['"\x60]([A-Za-z][\w]*-[\w-]+)['"\x60]/g)].map(match => match[1]);
  const registered = /\buseTour\s*\(|\bregisterTour\s*\(/.test(script);
  const manualStart = /\brunTour\s*\(/.test(script);
  const hook = /\b(?:startThisTour|startTour|showTour)\b/.test(template)
    || /\bonHelp:\s*(?:startThisTour|startTour|showTour)\b/.test(script);
  const baseModal = /<BaseModal\b[^>]*@unmount-support/.test(template)
    && /(?:from\s+['"][^'"]*\/BaseModal\.vue['"])/.test(script);
  const controls = [];
  const filterTargets = [];
  const labels = {};
  const templateLine = descriptor.template?.loc.start.line ?? 1;

  function collectControls(node) {
    if (node.type === 1) {
      const attr = name => node.props.find(prop => prop.type === 6 && prop.name === name)?.value?.content;
      const target = attr('data-tour-id');
      if (target && /(?:filter|select)(?!.*list)/i.test(node.tag)) filterTargets.push(target);
      if (target && attr('title') && /(?:workload|panel|header|accordion)$/i.test(target)) {
        labels[target] = attr('title');
      }
      if (/^(?:router-link|ytableth|th|tableexcelexportcontrol)$/i.test(node.tag)) {
        const snippet = node.loc.source;
        const label = attr('aria-label') ?? attr('title')
          ?? snippet.match(/\$tt\(['"]([^'"]+)['"]\)/)?.[1]
          ?? snippet.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
        const fallback = target ?? attr('data-testid');
        if (label || fallback) {
          controls.push({
            target: target ?? null, label: label || fallback, tag: node.tag,
            line: templateLine + node.loc.start.line - 1
          });
        }
      }
    }

    for (const child of node.children ?? []) {
      if (typeof child === 'object' && child !== null) collectControls(child);
    }
  }

  if (descriptor.template?.ast) collectControls(descriptor.template.ast);

  return {
    imports: [...new Set(imports.filter(specifier => specifier.endsWith('.vue')))],
    tours: [...new Set(imports.filter(specifier => !specifier.endsWith('.vue'))
      .map(specifier => specifier.endsWith('.ts') ? specifier : specifier + '.ts'))],
    targets: [...new Set(targets)],
    indirectTargets: [...new Set([...indirectTargets, ...localLiterals].filter(id => !targets.has(id)))],
    dynamicTargets: [...template.matchAll(/(?:v-bind:|:)data-tour-id\s*=\s*"([^"]+)"|(?:v-bind:|:)data-tour-id\s*=\s*'([^']+)'/g)]
      .map(match => match[1] ?? match[2]),
    registered,
    hook: manualStart || hook,
    baseModal,
    controls,
    filterTargets,
    labels,
    modalRoot: descriptor.template?.ast?.children.some(node => node.type === 1 && /^(?:BaseModal|YModal|YDrawer|BaseDrawer)$/i.test(node.tag)) ?? false,
    emitsHelp: /\b(?:emit|emits|\$emit)\s*\(\s*['"]unmount-support['"]/.test(script + template),
    errors: errors.map(error => typeof error === 'string' ? error : error.message)
  };
}

function property(ts, object, name) {
  return object && ts.isObjectLiteralExpression(object)
    ? object.properties.find(item => ts.isPropertyAssignment(item) &&
      (ts.isIdentifier(item.name) || ts.isStringLiteral(item.name)) && item.name.text === name)?.initializer
    : undefined;
}

function definitions(ts, file, source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const entries = [];

  function visit(node) {
    const content = property(ts, node, 'content');
    const title = property(ts, content, 'title');
    const target = property(ts, property(ts, node, 'attachTo'), 'element');
    const description = property(ts, content, 'description');
    if (title && description) {
      entries.push({
        title: ts.isStringLiteralLike(title) ? title.text : null,
        target: target && ts.isStringLiteralLike(target) ? target.text : null,
        description: ts.isStringLiteralLike(description) ? description.text : null,
        line: ast.getLineAndCharacterOfPosition(title.getStart(ast)).line + 1
      });
    }
    ts.forEachChild(node, visit);
  }

  visit(ast);
  return entries;
}

function indexDefinitions(entries) {
  const index = new Map();
  for (const entry of entries) {
    const key = JSON.stringify([entry.title, entry.target]);
    if (!index.has(key)) index.set(key, { first: entry, descriptions: new Map() });
    const descriptions = index.get(key).descriptions;
    if (!descriptions.has(entry.description)) descriptions.set(entry.description, { first: entry, count: 0 });
    descriptions.get(entry.description).count += 1;
  }
  return step => {
    const matching = index.get(JSON.stringify([step.title, step.target]));
    if (matching) {
      return matching.descriptions.get(step.description)?.first ?? matching.descriptions.get(null)?.first ?? matching.first;
    }
    const dynamic = index.get(JSON.stringify([step.title, null]))?.descriptions;
    const exact = dynamic?.get(step.description);
    const fallback = step.description === null ? undefined : dynamic?.get(null);
    return (exact?.count ?? 0) + (fallback?.count ?? 0) === 1 ? (exact ?? fallback).first : undefined;
  };
}

function tourSteps(tours, runtimeSteps) {
  // The same declared step can appear in several exports and in composed tours.
  const declarations = new Map();
  for (const [file, steps] of runtimeSteps) {
    const findDefinition = indexDefinitions(tours[file].definitions);
    for (const step of steps) {
      const definition = findDefinition(step);
      if (!definition) continue;

      const key = JSON.stringify([step.target, step.title, step.description]);
      if (!declarations.has(key)) declarations.set(key, new Map());
      declarations.get(key).set(file, { file, line: definition.line });
    }
  }

  for (const [file, steps] of runtimeSteps) {
    tours[file].steps = steps.map((step, index) => {
      const key = JSON.stringify([step.target, step.title, step.description]);
      const candidates = declarations.get(key);
      const source = candidates?.get(file)
        ?? (candidates?.size === 1 ? candidates.values().next().value : { file, line: null });
      return { id: source.line ? source.file + ':' + source.line : file + '#' + index, ...step, source };
    });
  }
}

async function routesFrom(root, tools, load) {
  const { routes } = load(join(root, 'src/router/routes.ts'));
  const router = tools.router.createRouter({ history: tools.router.createMemoryHistory(), routes });
  const records = router.getRoutes();
  const routesByRecord = new Map();

  for (const record of records) {
    const view = record.components?.default;
    if (!view || view === tools.router.RouterView) continue;

    const file = (typeof view === 'function' ? (await view()).default : view)?.file;
    if (!file) throw new Error('Не удалось определить компонент маршрута ' + record.path);

    const scope = !record.meta.system && !record.redirect && !WRAPPERS.has(basename(file));
    const path = displayPath(record.path);
    const sample = scope ? samplePath(record.path) : null;
    const matched = sample === null ? [] : router.resolve(sample).matched;
    routesByRecord.set(record, {
      path, pattern: record.path, sample, file, scope,
      verified: scope && matched.at(-1) === record
        && (path === sample || path.includes(':') || router.resolve(path).matched.at(-1) === record),
      name: typeof record.name === 'string' ? record.name : '',
      title: typeof record.meta.title === 'string' ? record.meta.title : '',
      parents: matched.slice(0, -1)
    });
  }

  for (const route of routesByRecord.values()) {
    route.parents = route.parents.flatMap(record => {
      const parent = routesByRecord.get(record);
      return parent ? [{ path: parent.path, file: parent.file, title: parent.title }] : [];
    });
  }

  return [...routesByRecord.values()].sort((a, b) => a.pattern.localeCompare(b.pattern, 'en'));
}

export async function collectInventory(root) {
  const src = join(root, 'src');
  const tools = packageTools(root);
  const { load, readSource } = sourceModules(root, tools);
  const routes = await routesFrom(root, tools, load);
  const files = readdirSync(src, { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && /(?:\.vue|\.tour\.ts)$/.test(entry.name))
    .map(entry => join(entry.parentPath ?? entry.path, entry.name)).sort();
  const components = {};
  const tours = {};
  const runtimeSteps = new Map();

  for (const file of files) {
    const local = projectPath(root, file);
    if (file.endsWith('.vue')) {
      components[local] = componentInfo(root, file, readFileSync(file, 'utf8'), tools.vue);
      continue;
    }

    const source = readSource(file);
    const doc = join(root, 'docs/generated', local.slice(4).replace(/\.tour\.ts$/, '.md'));
    const title = source.match(/@title[ \t]+([^\r\n]+)/)?.[1]?.trim() ?? null;
    const type = source.match(/@type[ \t]+([^\r\n]+)/)?.[1]?.trim() ?? null;
    const docSteps = existsSync(doc)
      ? [...readFileSync(doc, 'utf8').matchAll(/^\| \*\*/gm)].length : null;
    tours[local] = { title, type, definitions: definitions(tools.ts, file, source), docSteps };
    const entries = Object.entries(load(file)).flatMap(([exportName, value]) => Array.isArray(value)
      ? value.filter(step => step?.content).map(step => ({
        title: typeof step.content.title === 'string' ? step.content.title : null,
        description: typeof step.content.description === 'string' ? step.content.description : null,
        target: typeof step.attachTo?.element === 'string' ? step.attachTo.element : null,
        exportName
      })) : []);
    runtimeSteps.set(local, entries);
  }

  tourSteps(tours, runtimeSteps);
  return { revision: checkoutRevision(root), routes, components, tours };
}
