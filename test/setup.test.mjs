// setup.mjs from the first question to uninstall, against the pretend Windows.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { FAKE, freePort, ROOT, tempDir } from './world.mjs';

async function pc(t, state = {}) {
  const dir = tempDir(), at = (f) => path.join(dir, f), read = (f) => JSON.parse(fs.readFileSync(at(f), 'utf8'));
  fs.writeFileSync(at('state.json'), JSON.stringify(state)); fs.writeFileSync(at('cmds.log'), ''); t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  const w = {
    at, read, has: (f) => fs.existsSync(at(f)), state: () => read('state.json'), cmds: () => fs.readFileSync(at('cmds.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)),
    run: (cmd, answers = []) => new Promise((ok) => {
      const p = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'setup.mjs'), ...(cmd ? [cmd] : [])], { env: { ...process.env, ...Object.fromEntries(['LOCALAPPDATA', 'APPDATA', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'PROGRAMW6432'].map((k) => [k, at('none')])), FLICK_HOME: dir, FLICK_FAKE: FAKE, FAKE_DIR: dir } });
      let out = ''; p.stdout.on('data', (c) => (out += c)); p.stderr.on('data', (c) => (out += c)); p.on('close', (code) => ok({ code, out })); p.stdin.end(answers.join('\n') + (answers.length ? '\n' : ''));
    }),
  };
  return w;
}
const net = { mac: '00-11-22-33-44-55', broadcast: '192.168.1.255', wifi: false };

