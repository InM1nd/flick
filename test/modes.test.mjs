// Which mode is lit, and what is asked before one is turned on.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../app/index.html', import.meta.url), 'utf8'), cut = (a, z) => page.slice(page.indexOf(a), page.indexOf(z, page.indexOf(a)));
const make = new Function('pc', 'win', 'ask', 't', `const svc = null, sent = new Map(), lin = () => pc.linux, svcOf = () => undefined, busyOf = (id, b) => b, LOSE = () => 'Linux stops', quick = async () => 'sent';
  ${cut('const inLinux = (id)', 'function modes()')}${cut('async function setMode', 'const saveMode')}return { mode, setMode };`);
const MODES = [{ id: 'play', on: ['win:pad'], off: ['win:chat'] }, { id: 'work', on: ['win:code', 'win:chat'], off: ['win:pad'] }, { id: 'calm', on: [], off: ['win:chat'] }, { id: 'idle', on: [], off: ['win:pad', 'win:chat', 'win:code', 'linux'] }].map((m) => ({ name: m.id, volume: null, ...m }));
const setup = (last, open, { game = null, linux = null, modes = MODES, asked = [] } = {}) => make({ modes, mode: last && { id: last, busy: false }, game, linux }, { apps: ['pad', 'chat', 'code'].map((id) => ({ id, name: id, on: open.includes(id), confirm: id !== 'pad', keep: id === 'chat' })) }, async (...a) => { asked.push(a[1]); return false; }, (s, ...v) => (Array.isArray(s) ? String.raw({ raw: s }, ...v) : s));
const lit = (...a) => setup(...a).mode()[0];

assert.equal(lit('work', ['code', 'chat']), 'work'); assert.equal(lit('work', ['code']), 'work', 'one program closed by hand'); assert.equal(lit('work', ['chat', 'pad']), 'work');
assert.equal(lit('work', []), 'idle', 'all closed: the mode that names the most, not the first one that fits'); assert.equal(lit('work', ['pad']), 'play');
assert.equal(lit('play', ['pad', 'code', 'chat']), 'play', 'a program opened by hand'); assert.equal(lit('idle', ['code']), 'idle', 'it turns nothing on, so it stays');
assert.equal(lit(null, []), 'idle'); assert.equal(lit(null, ['pad', 'chat']), '', 'nothing chosen, nothing fits'); assert.equal(lit('gone', ['pad', 'chat']), '', 'the chosen mode was removed');
assert.equal(lit('work', ['pad', 'chat'], { modes: [MODES[0], { ...MODES[1], on: ['win:code'] }] }), 'work', 'nothing fits: the chosen one'); assert.equal(lit(null, ['pad', 'chat'], { game: 7 }), 'play', 'the game keeps the chat open');

const question = async (id, open, more) => { const asked = []; await setup(null, open, { ...more, asked }).setMode(id); return asked; }, close = (l) => `These programs close: ${l}. Whatever they are doing now will be cut off.`;
assert.deepEqual(await question('idle', ['pad', 'chat', 'code']), [close('chat, code')]); assert.deepEqual(await question('idle', ['chat'], { linux: { on: true } }), [close('chat') + '\n\nLinux stops'], 'one question for both');
assert.deepEqual(await question('idle', ['pad']), []); assert.deepEqual(await question('idle', ['chat'], { game: 7 }), [], 'stays open, so nothing to ask');
console.log('the right mode is lit');
