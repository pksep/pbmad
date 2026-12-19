import assert from 'node:assert/strict';
import { test } from 'node:test';

import { analyzeInventory, selectorGroups, wordingRules } from '../src/tour/findings.mjs';
import { displayPath, samplePath } from '../src/tour/inventory.mjs';

test('заполняет параметры Vue Router и сохраняет читаемый URL в отчёте', () => {
  const photo = '/apps/photo-search/object/:entityType(material|detal)/:objectId(\\d+)';
  const revision = '/apps/revision/new/:entityType(material|detal)?/:materialId(\\d+)?';
  assert.equal(displayPath(photo), '/apps/photo-search/object/:entityType/:objectId');
  assert.equal(samplePath(photo), '/apps/photo-search/object/material/1');
  assert.equal(displayPath(revision), '/apps/revision/new');
  assert.equal(samplePath(revision), '/apps/revision/new/material/1');
});

test('учитывает составные селекторы и отклоняет классы и data-testid', () => {
  assert.deepEqual(selectorGroups('[data-tour-id="Modal-Main"] [data-tour-id="Modal-Name"], [data-tour-id="Name"]'),
    [['Modal-Main', 'Modal-Name'], ['Name']]);
  assert.deepEqual(selectorGroups('.field [data-tour-id="Form-Name"]'), []);
  assert.deepEqual(selectorGroups('[data-testid="Form-Name"]'), []);
});

test('применяет форматы к элементам по назначению', () => {
  const file = 'views/demo.tour.ts';
  assert.deepEqual(wordingRules({
    title: 'Период', description: 'Фильтрует по дате отгрузки за выбранный период.',
    target: '[data-tour-id="Demo-Filter-Date"]'
  }, file, 1, 'Страница'), []);
  assert.deepEqual(wordingRules({
    title: 'Текущий период', description: 'Показывает текущую неделю.',
    target: '[data-tour-id="Calendar-CurrentPeriod"]'
  }, file, 1, 'Страница'), []);
  const filter = wordingRules({
    title: 'Ответственный', description: 'Показывает записи выбранного сотрудника.',
    target: '[data-tour-id="CrmRecords-Owner"]'
  }, file, 1, 'Страница', true);
  assert.equal(filter[0]?.[0], 'filter');
});

test('считает страницу без собственного тура даже при наличии тура во вложенной модалке', () => {
  const page = 'src/views/Equipment.vue';
  const modal = 'src/components/ModalEquipment.vue';
  const component = {
    registered: false, hook: false, imports: [], tours: [], targets: [], indirectTargets: [],
    dynamicTargets: [], filterTargets: [], labels: {}, controls: []
  };
  const route = {
    path: '/equipment', pattern: '/equipment', file: page, scope: true, parents: [],
    verified: true, name: 'equipment', title: 'Оборудование'
  };
  const audit = analyzeInventory({
    revision: 'test',
    components: { [page]: { ...component, imports: [modal] }, [modal]: { ...component, registered: true, hook: true } },
    routes: [route],
    tours: {}
  });
  assert.equal(audit.stats.uncoveredRoutes, 1);
  assert.deepEqual(audit.coverage[0]?.delegation, [modal]);
});
