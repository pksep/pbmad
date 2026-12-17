import assert from 'node:assert/strict';
import { test } from 'node:test';

import { computeLayout, DEFAULT_LAYOUT_OPTIONS } from '../src/shared/layout.js';

test('цепочка зависимостей раскладывается по слоям слева направо', () => {
  const layout = computeLayout([
    { id: 'a', needs: [], height: 44 },
    { id: 'b', needs: ['a'], height: 44 },
    { id: 'c', needs: ['b'], height: 44 },
  ]);

  const layers = new Map(layout.nodes.map((node) => [node.id, node.layer]));

  assert.deepEqual([...layers], [['a', 0], ['b', 1], ['c', 2]]);
  assert.equal(layout.edges.length, 2);
  assert.equal(
    layout.width,
    DEFAULT_LAYOUT_OPTIONS.padding * 2 + 3 * DEFAULT_LAYOUT_OPTIONS.nodeWidth + 2 * DEFAULT_LAYOUT_OPTIONS.gapX,
  );

  const first = layout.nodes[0];
  const second = layout.nodes[1];

  assert.ok(first !== undefined && second !== undefined);
  assert.ok(first.x < second.x);
  assert.equal(first.portY, first.y + DEFAULT_LAYOUT_OPTIONS.portOffset);
});

test('узел ставится после всех своих зависимостей', () => {
  const layout = computeLayout([
    { id: 'a', needs: [], height: 44 },
    { id: 'b', needs: [], height: 44 },
    { id: 'c', needs: ['a', 'b'], height: 44 },
  ]);

  const byId = new Map(layout.nodes.map((node) => [node.id, node]));

  assert.equal(byId.get('a')?.layer, 0);
  assert.equal(byId.get('b')?.layer, 0);
  assert.equal(byId.get('c')?.layer, 1);
  assert.equal(layout.edges.length, 2);
});

test('цикл зависимостей не зацикливает раскладку', () => {
  const layout = computeLayout([
    { id: 'a', needs: ['b'], height: 44 },
    { id: 'b', needs: ['a'], height: 44 },
  ]);

  assert.equal(layout.nodes.length, 2);
});

test('пустой вход даёт пустую раскладку', () => {
  const layout = computeLayout([]);

  assert.deepEqual(layout.nodes, []);
  assert.deepEqual(layout.edges, []);
});
