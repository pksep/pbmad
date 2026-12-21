import { readFileSync } from 'node:fs';
import { basename, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { projectPath } from './inventory.mjs';

const TOUR_TARGET = /\[data-tour-id=(?:"([\w-]+)"|'([\w-]+)')\]/g;
const MEDIA = 'Изображения, документы и другие вложения, связанные с сущностью.';
const COPY = 'Значок копирования позволяет скопировать текст';
const MODAL = /(?:^|\/)[^/]*modal[^/]*\.tour\.ts$/i;

const NAVIGATION = {
  '/production-model': 'Левое меню → Симуляция',
  '/apps': 'Настройки → Приложения или мобильное меню',
  '/apps/photo-search': 'Приложения → Поиск по фото',
  '/apps/photo-search/new': 'Поиск по фото → Новый поиск',
  '/apps/photo-search/:id': 'Поиск по фото → результат из истории',
  '/apps/photo-search/object/:entityType/:objectId': 'Поиск по фото → результат → совпадение',
  '/apps/revision': 'Приложения → Ревизия',
  '/apps/revision/new': 'Ревизия → Новая операция',
  '/apps/revision/new/:entityType/:materialId': 'Ревизия → Новая операция',
  '/apps/revision/print/:materialId': 'Ревизия → карточка материала → значок QR-кода',
  '/apps/login': 'Открыть мобильные приложения без сессии',
  '/mcp/connect': 'Открыть ссылку из действующего запроса на подключение агента'
};

const SCENARIOS = {
  '/production-model': 'карта, оборудование и редактор планировки',
  '/apps': 'карточки доступных приложений',
  '/apps/photo-search': 'таблица истории и кнопка «Новый поиск»',
  '/apps/photo-search/new': 'добавление фото, выбор типа объекта и запуск поиска',
  '/apps/photo-search/:id': 'исходное фото, совпадения и переход к объекту',
  '/apps/photo-search/object/:entityType/:objectId': 'данные объекта, вложения и спецификация',
  '/apps/revision': 'поиск, тип объекта, таблица операций и «Новая операция»',
  '/apps/revision/new': 'выбор объекта, остаток, изменение количества и QR-код',
  '/apps/revision/print/:materialId': 'предпросмотр QR-кода и печать',
  '/apps/login': 'поля формы и вход в мобильные приложения',
  '/mcp/connect': 'выбор разрешений, подтверждение и отказ'
};

function isText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function targetId(step) {
  return selectorGroups(step.target)[0]?.at(-1);
}

export function selectorGroups(selector) {
  if (!selector) return [];

  const groups = selector.split(',').map(part => [...part.matchAll(TOUR_TARGET)]
    .map(match => match[1] ?? match[2]));
  const other = selector.replace(TOUR_TARGET, '').replace(/[\s,>+~]/g, '');
  return !other && groups.every(group => group.length) ? groups : [];
}

function normalizeText(text) {
  return text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function wordingRules(step, file, index, type, filterControl = false) {
  const issues = [];
  const description = typeof step.description === 'string' ? normalizeText(step.description) : '';
  const title = step.title ?? '';
  const target = targetId(step) ?? '';
  const action = /^(?:добавить|сброс|снять фильтр|очист|скрыть|показать фильтры|настройки|выбранные фильтры)/iu.test(title);
  const filter = !action && (filterControl || /^(?:фильтр|фильтрация)(?:\s|$)/iu.test(title)
    || /(?:-Filters?-|-Filter[A-Z\d]|-Filtr\d|-Calendar$)/u.test(target)
    || /^(?:фильтрует|отбирает|фильтрация|ограничивает (?:список|таблицу|выборку))\s/iu.test(description)
    || (/^период$/iu.test(title) && /(?:^Обе даты|по дат)/iu.test(description)));
  const calendar = filter && (/календар|период/i.test(title) || /(?:Date|Calendar)/i.test(target));

  if (!description) return [['empty-description', 'Заполнить описание шага', 'static']];

  if ((/^поиск(?:\s|$)/iu.test(title) || /(?:^|-)Search$/i.test(target))
    && !/(?:сброс|очист|результат|панель поиска|открыть)/iu.test(title)) {
    if (!/^Поиск по\s/i.test(description)) issues.push(['search', 'Начать с «Поиск по…» и сверить поля поиска', 'candidate']);
  } else if (filter || calendar) {
    if (!/^Фильтрует по\s/i.test(description)) issues.push(['filter', 'Начать с «Фильтрует по…» и назвать поле', 'candidate']);
    if (calendar && !/(?:дат[аеыуо]\s+(?!(?:за|от|до)\s)[а-яё]{3,}|по дате и времени|фактическ[а-яё]*\s+дат|планов[а-яё]*\s+дат|начала работ|времени готовности)/iu.test(description)) {
      issues.push(['date-field', 'Сверить, названа ли фактическая дата фильтрации', 'candidate']);
    }
  }
  if (/^(?:Меню действий|Контекстное меню|Троеточие)$/iu.test(title) && !/^В меню по троеточию доступны:/i.test(description)) {
    issues.push(['action-menu', 'Начать с «В меню по троеточию доступны: …» и перечислить пункты меню', 'static']);
  }
  if (/^Медиа\s*файлы$/i.test(title) && description !== MEDIA) {
    issues.push(['media', 'Использовать стандартное описание вложений', 'static']);
  }
  if (/^(?:Описание|Примечание)(?:\s*[/\\]\s*(?:описание|примечание)| и примечание)?$/i.test(title)
    && !/^Описание .+ или служебное примечание к (?:нему|ней|ним)(?:[.\s]|$)/u.test(description)) {
    issues.push(['note', 'Сверить шаблон «Описание [объекта] или служебное примечание к нему/ней»', 'candidate']);
  }
  if ((/(?:^|-)Copy(?:Link|Icon|-|$)/i.test(target) || /^Копировать ссылку/i.test(title)
    || /значок копирования|иконк[аиу] копирования/iu.test(description)) && !description.includes(COPY)) {
    issues.push(['copy', 'Сверить шаблон значка копирования', 'candidate']);
  }
  if (index === 0 && /^Modal$/i.test(type ?? '') && MODAL.test(file) && !/^В карточке[ .,:]/u.test(description)) {
    issues.push(['modal-intro', 'Сверить первый шаг модального окна и начало «В карточке…»', 'candidate']);
  }
  if (/(?:^|[^\p{L}])(?:нажмите|выберите|укажите|введите|откройте|добавьте|заполните|установите|снимите|перетащите|используйте|проверьте|загрузите|подтвердите|перейдите|включите|отметьте|сохраните|задайте|выделите|посмотрите|помните|найдите|повторите|уберите|кликните|обратите|вы|вам|вас|ваш\p{L}*)(?=$|[^\p{L}])/iu.test(description)) {
    issues.push(['direct-address', 'Переписать в нейтральном описательном стиле', 'static']);
  }
  if (/\bAPI\b|загруз[а-яё]* с сервера|отдельн[а-яё]* запрос|внутренне[а-яё]* состояни/iu.test(description)) {
    issues.push(['implementation-detail', 'Описать результат для пользователя без деталей реализации', 'candidate']);
  }
  if (/^№\.?$/u.test(title) && /строк|порядков/iu.test(description)
    && !/^Порядковый номер строки в таблице(?:[.\s]|$)/iu.test(description)) {
    issues.push(['row-number', 'Использовать «Порядковый номер строки в таблице»', 'static']);
  }
  if (/^(?:Создать|Создание задачи)$/iu.test(title) && /^Открывает (?:форму|модальн|карточку|страницу создания)/iu.test(description)
    && !/^Открывает форму создания/iu.test(description)) {
    issues.push(['create-action', 'Сверить формулировку открытия формы создания', 'candidate']);
  }

  return issues;
}

function addToIndex(index, key, value) {
  let values = index.get(key);
  if (!values) {
    values = new Set();
    index.set(key, values);
  }
  values.add(value);
}

function indexRouteScopes(components, routes) {
  const direct = new Map();
  const parents = new Map();
  const order = new Map();
  for (const [index, route] of routes.entries()) {
    order.set(route.pattern, index);
    addToIndex(direct, route.file, route.pattern);
    for (const parent of route.parents) addToIndex(parents, parent.file, route.pattern);
  }

  // Start at all route views so a component is expanded only at its shortest distance.
  const queue = [...direct.keys()];
  const distance = new Map(queue.map(file => [file, 0]));
  const nearest = new Map(direct);
  for (const file of queue) {
    const nextDistance = distance.get(file) + 1;
    for (const child of components[file]?.imports ?? []) {
      if (!components[child]) continue;
      if (!distance.has(child)) {
        distance.set(child, nextDistance);
        queue.push(child);
      }
      if (distance.get(child) !== nextDistance) continue;

      for (const route of nearest.get(file)) addToIndex(nearest, child, route);
    }
  }

  const scopes = new Map(Object.keys(components).map(file => {
    const associated = direct.get(file) ?? parents.get(file) ?? nearest.get(file) ?? [];
    return [file, [...associated].sort((a, b) => order.get(a) - order.get(b))];
  }));
  return { scopes, parents };
}

function indexDynamicTargets(expressions) {
  const literals = new Set();
  const prefixes = new Set();
  for (const expression of expressions) {
    for (const match of expression.matchAll(/(?=(['"])([\w-]+)\1)/g)) literals.add(match[2]);
    for (const match of expression.matchAll(/['"\x60]([\w-]+-)(?=\$\{|['"\x60]\s*\+)/g)) prefixes.add(match[1]);
  }
  return id => {
    if (literals.has(id)) return true;
    for (let dash = id.indexOf('-'); dash !== -1; dash = id.indexOf('-', dash + 1)) {
      if (prefixes.has(id.slice(0, dash + 1))) return true;
    }
    return false;
  };
}

function navigation(route) {
  const appPath = route.path.replace(/^\/settings(?=\/apps)/, '');
  if (NAVIGATION[appPath]) return NAVIGATION[appPath];

  const labels = [...route.parents.map(parent => parent.title), route.title].filter(isText);
  return [...new Set(labels)].join(' → ') || (route.name || basename(route.file));
}

export function analyzeInventory(inventory) {
  const { components, routes, tours } = inventory;
  const scoped = routes.filter(route => route.scope);
  const { scopes: routeScopes, parents: parentRoutes } = indexRouteScopes(components, scoped);
  const anchors = new Map();
  const filterTargets = new Set();
  const labels = new Map();
  const dynamic = [];
  const useSites = new Map();
  for (const [file, component] of Object.entries(components)) {
    for (const target of component.targets) addToIndex(anchors, target, file);
    for (const target of component.indirectTargets) addToIndex(anchors, target, file);
    for (const target of component.filterTargets) filterTargets.add(target);
    for (const [target, label] of Object.entries(component.labels)) labels.set(target, label);
    dynamic.push(...component.dynamicTargets);
    for (const tour of component.tours) addToIndex(useSites, tour, file);
  }
  const matchesDynamicTarget = indexDynamicTargets(dynamic);

  const mappedRoutes = Object.fromEntries(scoped.map(route => [route.pattern, {
    ...route, navigation: navigation(route)
  }]));
  const coverage = Object.values(mappedRoutes).map(route => {
    const component = components[route.file];
    if (!component) throw new Error('В инвентаризации нет компонента ' + route.file);

    const parent = route.parents.find(item => {
      const owner = components[item.file];
      return owner?.registered && owner.hook;
    });
    const status = component.registered ? (component.hook ? 'direct' : 'verify-launch')
      : parent ? 'shared' : 'missing';
    const delegation = status === 'missing'
      ? component.imports.filter(file => components[file]?.registered && components[file].hook) : [];

    return { ...route, status, delegation, tourOwner: parent?.file ?? route.file };
  });

  const findings = new Map();
  function add(finding) {
    const existing = findings.get(finding.id);
    if (!existing) {
      findings.set(finding.id, {
        ...finding, components: new Set(finding.components), routes: new Set(finding.routes),
        ...(finding.tourFiles ? { tourFiles: new Set(finding.tourFiles) } : {}),
      });
      return;
    }
    for (const component of finding.components) existing.components.add(component);
    for (const route of finding.routes) existing.routes.add(route);
    for (const tour of finding.tourFiles ?? []) (existing.tourFiles ??= new Set()).add(tour);
  }

  for (const [file, tour] of Object.entries(tours)) {
    const users = [...(useSites.get(file) ?? [])];
    const related = [...new Set(users.flatMap(component => routeScopes.get(component)))];
    const hasParent = users.some(component => parentRoutes.has(component));
    for (const [index, step] of tour.steps.entries()) {
      const groups = selectorGroups(step.target);
      const targets = groups.map(group => group.at(-1));
      const matches = [...new Set(targets.flatMap(target => [...(anchors.get(target) ?? [])]))];
      const matchedRoutes = new Set(matches.flatMap(component => routeScopes.get(component)));
      const ownRoutes = related.filter(path => matchedRoutes.has(path));
      const stepRoutes = ownRoutes.length ? ownRoutes : hasParent && matchedRoutes.size ? [...matchedRoutes] : related;
      const candidates = wordingRules(step, file, index, tour.type, targets.some(target => filterTargets.has(target)));
      const label = targets.map(target => labels.get(target)).find(Boolean);
      if (label && step.title && label !== step.title) {
        candidates.push(['ui-label', 'Сверить заголовок с названием в интерфейсе «' + label + '»', 'candidate']);
      }
      if (!groups.length) candidates.push(['selector-format', 'Проверить селектор data-tour-id', 'static']);
      else if (!groups.some(group => group.every(target => anchors.has(target) || matchesDynamicTarget(target)))) {
        candidates.push(['selector-target', 'Для селектора не найдены все цели в исходниках Vue', 'candidate']);
      }

      for (const [rule, message, confidence] of candidates) {
        add({
          id: step.id + '/' + rule, rule, confidence, message, source: step.source, stepId: step.id,
          title: step.title, description: step.description, target: step.target,
          group: rule.startsWith('selector-') || rule === 'empty-description' ? 'integrity' : 'wording',
          tourFiles: [file],
          components: matches.length ? matches : users, routes: stepRoutes
        });
      }
    }

    const documented = tour.docSteps !== null;
    const distinctExports = new Set(tour.steps.map(step => step.id)).size;
    if (!tour.title || !tour.type || !documented || tour.docSteps < distinctExports) {
      add({
        id: file + '/docs', rule: 'docs', group: 'docs', confidence: 'static',
        message: [!tour.title && 'нет @title', !tour.type && 'нет @type', !documented && 'нет сгенерированной справки',
          documented && tour.docSteps < distinctExports && 'справка описывает ' + tour.docSteps + ' из ' + distinctExports + ' шагов']
          .filter(Boolean).join(', '),
        source: { file, line: null }, components: users, routes: related
      });
    }
  }

  for (const [file, component] of Object.entries(components)) {
    const routes = routeScopes.get(file);
    if (!component.registered) {
      if (component.modalRoot && routes.length) {
        add({
          id: file + '/modal-coverage', rule: 'modal-coverage', group: 'coverage', confidence: 'candidate',
          message: 'В модальном окне не найдена регистрация собственного тура',
          source: { file, line: null }, components: [file], routes
        });
      }
      continue;
    }
    const modalWrapper = component.imports.find(path => basename(path) === 'BaseModal.vue');
    if (!component.hook || (component.baseModal && modalWrapper && !components[modalWrapper]?.emitsHelp)) {
      add({
        id: file + '/launch', rule: 'launch', group: 'coverage', confidence: 'candidate',
        message: component.baseModal
          ? 'Обработчик подписан на unmount-support. В BaseModal не найдено отправки этого события'
          : 'Проверить, откуда запускается зарегистрированный тур',
        source: { file, line: null }, components: [file], routes
      });
    }

    const steps = component.tours.flatMap(tour => tours[tour]?.steps ?? []);
    const covered = new Set(steps.map(targetId));
    if (!steps.length) continue;

    for (const control of component.controls) {
      if (covered.has(control.target)) continue;
      const tag = control.tag.toLowerCase();
      if (tag === 'router-link' && !/settings/i.test(file)) continue;

      add({
        id: file + ':' + control.line + '/control', rule: 'control', group: 'coverage', confidence: 'candidate',
        message: 'Проверить покрытие элемента «' + control.label + '»',
        source: { file, line: control.line }, components: [file], routes
      });
    }
  }

  const results = [...findings.values()].map(finding => ({
    ...finding, components: [...finding.components], routes: [...finding.routes],
    ...(finding.tourFiles ? { tourFiles: [...finding.tourFiles] } : {}),
  }));
  const wording = results.filter(issue => issue.group === 'wording');
  const scenarios = new Set(coverage.filter(route => route.status === 'missing')
    .map(route => route.path.replace(/^\/settings(?=\/apps)/, '')));
  const stats = {
    routeRecords: routes.length,
    pageRoutes: coverage.length,
    routeSamples: coverage.filter(route => route.verified).length,
    components: Object.keys(components).length,
    tourFiles: Object.keys(tours).length,
    exportedSteps: Object.values(tours).reduce((sum, tour) => sum + tour.steps.length, 0),
    declaredSteps: Object.values(tours).reduce((sum, tour) => sum + tour.definitions.length, 0),
    uncoveredRoutes: coverage.filter(route => route.status === 'missing').length,
    scenarios: scenarios.size,
    wordingSteps: new Set(wording.map(issue => issue.stepId)).size,
    wordingFiles: new Set(wording.map(issue => issue.source.file)).size,
    wordingRoutes: new Set(wording.flatMap(issue => issue.routes)).size,
    findings: results.length
  };
  return { revision: inventory.revision, stats, coverage, findings: results };
}

export function verifyAudit(root, audit) {
  const files = new Map();
  const references = [...audit.findings.map(issue => issue.source),
    ...audit.coverage.map(route => ({ file: route.file, line: null }))];

  for (const { file, line } of references) {
    if (!files.has(file)) files.set(file, readFileSync(resolve(root, file), 'utf8').split(/\r?\n/).length);
    if (line !== null && (line < 1 || line > files.get(file))) {
      throw new Error('Некорректная строка источника ' + file + ':' + line);
    }
  }

  return {
    sourceFiles: files.size,
    sourceReferences: references.length,
    unresolvedRoutes: audit.coverage.filter(route => !route.verified).map(route => route.pattern)
  };
}

function cell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/</g, '&lt;');
}

function location(root, directory, source) {
  const absolute = resolve(root, source.file);
  const relative = projectPath(directory, absolute);
  const href = isAbsolute(relative) ? pathToFileURL(absolute).href : encodeURI(relative).replace(/#/g, '%23');
  const fragment = source.line ? '#L' + source.line : '';
  return '[' + basename(source.file) + (source.line ? ':' + source.line : '') + '](<' + href + fragment + '>)';
}

function url(route, origin) {
  const address = origin + route.path;
  return route.path.includes(':') ? String.fromCharCode(96) + address + String.fromCharCode(96)
    : '[' + route.path + '](' + address + ')';
}

function groupedCoverage(coverage) {
  const groups = new Map();
  for (const route of coverage) {
    if (route.status !== 'missing') continue;

    const key = route.path.replace(/^\/settings(?=\/apps)/, '');
    groups.set(key, [...(groups.get(key) ?? []), route]);
  }
  return [...groups.values()];
}

export function renderReport(root, directory, origin, audit, review) {
  const { stats, findings, coverage } = audit;
  const byPattern = new Map(coverage.map(route => [route.pattern, route]));
  const lines = [
    '# Аудит туров ERP',
    '',
    'Ревизия клиента — ' + (audit.revision ?? 'экспорт исходников') + '.',
    '',
    'Проверено ' + stats.pageRoutes + ' пользовательских маршрутов из ' + stats.routeRecords
      + '. Без тура — ' + stats.uncoveredRoutes + ' адресов в ' + stats.scenarios + ' сценариях.',
    'Инвентаризация охватила ' + stats.tourFiles + ' файлов, ' + stats.exportedSteps
      + ' шагов в экспортированных массивах и ' + stats.declaredSteps + ' объявлений шагов.',
    'К проверке формулировок — ' + stats.wordingSteps + ' шагов из ' + stats.wordingFiles + ' файлов.',
    '',
    'Vue Router разрешил ' + stats.routeSamples + ' из ' + stats.pageRoutes + ' примеров адресов.',
    'Проверено ' + review.sourceReferences + ' ссылок на ' + review.sourceFiles + ' исходных файлов.',
    'Проверка меню — ' + review.menu.note + '. Показ подсказок в авторизованном браузере требует отдельного прогона.',
    '',
    'Полный список проверок селекторов находится в [findings.json](findings.json).',
    '',
    '## Страницы без тура',
    '',
    '| Компонент | Чего не хватает | Как пройти и URL |',
    '| --- | --- | --- |',
    ...groupedCoverage(coverage).map(group => {
      const route = group[0];
      const key = route.path.replace(/^\/settings(?=\/apps)/, '');
      const scenario = SCENARIOS[key] ?? 'тур для сценария «' + (route.title || route.navigation.split(' → ').at(-1)) + '»';
      const childTours = [...new Set(group.flatMap(item => item.delegation))].map(file => basename(file));
      const caveat = childTours.length ? '. Вложенный тур — ' + childTours.join(', ') : '';
      return '| ' + location(root, directory, { file: route.file, line: null }) + ' | ' + cell(scenario + caveat) + ' | ' + cell(route.navigation)
        + ' · ' + group.map(item => url(item, origin)).join(' · ') + ' |';
    })
  ];

  const delegated = coverage.filter(route => route.status === 'verify-launch');
  if (delegated.length) {
    lines.push('', '## Маршруты с запуском, требующим проверки', '',
      ...delegated.map(route => '- ' + location(root, directory, { file: route.file, line: null })
        + ' · ' + url(route, origin) + ' · тур зарегистрирован, проверьте запуск'));
  }
  const empty = new Set(findings.filter(item => item.rule === 'empty-description').map(item => item.stepId));
  for (const [group, heading] of [
    ['coverage', 'Неполное покрытие и запуск тура'],
    ['integrity', 'Пустые описания и их цели подсветки'],
    ['wording', 'Формулировки'],
    ['docs', 'Метаданные и справка']
  ]) {
    lines.push('', '## ' + heading, '',
      '| Исходник | Шаг или экран | Находка | Как пройти и URL |',
      '| --- | --- | --- | --- |');

    for (const issue of findings.filter(item => item.group === group && (group !== 'integrity' || empty.has(item.stepId)))) {
      const route = issue.routes.map(path => byPattern.get(path)).filter(Boolean);
      const destinations = [...new Set(route.map(item => url(item, origin)))];
      const places = (route[0] ? cell(route[0].navigation) + ' · ' + destinations.join(' · ') : 'Точка входа требует проверки');
      const quote = issue.description ? ' «' + cell(issue.description) + '»' : '';
      const label = issue.title ?? issue.components.map(file => basename(file)).join(', ');
      lines.push('| ' + location(root, directory, issue.source) + ' | ' + cell(label) + ' | '
        + (issue.confidence === 'candidate' ? 'Сверить. ' : '') + cell(issue.message) + quote + ' | ' + places + ' |');
    }
  }

  return lines.join('\n') + '\n';
}
