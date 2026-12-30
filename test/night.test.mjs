import assert from 'node:assert/strict';
import test from 'node:test';
import { minutesSince, nightOf } from '../app/pc.mjs';

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m), n = (d, h, m, a = '02:00', b = '06:55') => nightOf(at(d, h, m), a, b);
test('which night a moment belongs to', () => {
  assert.equal(n(28, 1, 59), null); assert.equal(n(28, 2, 0), '2026-12-28'); assert.equal(n(28, 6, 54), '2026-12-28'); assert.equal(n(28, 6, 55), null); assert.equal(n(28, 14, 0), null);
  assert.equal(n(28, 23, 30, '23:00', '07:00'), '2026-12-28'); assert.equal(n(29, 3, 0, '23:00', '07:00'), '2026-12-28', 'same night after midnight'); assert.equal(n(29, 7, 0, '23:00', '07:00'), null); assert.equal(nightOf(new Date(2027, 0, 1, 1), '23:00', '07:00'), '2026-12-31');
  assert.equal(minutesSince(at(28, 6, 55), '06:55'), 0); assert.equal(minutesSince(at(28, 7, 4), '06:55'), 9); assert.equal(minutesSince(at(28, 6, 54), '06:55'), 1439);
});