test('setup', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('a bare PC: no Tailscale, Steam, WSL or network card', async (t) => {
      const w = await pc(t), r = await w.run('', ['n']); assert.equal(r.code, 0, r.out); assert.match(r.out, /Tailscale: not found/); assert.match(r.out, /Steam: +not found/); assert.match(r.out, /Graphics: +no readings/); assert.match(r.out, /Linux: +not found/);
      const c = w.read('config.json'); assert.deepEqual([c.address, c.steam, c.allowedLogins, c.apps, c.linux.enabled, c.wake.mac], ['', '', [], [], 'auto', '']); assert.deepEqual(w.cmds(), []);
    }),
    t.test('no answers: nothing is changed', async (t) => { const w = await pc(t, { tailscale: true, facts: { net } }), r = await w.run(); assert.equal(r.code, 1); assert.match(r.out, /nothing more was changed/); assert.ok(!w.has('config.json')); assert.deepEqual(w.cmds(), []); }),
    t.test('everything by default: the sleep setting stays as it is', async (t) => {
      const w = await pc(t, { tailscale: true, facts: { net }, distros: ['Ubuntu'], gpu: { from: 'windows', temp: null, load: 7, watts: null } }), r = await w.run('', ['', 'n', '', '']); assert.equal(r.code, 0, r.out);
      const c = w.read('config.json'); assert.deepEqual(c.allowedLogins, ['you@example.com']); assert.equal(c.address, 'my-pc.example.ts.net'); assert.match(r.out, /Graphics: +7% load \(from Windows/); assert.match(r.out, /Linux: +Ubuntu/); assert.deepEqual([c.linux.enabled, c.modes.map((m) => m.id), c.modes.some((m) => [...m.on, ...m.off].includes('linux'))], ['auto', ['play', 'work'], false]); assert.equal(c.wake.mac, '00:11:22:33:44:55'); assert.ok(!w.cmds().some((x) => x.powercfg)); assert.ok(!w.cmds().some((x) => x.wsl)); assert.deepEqual(w.cmds().filter((x) => x.tailscale).map((x) => x.tailscale), [['serve', '--bg', '--https=443', `http://127.0.0.1:${c.port}`]]);
    }),
    t.test('yes to all, a taken port 443, then uninstall puts everything back', async (t) => {
      const w = await pc(t, { tailscale: true, facts: { net }, distros: ['Ubuntu'], sleepAc: 300, serve: { 443: 'http://127.0.0.1:3000' } }), r = await w.run('', ['y', 'n', 'y', 'y']); assert.equal(r.code, 0, r.out);
      const c = w.read('config.json'); assert.equal(c.address, 'my-pc.example.ts.net:8443'); assert.equal(w.state().sleepAc, 0); assert.equal(w.read('data/restore.json').sleep.ac, 300); assert.equal(Object.keys(w.state().serve).length, 2);
      const again = await w.run('', ['n']); assert.equal(again.code, 0, again.out); assert.match(again.out, /used as it is/); assert.equal(w.read('data/restore.json').sleep.ac, 300, 'the first value stays'); assert.deepEqual(w.read('config.json'), c);
      const old = w.read('data/restore.json'); fs.writeFileSync(w.at('data/restore.json'), JSON.stringify({ ...old, autostart: { chat: { name: 'Chat', run: 'Chat', value: true } } }));
      const bye = await w.run('uninstall', ['y', 'y', 'y']); assert.equal(bye.code, 0, bye.out); assert.equal(w.state().sleepAc, 300); assert.deepEqual(w.state().serve, { 443: 'http://127.0.0.1:3000' }, 'only its own address'); assert.ok(w.cmds().some((x) => x.cmd === 'setautostart' && x.run === 'Chat' && x.value === true)); assert.ok(!w.has('config.json') && !w.has('data'));
    }),
    t.test('uninstall leaves what others changed since', async (t) => {
      const w = await pc(t, { tailscale: true, task: 'theirs', sleepAc: 60, serve: { 443: 'http://127.0.0.1:3000' } }); fs.mkdirSync(w.at('data')); fs.writeFileSync(w.at('data/restore.json'), JSON.stringify({ sleep: { scheme: '381b4222-f694-41f0-9685-ff5bb260df2e', ac: 120 }, serve: { https: 443, target: 'http://127.0.0.1:8450' } }));
      const r = await w.run('uninstall', ['y', 'n']); assert.equal(r.code, 0, r.out); assert.deepEqual(w.cmds(), []); assert.match(r.out, /another copy/);
    }),
    t.test('uninstall sees a Flick that was started by hand', async (t) => {
      const w = await pc(t), port = await freePort(), server = createServer((q, r) => r.end('flick')).listen(port, '127.0.0.1'); t.after(() => server.close()); fs.writeFileSync(w.at('config.json'), JSON.stringify({ port }));
      const r = await w.run('uninstall', ['y', 'y']); assert.equal(r.code, 1); assert.match(r.out, /still answers/); assert.ok(w.has('config.json'));
    }),
    t.test('run again: restarted, then opened here', async (t) => {
      const w = await pc(t, { task: 'mine' }), port = await freePort(), server = createServer((q, r) => r.end('flick')).listen(port, '127.0.0.1'); t.after(() => server.close()); fs.writeFileSync(w.at('config.json'), JSON.stringify({ port }));
      const r = await w.run('', ['']); assert.equal(r.code, 0, r.out); assert.deepEqual(w.cmds().map(({ cmd, url }) => [cmd, url]), [['restart', undefined], ['open', `http://localhost:${port}`]]);
    }),
    t.test('a broken config is explained and not overwritten', async (t) => {
      const w = await pc(t); fs.writeFileSync(w.at('config.json'), '{"port": "x"}'); const r = await w.run('', ['n']); assert.equal(r.code, 1); assert.match(r.out, /port: must be/); assert.equal(fs.readFileSync(w.at('config.json'), 'utf8'), '{"port": "x"}'); const c = await w.run('check'); assert.equal(c.code, 1); assert.match(c.out, /FIX +port/);
    }),
    t.test('check names what is wrong', async (t) => {
      const w = await pc(t, { tailscale: true, gpu: { from: 'nvidia', temp: 61, load: 30, watts: 120 }, distros: ['Ubuntu'], funnel: 443, serve: { 443: 'http://127.0.0.1:PORT' } }), port = await freePort(); fs.writeFileSync(w.at('state.json'), JSON.stringify(w.state()).replace('PORT', port)); fs.writeFileSync(w.at('config.json'), JSON.stringify({ port, address: 'other.example.ts.net', allowedLogins: ['you@example.com'], filesDir: w.at('files'), linux: { enabled: true, distro: 'Nix' } }));
      const r = await w.run('check'); assert.match(r.out, /ok +Graphics: 61 °C, 30% load, 120 W \(from the NVIDIA/); assert.match(r.out, /FIX +Linux "Nix"/); assert.equal(r.code, 1); assert.match(r.out, /FIX +address is other/); assert.match(r.out, /FIX +Funnel is on/); assert.match(r.out, /not running/); assert.deepEqual(w.cmds(), []);
    }),
  ]);
});
