// "services" in config.json: Docker Compose projects and systemd user units in a pretend Linux.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { check } from '../app/config.mjs';
import { answers, batch, createWatch, groupState, home, looping, toBytes } from '../app/services.mjs';
import { sleep, viaTailscale, world } from './world.mjs';

const media = { id: 'media', name: 'Media', icon: 'film', what: 'Films', whenOff: 'No films.', compose: { dir: '~/me dia', last: 'db' }, labels: { 'media-web-1': 'Player' }, active: { command: 'who-watches', name: 'a film on the TV' }, logins: [{ id: 'player', name: 'Player', url: 'https://my-pc.example.ts.net:8443', fields: [{ name: 'Password', command: 'cat ~/secret' }] }] };
const jobs = { id: 'jobs', name: 'Jobs', units: [{ unit: 'mirror.service', name: 'Mirror' }], timers: [{ unit: 'fetch.timer', name: 'Fetch' }], backup: { files: '~/backups/*.dump', unit: 'dump.service', staleHours: 24 } };
const up = { linux: true, distros: ['Ubuntu'], containers: { 'media-web-1': { project: 'media', mem: 200 }, 'media-db-1': { project: 'media' }, lonely: {} }, units: { 'mirror.service': { mem: 5e7 }, 'fetch.timer': { next: Date.now() + 36e5 }, 'fetch.service': { active: 'inactive' }, 'chat.service': { other: 'Chat bot' } }, backups: [[Date.now() / 1000 - 3600, 5000], [Date.now() / 1000 - 90000, 4000]], answers: { 'who-watches': '', 'cat ~/secret': 'hunter2\n' } };
const config = { services: [{ ...media, compose: { ...media.compose, project: 'media' } }, jobs] };
const view = async (w, headers) => JSON.parse((await w.get('/api/services', headers)).text), found = (w) => w.until(async () => (await view(w))?.live);
const started = (w) => w.cmds().some((c) => c.started);

