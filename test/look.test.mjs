// A look saved by any version of the page, or a broken one, becomes a look that can be shown.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8'), cut = (a, z) => page.slice(page.indexOf(a), page.indexOf(z, page.indexOf(a)));
const { BLOCKS, ORDER, clean } = new Function('t', `${cut('const BLOCKS =', 'const stored =')}return { BLOCKS, ORDER, clean };`)((s) => String(s));
const all = Object.keys(BLOCKS).sort(), copy = (x) => structuredClone(x);
for (const [n, l] of Object.entries(ORDER)) { assert.equal(l.length, Number(n)); assert.deepEqual(l.flat().sort(), all, 'every block has a place'); }

assert.deepEqual(clean(undefined), { cols: {}, hide: [], dull: [], colors: {} });
const [left, right] = ORDER[2];
assert.deepEqual(clean({ left, right, hide: ['send'], colors: { '': 250 } }), { cols: {}, hide: ['send'], dull: [], colors: { '': 250 } }, 'the old look, blocks not moved');
assert.deepEqual(clean({ left: ['games', ...left], right: right.filter((x) => x !== 'games') }).cols, { 2: [['games', ...left], ['services', 'apps', 'logins']] }, 'the old look, one block moved');
assert.deepEqual(clean({ cols: { 3: [['apps', 'apps', 'gone', 'constructor'], 'no'] } }).cols, { 3: [['apps', ...ORDER[3][0]], ORDER[3][1], ['games']] }, 'unknown and double ones go, missing ones come to their own column');
const moved = clean({ cols: { 4: [[...all], [], [], []] } }); assert.deepEqual(moved.cols, { 4: [all, [], [], []] }, 'a column may be empty'); assert.deepEqual(clean(copy(moved)), moved);
for (const bad of [null, 5, [], { cols: 7 }, { cols: null, hide: 1 }, { cols: { 2: 'x', 9: [[]] }, left: 3 }]) { const v = clean(bad); assert.deepEqual([v.cols, v.hide, v.dull], [{}, [], []]); }
assert.deepEqual(clean({ hue: 250, play: 25 }).colors, { '': 250, work: 250, play: 25 });
console.log('looks are read');
