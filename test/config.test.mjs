import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { check, load } from '../app/config.mjs';
import { commandLine, splitLine } from '../app/win.mjs';

const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', 'ProgramFiles(x86)': 'C:\\Program Files (x86)' };
const app = (more) => ({ apps: [{ id: 'a', name: 'A', processes: ['a'], exe: 'C:\\A\\a.exe', ...more }] });
const good = (raw) => { const r = check(raw, env, true); assert.deepEqual(r.errors, []); return r.config; };
const bad = (raw, re) => { const r = check(raw, env, true); assert.equal(r.config, null, 'must be refused: ' + JSON.stringify(raw)); assert.match(r.errors.join('\n'), re); };

test('an empty config is fine and closed to other devices', () => { const c = good({}); assert.equal(c.port, 8450); assert.deepEqual(c.allowedLogins, []); assert.equal(c.linux.enabled, 'auto'); assert.deepEqual(c.apps, []); });
test('the example in the repository is valid', () => { const c = good(JSON.parse(fs.readFileSync(new URL('../config.example.json', import.meta.url), 'utf8'))); assert.ok(c.apps.length >= 2); });
test('known folders are filled in', () => { assert.equal(good(app({ exe: '%localappdata%\\A\\a.exe' })).apps[0].exe, 'C:\\Users\\me\\AppData\\Local\\A\\a.exe'); assert.equal(good({ steam: '%ProgramFiles(x86)%/Steam' }).steam, 'C:\\Program Files (x86)\\Steam'); });
test('mistakes are named', () => {
  bad([], /one group/); bad({ prot: 1 }, /prot: unknown setting/); bad({ port: 80 }, /port: must be a whole number/); bad({ port: '8450' }, /port/); bad({ language: 'de' }, /language/); bad({ disks: 'C' }, /disks: must be a list/); bad({ disks: ['C:\\'] }, /drive letter/);
  bad({ steam: 'Steam' }, /full path/); bad({ filesDir: '%TEMP%\\x' }, /does not know %TEMP%/); bad({ filesDir: 'C:\\a\\..\\b*' }, /filesDir/); bad({ steam: 'C:\\Games\new' }, /written twice/);
  bad({ wake: { mac: '00-11-22-33-44-55' } }, /needs both/); bad({ wake: { mac: 'zz', broadcast: '1.2.3.4' } }, /wake.mac/); bad({ wake: { mac: '', broadcast: '300.1.1.1' } }, /broadcast/);
  bad({ address: 'https://my-pc.example.ts.net' }, /without https/); bad({ address: 'example.com' }, /Tailscale name/); bad({ linux: { enabled: 'yes' } }, /linux.enabled/); bad({ linux: { distro: '--shutdown' } }, /linux.distro/); bad({ dryRun: 1 }, /dryRun/);
});
test('modes', () => {
  const services = [{ id: 'films', name: 'Films', units: [{ unit: 'films.service' }] }, { id: 'link', name: 'Link', restartOnly: true, units: [{ unit: 'link.service' }] }], apps = app({}).apps, one = (m) => ({ apps, services, modes: [{ id: 'a', name: 'A', ...m }] }), id = apps[0].id;
  assert.deepEqual(good({ ...one({ on: ['linux', `win:${id}`], off: ['svc:films'], volume: 0 }) }).modes, [{ id: 'a', name: 'A', icon: 'box', on: ['linux', `win:${id}`], off: ['svc:films'], volume: 0 }]); assert.deepEqual(good({ modes: [{ id: 'play' }] }).modes[0], { id: 'play', name: '', icon: 'box', on: [], off: [], volume: null });
  bad(one({ on: ['win:x'] }), /modes\[0\]\.on\[0\]: must be "linux", "win:<id>"/); bad(one({ on: [id] }), /must be/); bad(one({ on: [7] }), /must be/); bad(one({ on: ['svc:link'] }), /only be restarted/); bad(one({ on: ['linux'], off: ['linux'] }), /twice/); bad(one({ on: ['svc:films'], off: ['linux'] }), /turns Linux off/);
  bad(one({ name: '' }), /name/); bad(one({ icon: '<svg>' }), /icon/); bad(one({ volume: 101 }), /volume/); bad(one({ run: 'x' }), /unknown setting/); bad({ modes: [{ id: 'play' }, { id: 'play' }] }, /twice/); const many = (l) => ({ modes: [...l].map((x) => ({ id: x, name: x })) }); assert.equal(good(many('abcde')).modes.length, 5); bad(many('abcdef'), /more than 5/); bad({ play: { close: [] } }, /play: unknown setting/);
});
test('allowedLogins takes whole logins only', () => { assert.deepEqual(good({ allowedLogins: ['You@Example.com', 'you@github'] }).allowedLogins, ['you@example.com', 'you@github']); for (const l of ['*', '*@example.com', '@example.com', 'you', 'a@b,c@d', ' a@b', '']) bad({ allowedLogins: [l] }, /allowedLogins/); bad({ allowedLogins: 'you@example.com' }, /must be a list/); });
test('apps cannot name Windows itself, patterns or commands', () => {
  for (const p of ['*', 'a*', 'a?', '[a-z]', 'c:\\x', 'a|b']) bad(app({ processes: [p] }), /process name/);
  for (const p of ['explorer', 'LSASS', 'svchost', 'node', 'powershell', 'tailscaled', 'System']) bad(app({ processes: [p] }), /may not be closed/);
  bad(app({ processes: ['a.exe'] }), /without .exe/); bad(app({ processes: [] }), /at least one/); bad(app({ processes: ['a\nb'] }), /control character/);
  for (const e of ['a.exe', 'C:\\a.bat', 'http://x/a.exe', '\\\\server\\a.exe', 'C:\\a.exe & calc.exe|', 'shell:startup', 'C:\\a:b.exe']) bad(app({ exe: e }), /exe/);
  bad(app({ id: '../x' }), /id/); bad(app({ id: '__proto__' }), /id/); bad({ apps: [app().apps[0], app().apps[0]] }, /used twice/); bad(app({ command: 'calc' }), /unknown setting/);
  bad(app({ autostart: { run: 'A', task: '*' } }), /task/); bad(app({ autostart: { run: 'A', task: 'One*Drive task' } }), /task/); bad(app({ autostart: {} }), /either/); bad(app({ autostart: { run: 'A\\..\\B' } }), /run/); bad(app({ autostart: { store: '..\\x' } }), /store/);
});
test('odd but legal values stay exactly as written', () => { const s = "O’Brien's $(calc) `x` ;&"; const a = good(app({ name: s, args: [s, '', 'a b'] })).apps[0]; assert.equal(a.name, s); assert.deepEqual(a.args, [s, '', 'a b']); });
test('arguments keep their borders on a Windows command line', () => { assert.equal(commandLine(['--a', 'b c', 'd"e', '', 'f g\\', 'h\\\\"i']), '--a "b c" "d\\"e" "" "f g\\\\" "h\\\\\\\\\\"i"'); });
test('and back', () => { for (const l of [['--a', 'b c', 'd"e', '', 'f g\\', 'h\\\\"i'], [], ['C:\\x\\'], ['--processStart', 'A b.exe']]) assert.deepEqual(splitLine(commandLine(l)), l); });
test('reading the file', () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flick-')), 'config.json'), read = (b) => { fs.writeFileSync(f, b); return load(f); };
  assert.equal(load(f).missing, true); assert.match(load(f).errors[0], /node setup\.mjs/);
  assert.equal(read('\ufeff{"port":9000}').config.port, 9000, 'Notepad puts a mark in front'); assert.equal(read(Buffer.from('\ufeff{"port":9001}', 'utf16le')).config.port, 9001);
  assert.match(read('{\n"port": 1,\n"steam": "C:\\Games"\n}').errors[0], /line 3.*written twice/s); assert.match(read('{"port": 9000,}').errors[0], /comma/); assert.match(read('').errors[0], /not valid JSON/);
  fs.rmSync(path.dirname(f), { recursive: true });
});
