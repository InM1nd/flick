// The real server against the pretend Windows. FLICK_FAST turns minutes into fractions of a second.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { APPS, HOST, ROOT, sleep, viaTailscale, world } from './world.mjs';

const hm = (o) => { const d = new Date(Date.now() + o * 60e3); return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; };
const night = { 'data/schedule.json': { night: true, morning: false, sleep: hm(-60), wake: hm(60), lang: 'uk' } };
// Wednesday the 30th of December 2026, 17:59:57 for the server, and a mode "day" that opens the chat at 18:00.
const clock = (h, m, s) => String(+new Date(2026, 11, 30, h, m, s)), DAY = { id: 'plan-1', mode: 'day', time: '18:00', days: [3] }, TODAY = 'Wed Dec 30 2026 18:00';
const plan = ({ list = [DAY], at = [17, 59, 57], state, modes = [], ...more } = {}) => ({
  config: { apps: APPS, modes: [{ id: 'day', name: 'Day', on: ['win:chat'] }, ...modes] }, state, env: { NODE_OPTIONS: '--import=' + pathToFileURL(path.join(ROOT, 'test/clock.mjs')).href },
  data: { clock: clock(...at), 'data/plans.json': { lang: 'uk', list }, ...more },
});
const due = async (w) => { await w.until(async () => (await w.pc()).due); return (await w.pc()).due; }, kept = (w) => JSON.parse(fs.readFileSync(path.join(w.dir, 'data/plans.json'), 'utf8')).list;
const linux = { beforeStop: ['backup "$HOME"; echo it\'s'] }, ubuntu = { linux: true, distros: ['Ubuntu', 'Debian'] };
const found = (w) => w.until(async () => (await w.pc()).linux); // looked up after the start

