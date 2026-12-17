import assert from 'node:assert/strict';
import { test } from 'node:test';

import { parseDocument } from '../src/core/frontmatter.js';

test('разбирает frontmatter и тело', () => {
  const document = parseDocument('---\nid: demo\nsteps:\n  - id: one\n---\n\n# Заголовок\n');

  assert.equal(document.error, null);
  assert.equal(document.frontmatter.id, 'demo');
  assert.deepEqual(document.frontmatter.steps, [{ id: 'one' }]);
  assert.equal(document.body, '\n# Заголовок\n');
});

test('файл без frontmatter считается целиком телом', () => {
  const document = parseDocument('# Только текст\n');

  assert.equal(document.error, null);
  assert.deepEqual(document.frontmatter, {});
  assert.equal(document.body, '# Только текст\n');
});

test('некорректный YAML возвращает ошибку и пустой frontmatter', () => {
  const document = parseDocument('---\nid: [не закрыт\n---\nтекст\n');

  assert.notEqual(document.error, null);
  assert.deepEqual(document.frontmatter, {});
  assert.equal(document.body, 'текст\n');
});

test('frontmatter не в начале файла не разбирается', () => {
  const document = parseDocument('\n---\nid: demo\n---\n');

  assert.deepEqual(document.frontmatter, {});
  assert.equal(document.body, '\n---\nid: demo\n---\n');
});
