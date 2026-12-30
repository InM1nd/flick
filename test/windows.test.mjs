// The PowerShell parts on a real Windows. Only reads, except for one harmless copy of node.exe that is started and closed.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createHelper } from '../app/pc.mjs';
import { commandLine, once, PS, run } from '../app/win.mjs';
import { ROOT, sleep, tempDir } from './world.mjs';

test('on Windows', { skip: process.platform !== 'win32' && 'needs Windows' }, async (t) => {
  await t.test('both scripts are plain ASCII and have no syntax errors', async () => {
    for (const f of ['helper.ps1', 'oneshot.ps1']) {
      const file = path.join(ROOT, 'app', f); assert.match(fs.readFileSync(file, 'latin1'), /^[\t\r\n -~]*$/, f);
      const r = await run(PS, ['-NoProfile', '-NonInteractive', '-Command', '$e=$null; [void][Management.Automation.Language.Parser]::ParseFile($env:FLICK_PARSE,[ref]$null,[ref]$e); $e | ForEach-Object { "$($_.Extent.StartLineNumber): $($_.Message)" }'], 60_000, { env: { ...process.env, FLICK_PARSE: file } });
      assert.equal(r.stdout.trim() + r.stderr.trim(), '', f);
    }
  });
  await t.test('the helper answers, whatever this PC has', async () => {
    const ask = createHelper(() => {}), s = await ask('state', {}, 60_000); assert.equal(typeof s.game, 'number'); for (const k of ['vol', 'media', 'gpu']) assert.ok(k in s, k);
    if (s.gpu) { await sleep(1000); const { gpu: g } = await ask('state'); assert.ok(['nvidia', 'amd', 'windows'].includes(g.from)); for (const k of ['temp', 'load', 'watts']) assert.ok(g[k] === null || typeof g[k] === 'number', `${k}: ${JSON.stringify(g[k])}`); assert.ok(g.load !== null || g.temp !== null); }
    const { gpu: c } = await ask('temp'); if (s.gpu?.temp != null) { assert.equal(c.from, s.gpu.from); assert.equal(typeof c.temp, 'number'); } else assert.equal(c?.temp ?? null, null);
    const { names } = await ask('distros'); assert.ok(Array.isArray(names) && names.every((n) => typeof n === 'string'));
    const a = await ask('attended'); assert.equal(typeof a.idle, 'number'); assert.equal(typeof a.full, 'boolean');
    assert.deepEqual((await ask('autostart', { apps: [{ id: 'x', run: "No such [entry]’; exit" }, { id: 'y', store: 'No.Such_0123456789abc\\Task' }] })).apps, {}); await assert.rejects(ask('nonsense'), /unknown command/); ask.end();
  });
  await t.test('oneshot: facts, status, icon', async () => {
    const f = await once('facts'); assert.ok(f.drives.includes('C')); assert.equal((await once('status', { server: 'C:\\no [such] folder\\server.mjs' })).mine, false);
    const { png } = await once('icon', { exe: `${process.env.SystemRoot}\\explorer.exe` }); assert.equal(Buffer.from(png, 'base64').toString('latin1', 1, 4), 'PNG'); await assert.rejects(once('icon', { exe: 'C:\\no.exe' }));
  });
  await t.test('oneshot: the programs of the Start menu', async () => {
    const { programs } = await once('programs', {}, 60_000); assert.ok(Array.isArray(programs));
    for (const p of programs) { assert.ok(p.name && p.proc && typeof p.run === 'string', JSON.stringify(p)); assert.match(p.exe, /^(shell:AppsFolder\\|[A-Za-z]:\\.+\.exe$)/i); }
  });
  await t.test('a program gets its arguments exactly as written, starts and closes', async () => {
    const dir = tempDir(), exe = path.join(dir, 'flick-test-app.exe'), js = path.join(dir, 'app.cjs'), out = path.join(dir, 'args.json'), me = { procs: ['flick-test-app'], exe, quit: '' };
    fs.copyFileSync(process.execPath, exe); fs.writeFileSync(js, 'require("fs").writeFileSync(process.argv[2], JSON.stringify(process.argv.slice(3))); setTimeout(() => {}, 60000)');
    const args = ['plain', 'two words', '', 'a"b', 'end\\', 'c:\\x y\\', "O’Brien's", '$(calc)', '`x`;', '& calc |', '%PATH%', 'Привет'];
    try { await once('open', { ...me, line: commandLine([js, out, ...args]) }); for (let i = 0; i < 50 && !fs.existsSync(out); i++) await sleep(100); await sleep(100); assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), args); }
    finally { await once('close', me); }
    fs.rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  });
});