test('services', { concurrency: 12 }, async (t) => {
  const it = (name, options, fn) => t.test(name, async (t) => fn(await world(t, options)));
  await Promise.all([
    it('no list, no trace', { state: up }, async (w) => {
      await w.until(async () => (await w.pc()).linux); assert.equal((await w.pc()).services, false); assert.equal(await view(w), null); assert.equal((await w.get('/api/log?kind=container&name=lonely')).code, 404);
      assert.equal((await w.post({ id: 'svc:media', action: 'off' }))[0], 400); assert.equal((await w.post({ id: 'login', action: 'player' }, viaTailscale()))[0], 404); assert.deepEqual(w.cmds(), []);
    }),
    it('what the page gets', { config, state: up }, async (w) => {
      await found(w); const v = await view(w), [m, j] = v.groups; assert.equal((await w.pc()).services, true);
      assert.deepEqual([m.state, m.mem, m.parts.map((p) => p.label)], ['on', 300 * 1024 ** 2, ['media-db-1', 'Player']]); assert.deepEqual(m.logins, [{ id: 'player', name: 'Player', url: 'https://my-pc.example.ts.net:8443', token: false, secret: true }]);
      assert.deepEqual([j.state, j.parts.length, j.backup.count, j.backup.bytes, j.canRestart], ['on', 2, 2, 5000, true]); assert.deepEqual(v.other.map((x) => x.label).sort(), ['Chat bot', 'lonely']); assert.doesNotMatch(JSON.stringify(v), /hunter2|secret'|cat ~/, 'no commands and no passwords in the view');
      w.set({ containers: { ...up.containers, 'media-web-1': { project: 'media', off: true } }, units: { ...up.units, 'mirror.service': { restarts: 5 } } }); await w.until(async () => (await view(w)).groups[0].state === 'partial'); const b = (await view(w)).groups[1]; assert.equal(b.state, 'bad'); assert.match(b.parts.find((p) => p.label === 'Mirror').why, /^Crashes and starts again\. Error: no disk$/);
      w.set({ docker: false }); await w.until(async () => (await view(w)).groups[0].error); assert.match((await view(w)).groups[0].error, /^Docker is not answering: Cannot connect/);
    }),
    it('looking never starts Linux', { config, state: up }, async (w) => {
      await found(w); w.set({ linux: false }); await w.until(async () => !(await view(w)).live); const v = await view(w); assert.deepEqual(v.groups.map((g) => [g.state, g.parts.length]), [['off', 2], ['off', 2]], 'they stay on the page, off');
      for (let i = 0; i < 5; i++) { await view(w); await sleep(100); } assert.equal((await w.get('/api/log?kind=container&name=lonely')).code, 409); assert.equal((await w.post({ id: 'login', action: 'player' }, viaTailscale()))[0], 500); assert.deepEqual(await w.post({ id: 'svc:media', action: 'on' }), [409, 'Linux is off']); await sleep(300); assert.equal((await view(w)).groups[0].error, null); assert.ok(!started(w)); assert.deepEqual(w.cmds(), []);
    }),
    it('off, on, restart, backup', { config, state: up }, async (w) => {
      await found(w); const g = async (i) => (await view(w)).groups[i], idle = (i) => w.until(async () => !(await g(i)).busy), did = () => w.cmds().map((c) => c.linux);
      assert.deepEqual(await w.post({ id: 'svc:media', action: 'off' }), [202, 'ok']); assert.equal((await w.post({ id: 'svc:media', action: 'on' }))[0], 409); await idle(0); assert.equal((await g(0)).state, 'off'); assert.match(did()[0], /cd "\$HOME"\/'me dia'; .*stop -t 10 \$n; docker compose stop -t 90 'db'$/); assert.doesNotMatch(did().join(), /compose (down|up)/);
      await w.post({ id: 'svc:media', action: 'on' }); await idle(0); assert.equal((await g(0)).state, 'on');
      await w.post({ id: 'svc:jobs', action: 'off' }); await idle(1); assert.equal(did().at(-1), "systemctl --user disable --now -- 'mirror.service' 'fetch.timer'"); assert.equal((await g(1)).state, 'off');
      await w.post({ id: 'svc:jobs', action: 'backup' }); await w.until(() => did().at(-1) === "systemctl --user start 'dump.service'"); await w.until(async () => !(await g(1)).backup.busy);
      w.set({ stuckLinux: true }); await w.post({ id: 'svc:media', action: 'restart' }); await w.until(async () => (await g(0)).error); assert.equal((await g(0)).error, 'it said no');
      for (const [id, action] of [['svc:media', 'backup'], ['svc:nope', 'on'], ['svc:media', 'rm'], ['svc:__proto__', 'on']]) assert.equal((await w.post({ id, action }))[0], 400);
    }),
    it('Linux with something running in it', { config: { ...config, modes: [{ id: 'play', off: ['linux'] }, { id: 'calm', name: 'Calm', off: ['svc:media'] }, { id: 'show', name: 'Show', on: ['svc:media'] }] }, state: { ...up, answers: { ...up.answers, 'who-watches': 'x' } } }, async (w) => {
      await found(w); assert.deepEqual((await view(w)).active, ['a film on the TV']); const off = (b) => w.post({ id: 'linux', action: 'off', ...b }), film = [409, 'Running now: a film on the TV. Tap again to continue anyway.'];
      assert.deepEqual(await off(), film); for (const action of ['play', 'calm']) assert.deepEqual(await w.post({ id: 'mode', action }), film); assert.equal((await w.pc()).mode, null, 'refused, so nothing is chosen'); assert.deepEqual(await w.post({ id: 'pc', action: 'sleep', when: 'now' }), film, 'sleep would cut it off too'); await w.post({ id: 'pc', action: 'sleep', when: 'idle' }); await w.until(async () => (await w.pc()).plan?.why.includes('a film on the TV')); await w.post({ id: 'pc', action: 'cancel' }); assert.equal(w.count('sleep'), 0);
      w.set({ answers: { ...up.answers, 'who-watches': null } }); await sleep(100); assert.match((await off())[1], /maybe a film on the TV \(could not check\)/);
      assert.equal((await off({ force: true }))[0], 202); await w.until(async () => !(await w.pc()).linux.on); assert.ok(fs.existsSync(path.join(w.dir, 'data/services.json'))); assert.ok(!started(w));
      await w.until(async () => !(await w.pc()).linux.busy); assert.equal((await w.post({ id: 'mode', action: 'show' }))[0], 202); await w.until(() => /action svc|service media on/.test(w.log())); assert.equal((await w.pc()).linux.on, true, 'a service brings Linux with it'); await w.until(async () => !(await w.pc()).mode.busy); assert.deepEqual((await w.pc()).mode, { id: 'show', busy: false, error: null });
    }),
    it('logins: only through Tailscale, never in the log', { config, state: up }, async (w) => {
      await found(w); assert.equal((await w.post({ id: 'login', action: 'player' }))[0], 403); assert.deepEqual(await w.post({ id: 'login', action: 'player' }, viaTailscale()), [200, '[["Password","hunter2"]]']); assert.equal((await w.post({ id: 'login', action: 'nope' }, viaTailscale()))[0], 404); assert.ok((await w.post({ id: 'login', action: 'player' }, viaTailscale('other@example.com')))[0] >= 400);
      w.set({ answers: { ...up.answers, 'cat ~/secret': null } }); assert.deepEqual(await w.post({ id: 'login', action: 'player' }, viaTailscale()), [500, 'Could not read the login']); assert.doesNotMatch(w.log() + w.output() + fs.readFileSync(path.join(w.dir, 'data/services.json'), 'utf8'), /hunter2|broken/);
    }),
    it('logs: only of what is shown', { config, state: up }, async (w) => {
      await found(w); const log = (kind, name) => w.get(`/api/log?kind=${kind}&name=${encodeURIComponent(name)}`); assert.equal((await log('container', 'media-web-1')).code, 200); assert.match((await log('unit', 'chat.service')).text, /no disk/); for (const [k, n] of [['unit', 'ssh.service'], ['container', 'chat.service'], ['container', '$(reboot)'], ['unit', '']]) assert.equal((await log(k, n)).code, 404);
    }),
    it('dry run changes nothing', { dry: true, config, state: up }, async (w) => { await found(w); await w.post({ id: 'svc:media', action: 'off' }); await w.until(() => /done service media off/.test(w.log())); assert.deepEqual(w.cmds(), []); }),
  ]);
});

test('the script in a real shell', { skip: process.platform === 'win32' }, () => {
  const cmds = [["printf 'a\\nb'"], ["echo it\\'s; echo bad >&2; exit 3"], ['cat'], ['sleep 5', 1], [`printf %s ${home("~/it's")}`]], r = spawnSync('/bin/sh', ['-c', 'command -v timeout >/dev/null || timeout() { shift; "$@" & p=$!; (sleep 1; kill $p) 2>/dev/null & wait $p || return 124; }\n' + batch(cmds)], { encoding: 'utf8' });
  if (r.stderr && !r.stdout) throw new Error(r.stderr); const a = answers(r.stdout, cmds.length);
  assert.deepEqual([a[0].out, a[1].ok, a[1].out, a[1].err, a[2].out, a[4].out], ['a\nb', false, "it's\n", 'bad', '', `${process.env.HOME}/it's`]); assert.equal(a[3].ok, false);
  assert.throws(() => answers('hello\n', 1), /did not answer/);
});

test('small parts', () => {
  assert.deepEqual([toBytes('1.5GiB'), toBytes('200kB'), toBytes('0B'), toBytes('--')], [1610612736, 200000, 0, null]);
  assert.equal(looping({ NRestarts: '4', SubState: 'running', ExecMainStartTimestamp: '@100' }, 200_000), true); assert.equal(looping({ NRestarts: '4', SubState: 'running', ExecMainStartTimestamp: '@100' }, 900_000), false);
  const s = (...x) => groupState(x.map((state) => ({ state }))); assert.deepEqual([s(), s('on', 'off'), s('on', 'bad'), s('on', 'wait'), s('on')], ['off', 'partial', 'bad', 'wait', 'on']);
  // messages: broken twice in a row, once; work that ran for 2 minutes and then went quiet twice; a new question
  const told = new Set(), w = createWatch([{ id: 'a', name: 'A', active: { notify: true } }], told), g = (o) => ({ groups: [{ id: 'a', parts: [], active: [], waiting: [], ...o }] }), bad = g({ parts: [{ state: 'bad', label: 'Web', why: 'x' }] });
  assert.deepEqual([w.step(bad), w.step(bad), w.step(bad)], [[], [['Stopped working: A', 'Web. x']], []]); w.step(g({})); assert.equal(told.size, 0);
  const M = 60_000; assert.deepEqual([0, 1, 2, 3].flatMap((i) => w.step(g({ active: ['Report'] }), i * M)), []); assert.deepEqual([w.step(g({}), 4 * M), w.step(g({}), 5 * M)], [[], [['Finished: A', 'Report']]]);
  assert.deepEqual(w.step(g({ waiting: ['Which one?'] })), [['Waiting for you: A', 'Which one?']]); assert.deepEqual(w.step(g({ waiting: ['Which one?'] })), []);
});

test('config.json: services', () => {
  const ok = { id: 'a', name: 'A', compose: { dir: '~/media' } }, c = (s) => check({ services: [s] }); assert.deepEqual(c(ok).errors, []); assert.equal(c(ok).config.services[0].compose.project, 'media');
  for (const [s, at] of [[{ ...ok, id: 'A b' }, 'id'], [{ ...ok, name: '' }, 'name'], [{ ...ok, icon: 'x' }, 'icon'], [{ ...ok, nope: 1 }, 'nope'], [{ id: 'a', name: 'A' }, 'services[0]'], [{ ...ok, compose: { dir: 'media' } }, 'dir'], [{ ...ok, compose: { dir: '~/m', project: '$(x)' } }, 'project'], [{ ...ok, units: [{ unit: "a';x.service" }] }, 'unit'], [{ ...ok, units: [{ unit: '--now.service' }] }, 'unit'], [{ ...ok, timers: [{ unit: 'a.service' }] }, 'timers'], [{ ...ok, links: [{ name: 'x', url: 'javascript:alert(1)' }] }, 'url'], [{ ...ok, backup: { files: '~/*/x' } }, 'files'], [{ ...ok, active: { command: '' } }, 'command']]) assert.ok(c(s).errors.some((e) => e.includes(at)), `${at}: ${c(s).errors}`);
  assert.ok(check({ services: [ok, ok] }).errors.some((e) => /twice/.test(e))); assert.ok(check({ services: [ok], linux: { enabled: false } }).warnings.some((x) => /not shown/.test(x)));
});
