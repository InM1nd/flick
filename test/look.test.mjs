// A look saved by any version of the page, or a broken one, becomes a look that can be shown.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8'), cut = (a, z) => page.slice(page.indexOf(a), page.indexOf(z, page.indexOf(a)));
const { BLOCKS, ORDER, clean } = new Function('t', `${cut('const BLOCKS =', 'const stored =')}return { BLOCKS, ORDER, clean };`)((s) => String(s));
const all = Object.keys(BLOCKS).sort(), copy = (x) => structuredClone(x);
for (const [n, l] of Object.entries(ORDER)) { assert.equal(l.length, Number(n)); assert.deepEqual(l.flat().sort(), all, 'every block has a place'); }

const none = { wide: [], phone: [], hide: [], dull: [], colors: {} }, [left, right] = ORDER[2], places = (v) => { const { wide, phone } = clean(v); return { wide, phone }; };
assert.deepEqual(clean(undefined), none);
assert.deepEqual(clean({ left, right, hide: ['send'], colors: { '': 250 } }), { ...none, hide: ['send'], colors: { '': 250 } }, 'the first look, blocks not moved');
const moved = [['games', ...left], ['services', 'apps', 'logins']]; assert.deepEqual(places({ left: moved[0], right: moved[1] }), { wide: moved, phone: moved }, 'the first look, one block moved');
const three = [['modes', 'power', 'state', 'send', 'extra'], ['sound', 'linux', 'services', 'logins'], ['apps', 'games']];
assert.deepEqual(places({ cols: { 2: moved, 4: [...three, []] } }), { wide: three, phone: moved }, 'an arrangement for each number of columns: the widest one stays, empty columns go');
assert.deepEqual(places({ cols: { 2: moved, 4: three }, wide: [], phone: [] }), { wide: [], phone: [] }, 'put back to the default, although the old one is still stored');
assert.deepEqual(clean({ wide: [['apps', 'apps', 'gone', 'constructor'], 'no', ['games'], ['state']] }).wide, [['apps', ...ORDER[3][0]], ['games', 'services', 'logins'], ['state']], 'unknown and double ones go, missing ones are put into a column');
assert.deepEqual(clean({ wide: [all] }).wide, [all], 'all in one column'); assert.deepEqual(clean({ phone: [[], all] }).phone, [[], all], 'a tab may be empty');
for (const v of [clean({ wide: three, phone: moved }), clean({ cols: { 3: three } })]) assert.deepEqual(clean(copy(v)), v);
for (const bad of [null, 5, [], { wide: 7, phone: 'x' }, { wide: [[]], phone: [[], []] }, { wide: null, cols: 7 }, { cols: null, hide: 1 }, { cols: { 2: 'x', 9: [[]] }, left: 3 }]) assert.deepEqual(clean(bad), none, JSON.stringify(bad));
assert.deepEqual(clean({ hue: 250, play: 25 }).colors, { '': 250, work: 250, play: 25 });
console.log('looks are read');
