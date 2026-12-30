import assert from 'node:assert/strict';
import test from 'node:test';
import { dueAt, minutesSince, nightOf } from '../app/pc.mjs';

const at = (d, h, m = 0) => new Date(2026, 11, d, h, m), n = (d, h, m, a = '02:00', b = '06:55') => nightOf(at(d, h, m), a, b);
test('which night a moment belongs to', () => {
  assert.equal(n(28, 1, 59), null); assert.equal(n(28, 2, 0), '2026-12-28'); assert.equal(n(28, 6, 54), '2026-12-28'); assert.equal(n(28, 6, 55), null); assert.equal(n(28, 14, 0), null);
  assert.equal(n(28, 23, 30, '23:00', '07:00'), '2026-12-28'); assert.equal(n(29, 3, 0, '23:00', '07:00'), '2026-12-28', 'same night after midnight'); assert.equal(n(29, 7, 0, '23:00', '07:00'), null); assert.equal(nightOf(new Date(2027, 0, 1, 1), '23:00', '07:00'), '2026-12-31');
  assert.equal(minutesSince(at(28, 6, 55), '06:55'), 0); assert.equal(minutesSince(at(28, 7, 4), '06:55'), 9); assert.equal(minutesSince(at(28, 6, 54), '06:55'), 1439);
});
test('when an entry of the schedule is due', () => {
  const MIN = 60e3, due = (e, now) => dueAt(e, now - MIN, +now + 1.5 * MIN), all = [0, 1, 2, 3, 4, 5, 6]; // the 30th is a Wednesday
  assert.equal(due({ time: '18:00', days: [3] }, at(30, 17, 59)), +at(30, 18)); assert.equal(due({ time: '18:00', days: [3] }, at(30, 17, 58)), undefined); assert.equal(due({ time: '18:00', days: [3] }, at(30, 18, 1)), undefined); assert.equal(due({ time: '18:00', days: [2, 4] }, at(30, 17, 59)), undefined);
  assert.equal(due({ time: '00:00', days: [4] }, at(30, 23, 59)), +at(31, 0), 'the day is that of the start, not of the notice'); assert.equal(due({ time: '00:00', days: [3] }, at(30, 23, 59)), undefined);
  // A whole night in half-minute steps: summer time begins and ends, and every time comes exactly once.
  const zone = process.env.TZ; process.env.TZ = 'Europe/Berlin';
  try { for (const [m, d] of [[2, 29], [9, 25]]) for (const time of ['01:59', '02:30', '03:00', '03:30']) { const seen = new Set(); for (let now = +new Date(2026, m, d, 0); now < +new Date(2026, m, d, 6); now += 30e3) { const x = due({ time, days: all }, now); if (x) seen.add(x); } assert.equal(seen.size, 1, `${m} ${time}`); } } finally { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; }
});
