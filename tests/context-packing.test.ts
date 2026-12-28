import assert from 'node:assert/strict';
import { test } from 'bun:test';

import { compactContext, estimateTokens, packContext } from '../src/core/run-context.js';

test('приоритет и focus сохраняют полезный блок при том же byte-бюджете', () => {
  const blocks = [
    'Общие сведения о проекте',
    'Длинная справка без связи с задачей ' + 'x'.repeat(70),
    { text: 'src/router/routes.ts содержит требуемый маршрут', priority: 10 },
  ] as const;
  const baseline = compactContext(blocks.map(block => typeof block === 'string' ? block : block.text), 100);
  const improved = packContext(blocks, 100, ['src/router/routes.ts']);

  assert.doesNotMatch(baseline, /src\/router\/routes\.ts/);
  assert.match(improved, /src\/router\/routes\.ts/);
  assert.ok(Buffer.byteLength(improved, 'utf8') <= 100);
  assert.ok(estimateTokens(improved) > 0);
});

test('обязательные блоки сохраняются, а выбранные блоки возвращаются в исходном порядке', () => {
  const context = packContext([
    { text: 'Первый обязательный блок', required: true },
    { text: 'Низкоприоритетная справка', priority: 1 },
    { text: 'Второй обязательный блок', required: true },
  ], 120);

  assert.match(context, /Первый обязательный блок/);
  assert.match(context, /Второй обязательный блок/);
  assert.ok(context.indexOf('Первый') < context.indexOf('Второй'));
});

test('дубликат с обязательным приоритетом не теряет обязательность', () => {
  const context = packContext([
    { text: 'Общий блок', priority: 1 },
    { text: 'Общий блок', required: true },
  ], 20);

  assert.equal(context, 'Общий блок\n');
});

test('стресс-упаковка не превышает лимит, детерминирована и не дублирует блоки', () => {
  for (let seed = 1; seed <= 250; seed += 1) {
    const blocks = Array.from({ length: 24 }, (_, index) => ({
      text: `block-${index % 9} ${'абв'.repeat((seed * (index + 3)) % 17)}`,
      priority: (seed + index) % 11,
      required: index === 0 || index === 23,
    }));
    const limit = 80 + (seed % 120);
    const first = packContext(blocks, limit, ['block-3']);
    const second = packContext(blocks, limit, ['block-3']);

    assert.equal(first, second);
    assert.ok(Buffer.byteLength(first, 'utf8') <= limit);
    const unique = new Set(first.trim() ? first.trim().split('\n\n') : []);
    assert.equal(unique.size, first.trim() ? first.trim().split('\n\n').length : 0);
  }
});