test('server', { concurrency: 12 }, async (t) => {
  const it = (name, options, fn) => t.test(name, async (t) => fn(await world(t, options)));
  await Promise.all([
    it('an empty config: a working page, no empty blocks, no WSL', { config: { apps: [] } }, async (w) => {
      const p = await w.pc(), v = await w.windows(); assert.equal(p.linux, null); assert.deepEqual(p.modes, []); assert.equal(p.steam, false); assert.equal(p.gpu, null); assert.deepEqual(v.games, []); assert.deepEqual(v.apps, []); assert.ok(v.memory.used > 0); assert.equal(v.memory.linux, null);
      assert.equal((await w.post({ id: 'linux', action: 'off' }))[0], 400); assert.equal((await w.post({ id: 'game', action: '10' }))[0], 400);
      await w.post({ id: 'pc', action: 'off' }); await w.until(() => w.cmds().some((c) => c.shutdown)); assert.ok(!w.cmds().some((c) => c.wsl)); assert.doesNotMatch(w.log(), /Error|at .*\.mjs/);
    }),
    it('Steam, a drive and a sound card that are not there', { config: { steam: process.platform === 'win32' ? 'C:\\no such folder\\Steam' : '/no such folder/Steam', disks: ['Q'] }, state: { vol: null } }, async (w) => { const p = await w.pc(); assert.deepEqual(p.disks, []); assert.equal(p.sound, null); assert.deepEqual((await w.windows()).games, []); assert.equal((await w.get('/games/10.jpg')).code, 404); }),
    it('dry run: nothing reaches Windows', { dry: true, config: { apps: APPS, modes: [{ id: 'play', off: ['win:chat'], volume: 20 }], linux }, state: { ...ubuntu, auto: { chat: true }, procs: { chat: 1 } } }, async (w) => {
      await found(w); assert.equal((await w.pc()).dry, true);
      for (const b of [{ id: 'win:chat', action: 'off' }, { id: 'linux', action: 'off' }, { id: 'sound', action: 'volume', value: 5 }, { id: 'sound', action: 'mute', value: true }, { id: 'media', action: 'next' }, { id: 'link', url: 'https://example.com' }, { id: 'clip', text: 'x' }, { id: 'auto', action: 'chat', value: false }, { id: 'schedule', night: false, morning: true, sleep: '02:00', wake: '07:00', start: 'play' }]) assert.ok([200, 202].includes((await w.post(b))[0]), JSON.stringify(b));
      await w.until(async () => !(await w.pc()).linux.busy);
      for (const action of ['sleep', 'off', 'restart']) { await w.post({ id: 'pc', action, force: true }); await w.until(async () => new RegExp(`pc ${action} \\(dry\\)`).test(w.log())); await w.until(async () => !(await w.pc()).plan); }
      await w.post({ id: 'mode', action: 'play' }); await sleep(300); assert.deepEqual(w.cmds(), []); assert.ok(!fs.existsSync(path.join(w.dir, 'data/restore.json')));
    }),
    it('apps: open, close, a failure is shown', { config: { apps: APPS }, state: { procs: { chat: 1 } } }, async (w) => {
      const chat = async () => (await w.windows()).apps[0]; assert.equal((await chat()).on, true); await w.post({ id: 'win:chat', action: 'off' }); assert.equal((await w.post({ id: 'win:chat', action: 'off' }))[0], 409); await w.until(async () => !(await chat()).busy); assert.equal((await chat()).on, false);
      await w.post({ id: 'win:chat', action: 'on' }); await w.until(async () => (await chat()).on); const open = w.cmds().find((c) => c.cmd === 'open'); assert.equal(open.line, '"--quiet mode" "a\\"b"'); assert.equal(open.exe, 'C:\\Programs\\App\\app.exe');
      w.set({ stubborn: true }); await w.post({ id: 'win:chat', action: 'off' }); await w.until(async () => (await chat()).error); assert.equal((await chat()).error, 'The app did not close');
      for (const id of ['win:nothing', 'win:__proto__', 'nothing', 5]) assert.equal((await w.post({ id, action: 'on' }))[0], 400);
      assert.match((await w.get('/icons/app/chat')).text, /^<svg/, 'no icon in the file: a letter');
    }),
    it('modes', { config: { apps: APPS, modes: [{ id: 'play', off: ['win:chat', 'win:store'], volume: 35 }, { id: 'quiet', name: 'Quiet', on: ['win:chat'], off: ['linux'] }] }, state: { game: 7, procs: { chat: 1, store: 1 } } }, async (w) => {
      assert.equal((await w.pc()).mode, null); assert.equal((await w.post({ id: 'mode', action: 'nope' }))[0], 400); await w.post({ id: 'mode', action: 'play' }); await w.until(() => w.count('volume')); assert.equal(w.cmds().find((c) => c.cmd === 'volume').value, 35); assert.equal((await w.pc()).mode.id, 'play'); await w.until(() => w.count('close')); await sleep(300); assert.deepEqual(w.cmds().filter((c) => c.procs).map((c) => c.procs[0]), ['chat'], 'the game still needs its store');
      assert.equal((await w.post({ id: 'mode', action: 'quiet' }))[0], 202, 'Linux is named, but this PC has none'); await w.until(() => w.count('open')); await w.until(async () => !(await w.pc()).mode.busy); assert.equal((await w.pc()).mode.error, null); assert.ok(!w.cmds().some((c) => c.wsl));
    }),
    it('autostart: the first value is kept for uninstall', { config: { apps: APPS }, state: { auto: { chat: true } } }, async (w) => {
      assert.equal((await w.windows()).apps[0].auto, true); assert.equal((await w.windows()).apps[1].auto, null); await w.post({ id: 'auto', action: 'chat', value: false }); w.set({ auto: { chat: false } }); await w.post({ id: 'auto', action: 'chat', value: true });
      assert.equal(JSON.parse(fs.readFileSync(path.join(w.dir, 'data/restore.json'), 'utf8')).autostart.chat.value, true); assert.equal((await w.post({ id: 'auto', action: 'store', value: true }))[0], 400);
    }),
    it('Linux: own commands first, then off, then on', { config: { linux }, state: { ...ubuntu, others: ['Debian'] } }, async (w) => {
      await found(w); const l = async () => (await w.pc()).linux; assert.equal((await l()).on, true); await w.post({ id: 'linux', action: 'off' }); await w.until(async () => !(await l()).busy && !(await l()).on);
      let c = w.cmds().map((x) => x.wsl.join(' ')); assert.match(c[0], /^-d Ubuntu --exec \/bin\/sh -lc backup "\$HOME"; echo it's$/); assert.match(c[1], /-u root .*systemctl poweroff/); assert.equal(c.length, 2, 'another distribution is running, so no --shutdown');
      w.set({ others: [] }); await w.post({ id: 'linux', action: 'on' }); await w.until(async () => !(await l()).busy && (await l()).on); await w.post({ id: 'linux', action: 'off' }); await w.until(() => w.cmds().some((x) => x.wsl.join() === '--shutdown'));
    }),
    it('Linux is stopped before the PC goes off', { config: { linux }, state: ubuntu }, async (w) => { await found(w); await w.post({ id: 'pc', action: 'off' }); await w.until(() => w.cmds().some((c) => c.shutdown)); const c = w.cmds(); assert.ok(c.findIndex((x) => x.wsl?.at(-1).includes('poweroff')) < c.findIndex((x) => x.shutdown)); assert.deepEqual(c.at(-1).shutdown, ['/h']); }),
    it('Linux: found by itself, left alone by the modes until told', { config: { apps: APPS, modes: [{ id: 'play', off: ['win:chat'] }] }, state: { ...ubuntu, procs: { chat: 1 } } }, async (w) => {
      await found(w); assert.equal((await w.pc()).linux.on, true);
      await w.post({ id: 'mode', action: 'play' }); await w.until(() => w.count('close')); await sleep(300); assert.ok(!w.cmds().some((c) => c.wsl));
      assert.equal((await w.post({ id: 'setup', action: 'mode', mode: { id: 'play', on: [], off: ['win:chat', 'linux'] } }, viaTailscale()))[0], 200); assert.deepEqual(w.config().modes, [{ id: 'play', on: [], off: ['win:chat', 'linux'] }]);
      await w.post({ id: 'mode', action: 'play' }); await w.until(async () => !(await w.pc()).linux.on);
    }),
    it('Linux: turned off in config.json', { config: { linux: { enabled: false } }, state: ubuntu }, async (w) => { await sleep(1500); assert.equal((await w.pc()).linux, null); }),
    it('graphics cards: all sensors, only the load, none', { state: { gpu: { from: 'nvidia', temp: 61, load: 37, watts: 128 } } }, async (w) => {
      assert.equal((await w.pc()).gpu.temp, 61); w.set({ gpu: { from: 'windows', temp: null, load: 12, watts: null } }); assert.deepEqual((await w.pc()).gpu, { from: 'windows', temp: null, load: 12, watts: null }); w.set({ gpu: null }); assert.equal((await w.pc()).gpu, null);
    }),
    it('programs: added on the PC only, changed and removed from everywhere', { config: { apps: APPS }, state: { programs: [{ name: 'Нотатки', exe: 'C:\\N\\notes.exe', line: '--a "b c"', proc: 'notes', run: 'Notes' }, { name: 'Chat', exe: 'C:\\c.exe', line: '', proc: 'CHAT', run: null }, { name: 'Shell', exe: 'C:\\p.exe', line: '', proc: 'powershell', run: null }] } }, async (w) => {
      const far = viaTailscale(), set = (b, h) => w.post({ id: 'setup', ...b }, h); assert.equal((await w.pc()).here, true); assert.equal((await w.pc()).add, true); const there = JSON.parse((await w.get('/api/pc', far)).text); assert.deepEqual([there.here, there.add], [false, false]);
      for (const b of [{ action: 'list' }, { action: 'add', key: '1' }]) assert.equal((await set(b, far))[0], 403);
      assert.equal((await set({ action: 'add', key: '1' }))[0], 400, 'nothing was offered yet'); const list = JSON.parse((await set({ action: 'list' }))[1]); assert.deepEqual(list.map((p) => p.name), ['Нотатки'], 'known ones and parts of Windows are left out');
      assert.equal((await set({ action: 'add', key: list[0].key, exe: 'C:\\evil.exe' }))[0], 200); const a = w.config().apps.at(-1); assert.deepEqual(a, { id: 'app', name: 'Нотатки', processes: ['notes'], exe: 'C:\\N\\notes.exe', args: ['--a', 'b c'], autostart: { run: 'Notes' } });
      assert.equal((await set({ action: 'edit', app: 'app', name: 'Notes', confirm: true, keep: false }, far))[0], 200); assert.equal((await w.windows()).apps.find((x) => x.id === 'app').name, 'Notes'); assert.equal((await set({ action: 'edit', app: 'app', name: '  ', confirm: true, keep: false }))[0], 500); assert.equal(w.config().apps.at(-1).name, 'Notes');
      const mode = (m, h) => set({ action: 'mode', mode: m }, h), names = async () => (await w.pc()).modes.map((m) => m.id); const [code, one] = await mode({ name: 'Evening', on: ['win:app'], off: ['win:chat'] }, far); assert.equal(code, 200); await sleep(5); const two = (await mode({ name: 'Два', on: [], off: [] }, far))[1]; assert.deepEqual(await names(), [one, two]);
      for (const m of [{ name: 'x', on: ['win:nope'], off: [] }, { name: ' ', on: [], off: [] }, { name: 'x', on: [], off: [], exe: 'C:\\evil.exe' }, { id: '../x', name: 'x' }]) assert.equal((await mode(m, far))[0], 500, JSON.stringify(m)); assert.equal((await mode('x'))[0], 400);
      assert.equal((await set({ action: 'remove', app: 'app' }, far))[0], 200); assert.deepEqual([w.config().modes[0].on, w.config().apps.length], [[], 2]); assert.equal((await set({ action: 'mode-remove', app: one }, far))[0], 200); assert.deepEqual(await names(), [two]); assert.notEqual((await mode({ name: 'Again', on: [], off: [] }))[1], one, 'the schedule may still name the old one');
      fs.writeFileSync(path.join(w.dir, 'config.json'), '{ broken'); const no = await mode({ name: 'x', on: [], off: [] }); assert.equal(no[0], 500); assert.match(no[1], /fix it first/); assert.equal(fs.readFileSync(path.join(w.dir, 'config.json'), 'utf8'), '{ broken');
    }),
    it('morning: starts the chosen mode when nobody is there', { config: { apps: APPS, modes: [{ id: 'day', name: 'Day', on: ['win:chat', 'linux'] }] }, data: { 'data/schedule.json': { night: false, morning: true, sleep: hm(-300), wake: hm(-1), start: 'day', lang: 'en' } }, state: { distros: ['Ubuntu'], linux: false } }, async (w) => { await w.until(() => w.count('open')); assert.equal((await w.pc()).mode.id, 'day'); }),
    it('morning: a removed mode starts nothing', { config: { apps: APPS }, data: { 'data/schedule.json': { night: false, morning: true, sleep: hm(-300), wake: hm(-1), start: 'day', lang: 'en' } } }, async (w) => { await sleep(1500); assert.equal(w.count('open'), 0); await w.post({ id: 'schedule', night: false, morning: false, sleep: '02:00', wake: '07:00', start: 'day' }); assert.equal((await w.pc()).sched.start, ''); }),
    it('timer: visible, sleeps even while a game runs', { state: { game: 5 } }, async (w) => {
      assert.deepEqual(await w.post({ id: 'pc', action: 'sleep', when: 'timer', min: 90 }), [202, 'ok']); const seen = []; await w.until(async () => { const s = (await w.pc()).plan?.stage; if (s && s !== seen.at(-1)) seen.push(s); return w.count('sleep'); }, 15_000); assert.deepEqual(seen.slice(0, 2), ['timer', 'count']); assert.equal(w.count('sleep'), 1); assert.ok(w.count('toast'));
    }),
    it('timer: cancel', {}, async (w) => { await w.post({ id: 'pc', action: 'sleep', when: 'timer', min: 30 }); await sleep(100); assert.equal((await w.post({ id: 'pc', action: 'cancel' }))[0], 200); await sleep(3600); assert.equal(w.count('sleep'), 0); assert.equal((await w.pc()).plan, null); }),
    it('timer: a refused order does not lose it, a new one replaces it', { state: { game: 5 } }, async (w) => {
      await w.post({ id: 'pc', action: 'sleep', when: 'timer', min: 90 }); await sleep(200); const { at } = (await w.pc()).plan; const no = await w.post({ id: 'pc', action: 'off' }); assert.equal(no[0], 409); assert.match(no[1], /game 5|a Steam game/); await sleep(200); const p = (await w.pc()).plan; assert.equal(p.stage, 'timer'); assert.equal(p.at, at);
      assert.equal((await w.post({ id: 'pc', action: 'sleep', force: true }))[0], 202); await w.until(() => w.count('sleep')); await sleep(9000); assert.equal(w.count('sleep'), 1, 'only once');
    }),
    it('turn-off timer: visible, turns off even while a game runs, stays off in the morning', { state: { game: 5 }, data: { 'data/schedule.json': { night: false, morning: true, sleep: hm(-300), wake: hm(300), lang: 'en' } } }, async (w) => {
      assert.equal((await w.post({ id: 'pc', action: 'restart', when: 'timer', min: 30 }))[0], 400); assert.equal((await w.post({ id: 'pc', action: 'off', when: 'timer', min: 45 }))[0], 400);
      assert.deepEqual(await w.post({ id: 'pc', action: 'off', when: 'timer', min: 60 }), [202, 'ok']); const p = (await w.pc()).plan; assert.deepEqual([p.action, p.stage], ['off', 'timer']);
      await w.post({ id: 'extras', action: 'timer', value: false }); assert.equal((await w.pc()).plan.at, p.at, 'one that is running goes on');
      await w.until(() => w.cmds().some((c) => c.shutdown), 15_000); const c = w.cmds(); assert.deepEqual(c.find((x) => x.shutdown).shutdown, ['/h']); assert.match(c.find((x) => x.cmd === 'toast').text, /turns off in a minute/); assert.match(w.log(), /notify: The PC turns off in a minute/); assert.equal(w.count('sleep'), 0);
      const i = c.findIndex((x) => x.cmd === 'waketask' && !x.on); assert.ok(i >= 0 && c.findIndex((x) => x.shutdown) > i);
    }),
    it('turn-off timer: cancel, switched off under "Extras"', {}, async (w) => {
      await w.post({ id: 'pc', action: 'off', when: 'timer', min: 30 }); await w.until(async () => (await w.pc()).plan?.stage === 'count'); assert.equal((await w.post({ id: 'pc', action: 'cancel' }))[0], 200);
      await w.post({ id: 'extras', action: 'timer', value: false }); const no = await w.post({ id: 'pc', action: 'off', when: 'timer', min: 30 }); assert.equal(no[0], 409); assert.match(no[1], /Extras/); assert.equal((await w.pc()).plan, null);
      assert.equal((await w.post({ id: 'pc', action: 'sleep', when: 'timer', min: 30 }))[0], 202, 'the sleep timer has no switch'); await w.post({ id: 'pc', action: 'cancel' }); await sleep(1500); assert.ok(!w.cmds().some((c) => c.shutdown)); assert.equal(w.count('sleep'), 0);
    }),
    it('plan: a notice, then the mode, once', plan(), async (w) => {
      const d = await due(w); assert.deepEqual([d.mode, d.why], ['day', null]); assert.equal(w.count('open'), 0); await w.until(() => w.count('toast')); assert.equal(w.cmds().find((c) => c.cmd === 'toast').text, 'Режим «Day» увімкнеться за хвилину. Скасувати можна у Flick.');
      await w.until(() => w.count('open')); assert.equal((await w.pc()).mode.id, 'day'); await w.until(async () => !(await w.pc()).due); assert.equal(kept(w)[0].done, TODAY);
      await w.until(async () => !(await w.pc()).mode.busy); await w.post({ id: 'win:chat', action: 'off' }); await w.until(() => w.count('close')); await w.post({ id: 'plans', action: 'save', entry: { ...DAY, days: [2, 3] } }); // changed within the same minute
      fs.writeFileSync(path.join(w.dir, 'clock'), clock(17, 59, 57)); await sleep(5000); assert.equal(w.count('open'), 1, 'the clock was set back'); assert.equal(w.count('toast'), 1);
    }),
    it('plan: not after a restart, not on another day, not switched off', plan({ list: [{ ...DAY, done: TODAY }, { ...DAY, id: 'b', days: [2, 4] }] }), async (w) => { assert.equal((await w.pc()).plans.length, 2); await sleep(5000); assert.equal(w.count('toast') + w.count('open'), 0); }),
    it('plan: switched off under "Extras", the entries stay', plan({ 'data/extras.json': { plan: false } }), async (w) => { await sleep(5000); assert.equal(w.count('toast') + w.count('open'), 0); assert.equal((await w.pc()).plans.length, 1); }),
    it('plan: switched off during the countdown', plan(), async (w) => { await due(w); await w.post({ id: 'extras', action: 'plan', value: false }); assert.equal((await w.pc()).due, null); await sleep(4000); assert.equal(w.count('open'), 0); }),
    it('plan: cancel', plan(), async (w) => { await due(w); assert.equal((await w.post({ id: 'plans', action: 'cancel' }, viaTailscale()))[0], 200); assert.equal((await w.pc()).due, null); await sleep(4500); assert.equal(w.count('open'), 0); assert.equal(w.count('toast'), 1); assert.equal(kept(w)[0].done, TODAY); }),
    it('plan: changed during the countdown', plan({ modes: [{ id: 'eve', on: ['win:store'], name: 'Eve' }] }), async (w) => { await due(w); await w.post({ id: 'plans', action: 'save', entry: { ...DAY, mode: 'eve' } }); await w.until(() => w.count('open')); await sleep(1000); assert.deepEqual(w.cmds().filter((c) => c.cmd === 'open').map((c) => c.procs[0]), ['store']); }),
    it('plan: a game is running', plan({ state: { game: 5 } }), async (w) => {
      await w.until(async () => (await w.pc()).due?.why); assert.equal((await w.pc()).due.why, 'Running now: a Steam game'); assert.match(w.log(), /notify: Mode “Day” did not start/); await sleep(1000); assert.equal(w.count('open'), 0); assert.ok((await w.pc()).due, 'shown until it is closed');
      await w.post({ id: 'plans', action: 'cancel' }); assert.equal((await w.pc()).due, null); await sleep(1000); assert.equal(w.count('open'), 0);
    }),
    it('plan: a program that must not be closed without asking', plan({ list: [{ ...DAY, mode: 'calm' }], modes: [{ id: 'calm', name: 'Calm', off: ['win:store', 'win:chat'] }], state: { procs: { store: 1, chat: 1 } } }), async (w) => { await w.until(async () => (await w.pc()).due?.why); assert.equal((await w.pc()).due.why, 'Running now: Game Store'); assert.equal(w.count('close'), 0); }),
    it('plan: the PC is just turning off', plan(), async (w) => { await due(w); await w.until(async () => (await w.pc()).due.at - (await w.pc()).now < 700); await w.post({ id: 'pc', action: 'off' }); await w.until(async () => (await w.pc()).due?.why); assert.equal((await w.pc()).due.why, 'The PC is just turning off'); assert.equal(w.count('open'), 0); }),
    it('plan: the mode is on already', plan({ state: { procs: { chat: 1 } } }), async (w) => { await sleep(4500); assert.equal(w.count('toast') + w.count('open'), 0); assert.equal(kept(w)[0].done, TODAY); assert.deepEqual((await w.pc()).mode, { id: 'day', busy: false, error: null }, 'or the page keeps another one lit'); }),
    it('plan: another mode did the same during the countdown', plan({ modes: [{ id: 'eve', on: ['win:chat'], name: 'Eve' }] }), async (w) => { await due(w); await w.post({ id: 'mode', action: 'eve' }); await w.until(async () => !(await w.pc()).mode.busy); assert.equal((await w.pc()).mode.id, 'eve'); await w.until(async () => !(await w.pc()).due); assert.equal((await w.pc()).mode.id, 'day'); assert.equal(w.count('open'), 1); }),
    it('plan: a little late after waking up, with a notice', plan({ at: [18, 0, 20] }), async (w) => { await due(w); assert.equal(w.count('open'), 0); await w.until(() => w.count('open')); }),
    it('plan: too late after waking up', plan({ at: [18, 1, 5] }), async (w) => { await sleep(3000); assert.equal(w.count('toast') + w.count('open'), 0); }),
    it('plan: the PC slept during the countdown', plan(), async (w) => { await due(w); fs.writeFileSync(path.join(w.dir, 'clock'), clock(18, 30, 0)); await sleep(3000); assert.equal(w.count('open'), 0); assert.equal((await w.pc()).due, null); }),
    it('plan: an entry set for this very minute means the next time', plan({ list: [], at: [18, 0, 5] }), async (w) => { assert.equal((await w.post({ id: 'plans', action: 'save', entry: { mode: 'day', time: '18:00', days: [3] }, lang: 'en' }))[0], 200); await sleep(3000); assert.equal(w.count('toast'), 0); }),
    it('plan: comes before the mode of the morning', plan({ modes: [{ id: 'play', on: ['win:store'] }], 'data/schedule.json': { night: false, morning: true, sleep: '02:00', wake: '18:00', start: 'play', lang: 'en' } }), async (w) => { await w.until(() => w.count('open')); await sleep(2000); assert.deepEqual(w.cmds().filter((c) => c.cmd === 'open').map((c) => c.procs[0]), ['chat']); }),
    it('plans: checked, changed from any device, gone with their mode', { config: { apps: APPS, modes: [{ id: 'day', name: 'Day', on: ['win:chat'] }, { id: 'play' }] } }, async (w) => {
      const far = viaTailscale(), save = (entry) => w.post({ id: 'plans', action: 'save', entry, lang: 'en' }, far), ok = { mode: 'day', time: '09:30', days: [5, 1] }, list = async () => (await w.pc()).plans; assert.deepEqual(await list(), []);
      for (const bad of [null, 'x', [], {}, { mode: 'nope' }, { mode: '__proto__' }, { time: '24:00' }, { time: '9:30' }, { time: ['09:30'] }, { time: '09:30\n' }, { days: [] }, { days: [7] }, { days: [-1] }, { days: ['1'] }, { days: [1, 1] }, { days: [1.5] }, { days: '1' }]) assert.equal((await save(bad && Object.keys(bad).length === 1 && bad !== 'x' ? { ...ok, ...bad } : bad))[0], 400, JSON.stringify(bad));
      assert.equal((await save({ ...ok, evil: '<b>', done: 'x' }))[0], 200); const [a] = await list(); assert.deepEqual(a, { id: a.id, ...ok, done: '' }); assert.deepEqual(kept(w), [a]); assert.equal((await save({ ...ok, mode: 'play', days: [1] }))[0], 400, 'two modes at once'); assert.equal((await save({ ...ok, id: a.id, time: '08:00' }))[0], 200); assert.deepEqual((await list()).map((p) => [p.id, p.time]), [[a.id, '08:00']]);
      for (let i = 0; i < 7; i++) assert.equal((await save({ ...ok, mode: 'play', time: `1${i}:00` }))[0], 200); assert.equal((await save({ ...ok, time: '23:00' }))[0], 400, 'eight at most'); assert.equal((await save({ ...ok, id: a.id, time: '23:00' }))[0], 200); assert.equal((await list()).at(-1).id, a.id);
      assert.equal((await w.post({ id: 'plans', action: 'remove', entry: { id: 'nope' } }))[0], 400); assert.equal((await w.post({ id: 'plans', action: 'save', entry: ok }, viaTailscale('stranger@example.com')))[0], 403);
      await w.post({ id: 'setup', action: 'mode-remove', app: 'play' }, far); assert.deepEqual((await list()).map((p) => p.id), [a.id]); assert.equal((await w.post({ id: 'plans', action: 'remove', entry: { id: a.id } }, far))[0], 200); assert.deepEqual(kept(w), []);
    }),
    it('plans: a file changed by hand', { config: { modes: [{ id: 'day', name: 'Day' }] }, data: { 'data/plans.json': { lang: 'xx', list: [null, DAY, { ...DAY, time: '19:00' }, { ...DAY, id: 'b' }, { ...DAY, id: 'c', mode: 'gone' }, { ...DAY, id: '<b>', time: '20:00' }] } } }, async (w) => { assert.deepEqual((await w.pc()).plans.map((p) => p.id), ['plan-1']); }),
    ...['{ broken', 'null', '{}'].map((x) => it('plans: a broken file, ' + x, { data: { 'data/plans.json': x } }, async (w) => { assert.deepEqual((await w.pc()).plans, []); assert.match(w.log(), /plans\.json/); })),
    it('night: a quiet PC sleeps', { data: night }, async (w) => { await w.until(async () => (await w.pc()).plan?.auto); assert.equal((await w.pc()).plan.stage, 'wait'); await w.until(() => w.count('sleep')); }),
    it('night: never while somebody is there', { data: night, state: { idle: 0 } }, async (w) => { await sleep(5000); assert.equal(w.count('sleep'), 0); assert.deepEqual((await w.pc()).plan.why, ['someone is at the PC']); }),
    it('night: music, full screen, graphics card, game', { data: night, state: { playing: true, full: true, gpu: 80, game: 7 } }, async (w) => { await sleep(5000); assert.equal(w.count('sleep'), 0); assert.equal((await w.pc()).plan.why.length, 4); }),
    it('night: touched during the countdown', { data: night }, async (w) => { await w.until(async () => (await w.pc()).plan?.stage === 'count'); w.set({ idle: 0 }); await sleep(2500); assert.equal(w.count('sleep'), 0); assert.equal((await w.pc()).plan.stage, 'wait'); }),
    it('night: cancel holds for this night', { data: night }, async (w) => { await w.until(async () => (await w.pc()).plan?.auto); await w.post({ id: 'pc', action: 'cancel' }); await sleep(4500); assert.equal(w.count('sleep'), 0); assert.equal((await w.pc()).plan, null); }),
    it('night: a refusal is shown once, no endless tries', { data: night, state: { refuse: true } }, async (w) => { await sleep(8000); assert.equal(w.count('sleep'), 1); assert.match((await w.pc()).error, /did not go to sleep/); assert.equal((await w.pc()).plan, null); }),
    it('off by hand: no wake in the morning', { data: { 'data/schedule.json': { night: false, morning: true, sleep: hm(-300), wake: hm(300), lang: 'en' } } }, async (w) => { await w.post({ id: 'pc', action: 'off' }); await w.until(() => w.cmds().some((c) => c.shutdown)); const c = w.cmds(), i = c.findIndex((x) => x.cmd === 'waketask' && !x.on); assert.ok(i >= 0 && c.findIndex((x) => x.shutdown) > i); }),
    it('text and links from the phone', {}, async (w) => {
      const text = 'Привет\n"мир" $x `y` ‘z’'; assert.equal((await w.post({ id: 'clip', text }))[0], 200); assert.equal(w.cmds().at(-1).text, text); assert.equal((await w.post({ id: 'clip', text: 'я'.repeat(50_000) }))[0], 200); assert.equal((await w.post({ id: 'clip', text: 'я'.repeat(50_001) }))[0], 400); assert.equal((await w.post({ id: 'clip', text: '' }))[0], 400);
      for (const url of ['file:///C:/Windows/System32/calc.exe', 'C:\\Windows\\System32\\calc.exe', 'ms-settings:', 'steam://run/1', 'javascript:1', '']) assert.equal((await w.post({ id: 'link', url }))[0], 400, url); assert.equal(w.count('open'), 0); assert.equal((await w.post({ id: 'link', url: 'https://example.com/a b' }))[0], 200); assert.equal(w.cmds().at(-1).url, 'https://example.com/a%20b');
    }),
    it('the file for HTTP Shortcuts', { config: { wake: { mac: '00-11-22-33-44-55', broadcast: '192.168.1.255' } } }, async (w) => {
      const U = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/; assert.deepEqual((await w.pc()).phone, { wake: true, send: true });
      for (const l of ['ru', 'uk', 'en']) { const f = JSON.parse((await w.get('/wake.json?lang=' + l, viaTailscale())).text), [wol, text, file] = f.categories[0].shortcuts, v = f.variables[0]; assert.equal(wol.wolMacAddress, '00:11:22:33:44:55'); assert.equal(file.url, `https://${HOST}/api/file?lang=${l}`); assert.deepEqual(file.headers.map((h) => h.value), ['1', `https://${HOST}`]); assert.ok([wol, text, file, v].every((x) => U.test(x.id))); assert.ok(text.url.endsWith(`/?text={{${v.id}}}`)); if (l === 'en') assert.doesNotMatch(JSON.stringify(f), /[а-я]/i); }
    }),
    it('files: saved, never replaced, cut off', { data: { ...night, 'files/flick-0123456789ab.part': 'x', 'files/a.jpg': 'old' } }, async (w) => {
      const B = '----53014704754052338', dl = path.join(w.dir, 'files'), body = (n, x) => Buffer.concat([Buffer.from(`\r\n\r\n--${B}\r\nContent-Disposition: form-data; name="file[]"; filename="${n}"\r\nContent-Type: image/jpeg\r\n\r\n`), x, Buffer.from(`\r\n--${B}--\r\n`)]);
      const up = async (b, h = {}, url = '/api/file') => { const r = await w.ask('POST', url, { headers: { ...viaTailscale(), 'x-control': '1', 'content-type': 'multipart/form-data; boundary=' + B, ...h }, body: b }); return [r.code, r.text]; }; // what HTTP Shortcuts sends
      const X = Buffer.alloc(30e6, 7); assert.deepEqual(fs.readdirSync(dl), ['a.jpg'], 'leftovers are gone'); assert.deepEqual(await up(body('a.jpg', X)), [200, 'Saved on the PC: a (2).jpg']); assert.equal(fs.readFileSync(path.join(dl, 'a.jpg'), 'utf8'), 'old'); assert.ok(fs.readFileSync(path.join(dl, 'a (2).jpg')).equals(X));
      assert.equal((await up(body('../../b.jpg', Buffer.from('1')), {}, '/api/file?lang=en'))[0], 200); assert.equal((await up(Buffer.from('zz'), { 'content-type': 'text/plain' }))[0], 500);
      let req; const cut = w.ask('POST', '/api/file', { headers: { origin: `http://localhost:${w.port}`, 'x-control': '1', 'content-type': 'multipart/form-data; boundary=' + B, 'content-length': 99e6 }, send: (r) => { req = r; r.write(body('big.mp4', X).subarray(0, 20e6)); } }).catch(() => 'cut');
      await w.until(async () => (await w.pc()).plan?.why.includes('a file from the phone')); await sleep(2500); assert.equal(w.count('sleep'), 0); req.destroy(); assert.equal(await cut, 'cut'); await w.until(() => fs.readdirSync(dl).sort().join() === 'a (2).jpg,a.jpg,b.jpg');
    }),
    it('the look: one for all devices, only the changed parts are sent', {}, async (w) => {
      const far = viaTailscale(), save = async (look, h) => { const [code, text] = await w.post({ id: 'look', look }, h); return code === 200 ? JSON.parse(text) : code; }, seen = async (h) => JSON.parse((await w.get('/api/pc', h)).text).look; assert.equal(await seen(), null);
      const cols = { 2: [['modes', 'power'], ['apps']], 3: [['modes'], ['power'], ['apps']], 4: [['modes'], ['power'], ['apps'], []] }, a = await save({ theme: 'light', cols, dull: ['C'], colors: { '': 25, 'mode-1': 'white' } }); assert.ok(a.rev > 0); assert.deepEqual(await seen(far), a);
      const b = await save({ colors: { play: 95 } }, far); assert.ok(b.rev > a.rev); assert.deepEqual(b.look, { theme: 'light', cols, dull: ['C'], colors: { play: 95 } }); assert.deepEqual(await seen(), b);
      const deep = (n) => (n ? [deep(n - 1)] : 'x'); assert.equal((await save({ a: deep(4) })).look.a.length, 1); const good = await seen();
      for (const l of [undefined, null, 'x', 5, [], ['x'], { theme: 'blue' }, { theme: null }, { a: null }, { a: '<b>' }, { a: 'x\n' }, { a: 'x'.repeat(41) }, { 'a b': 1 }, { constructor: 1 }, { a: { prototype: 1 } }, JSON.parse('{"__proto__":{"a":1}}'), { a: deep(5) }, { a: Array(900).fill('modes-1') }]) assert.equal(await save(l), 400, JSON.stringify(l));
      const raw = await w.ask('POST', '/api/action', { headers: { origin: `http://localhost:${w.port}`, 'x-control': '1', 'content-type': 'application/json' }, body: '{"id":"look","look":{"a":1e999}}' }); assert.equal(raw.code, 400);
      const half = { b: Array(400).fill('modes-1') }; const big = await save(half); assert.equal(await save({ c: half.b, d: half.b }), 400, 'too much together'); assert.ok(big.rev > good.rev); assert.deepEqual(await seen(), big);
      assert.equal(await save({ theme: 'dark' }, viaTailscale('stranger@example.com')), 403); assert.equal(await save({ theme: 'dark' }, { origin: 'https://evil.example' }), 403); assert.deepEqual(await seen(), big); assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dir, 'data/look.json'), 'utf8')), big);
    }),
    it('extras: switched one by one, kept after a start', { data: { 'data/extras.json': { history: false, plan: 'x', other: true } } }, async (w) => {
      assert.deepEqual((await w.pc()).extras, { plan: true, history: false, space: true, timer: true });
      assert.equal((await w.post({ id: 'extras', action: 'space', value: false }, viaTailscale()))[0], 200); assert.deepEqual((await w.pc()).extras, { plan: true, history: false, space: false, timer: true });
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(w.dir, 'data/extras.json'), 'utf8')), { plan: true, history: false, space: false, timer: true });
      for (const b of [{ action: 'toString', value: true }, { action: 'plan', value: 1 }, { action: ['plan'], value: true }, {}]) assert.equal((await w.post({ id: 'extras', ...b }))[0], 400);
    }),
    it('the look: read after a start, the number only grows', { data: { 'data/look.json': { rev: 9e15, look: { theme: 'light' } } } }, async (w) => { assert.deepEqual((await w.pc()).look, { rev: 9e15, look: { theme: 'light' } }); await w.post({ id: 'look', look: { hide: ['apps'] } }); assert.deepEqual((await w.pc()).look, { rev: 9e15 + 1, look: { theme: 'light', hide: ['apps'] } }); }),
    ...['{ broken', 'null', '{"rev":"1","look":{}}', '{"rev":1,"look":{"a":"<img>"}}'].map((x) => it('the look: a broken file, ' + x, { data: { 'data/look.json': x } }, async (w) => { assert.equal((await w.pc()).look, null); assert.match(w.log(), /look\.json/); assert.equal((await w.post({ id: 'look', look: { theme: 'light' } }))[0], 200); assert.equal((await w.pc()).look.look.theme, 'light'); })),
    it('without the files folder', { config: { filesDir: process.platform === 'win32' ? 'C:\\no such folder' : '/no such folder' } }, async (w) => { const r = await w.ask('POST', '/api/file?lang=en', { headers: { origin: `http://localhost:${w.port}`, 'x-control': '1', 'content-type': 'multipart/form-data; boundary=x' }, body: 'x' }); assert.equal(r.code, 500); assert.match(r.text, /folder/); }),
  ]);
});
