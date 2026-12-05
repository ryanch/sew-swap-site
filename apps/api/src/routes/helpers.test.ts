import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scopeFilters } from './pods';

const helper = { kind: 'helper' as const, userId: 'h', podIds: new Set(['p1', 'default']) };

test('managers keep their filters as they are', () => {
  const f = { skill: '3', pod: 'p9' };
  assert.equal(scopeFilters({ kind: 'manager' }, f), f);
});

test("helpers are limited to their pods and can't filter by skill", () => {
  assert.deepEqual(scopeFilters(helper, { needs: 'shipping' }), { needs: 'shipping', inPods: helper.podIds });
  assert.deepEqual(scopeFilters(helper, { pod: 'p1' }), { pod: 'p1', inPods: helper.podIds });
  assert.equal(typeof scopeFilters(helper, { pod: 'p2' }), 'string');
  assert.equal(typeof scopeFilters(helper, { skill: 'none' }), 'string');
});
