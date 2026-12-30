// Sets Flick up on this PC, checks it and removes it again.
//   node setup.mjs             asks a few questions, writes config.json, offers the rest (Setup.cmd does the same)
//   node setup.mjs check       looks at config.json and the running server, changes nothing
//   node setup.mjs restart     after a change in config.json
//   node setup.mjs uninstall   takes back everything setup and Flick changed in Windows and Tailscale
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const NEED = 22;
if (Number(process.versions.node.split('.')[0]) < NEED) { console.error(`Flick needs Node.js ${NEED} or newer, this is ${process.version}. Get it from https://nodejs.org`); process.exit(1); }
if (process.platform !== 'win32' && !process.env.FLICK_FAKE) { console.error('Flick controls a Windows PC, so run this in Windows (not inside WSL).'); process.exit(1); }
const { DATA, DEFAULTS, FILE, load, check: checkConfig } = await import('./app/config.mjs');
const { createHelper } = await import('./app/pc.mjs');
const { once, POWERCFG, run } = await import('./app/win.mjs');

const SERVER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'app', 'server.mjs'), RESTORE = path.join(DATA, 'restore.json');
const say = (...l) => console.log(...l), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = (n) => Object.entries(process.env).find(([k]) => k.toUpperCase() === n)?.[1] ?? '';

// ---------- questions ----------
const lines = [], waiting = []; let rl = null, ended = false;
async function ask(question) {
  rl ??= createInterface({ input: process.stdin }).on('line', (l) => (waiting.length ? waiting.shift()(l) : lines.push(l))).on('close', () => { ended = true; for (const w of waiting) w(null); });
  process.stdout.write(question + ' ');
  const a = lines.length ? lines.shift() : ended ? null : await new Promise((r) => waiting.push(r));
  if (a === null) { say('\nNo answer, so nothing more was changed.'); process.exit(1); }
  if (!process.stdin.isTTY) say(a);
  return a.trim();
}
async function yes(question, fallback) {
  for (;;) { const a = (await ask(`${question} [${fallback ? 'Y/n' : 'y/N'}]`)).toLowerCase(); if (!a) return fallback; if (/^y(es)?$/.test(a)) return true; if (/^no?$/.test(a)) return false; say('Please answer y or n, in English letters.'); }
}

// ---------- what this PC has ----------
const TS = ['PROGRAMFILES', 'PROGRAMW6432'].map((k) => path.win32.join(env(k), 'Tailscale', 'tailscale.exe')).find((f) => existsSync(f)) ?? 'tailscale.exe';
async function tailscale() {
  const r = await run(TS, ['status', '--json'], 15_000);
  let s = null; try { s = JSON.parse(r.stdout); } catch { /* not installed, or not running */ }
  if (!s?.BackendState) return { state: 'none' };
  const name = String(s.Self?.DNSName ?? '').replace(/\.$/, '').toLowerCase(), login = s.User?.[s.Self?.UserID]?.LoginName;
  return { state: s.BackendState === 'Running' ? 'on' : 'off', name, login: /@/.test(login ?? '') ? login : null, https: !!s.CertDomains?.length };
}
async function served() { // what `tailscale serve` already publishes: { 443: { target, funnel } }
  const r = await run(TS, ['serve', 'status', '--json'], 15_000), out = {};
  let s; try { s = JSON.parse(r.stdout || '{}'); } catch { return null; }
  for (const p of Object.keys(s.TCP ?? {})) out[p] = { target: null, only: false, funnel: false };
  for (const [k, v] of Object.entries(s.Web ?? {})) { const p = k.split(':').pop(); out[p] = { target: v.Handlers?.['/']?.Proxy ?? null, only: Object.keys(v.Handlers ?? {}).length === 1, funnel: !!s.AllowFunnel?.[k] }; }
  return out;
}
async function seen() { // graphics card and Linux, in words
  const helper = createHelper(() => {}), out = {};
  try {
    let { gpu: g } = await helper('state', {}, 60_000); if (g?.from === 'windows') { await sleep(1000); g = (await helper('state')).gpu ?? g; } // it counts from one question to the next
    const some = (v, unit) => (v === null || v === undefined ? [] : [`${v}${unit}`]);
    out.gpu = g ? `${[...some(g.temp, ' °C'), ...some(g.load, '% load'), ...some(g.watts, ' W')].join(', ')} (from ${{ nvidia: 'the NVIDIA driver', amd: 'the AMD driver', windows: 'Windows, which knows only the load' }[g.from]})` : null;
    out.linux = (await helper('distros')).names;
  } catch (e) { out.error = e.message; }
  helper.end(); return out;
}
const free = (port) => new Promise((r) => { const s = createServer().once('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))); });
const answer = (port) => new Promise((r) => { get({ host: '127.0.0.1', port, path: '/healthz', timeout: 3000 }, (s) => { let t = ''; s.on('data', (c) => (t += c)).on('end', () => r({ code: s.statusCode, text: t })); }).on('error', () => r(null)).on('timeout', function () { this.destroy(); }); });
async function alive(port) { for (let i = 0; i < 40; i++) { const a = await answer(port); if (a) return a; await sleep(500); } return null; }

// Well-known programs. Only those found on this PC go into config.json. play: usually in the way of a game.
const KNOWN = (steam) => [
  { id: 'steam', name: 'Steam', processes: ['steam', 'steamwebhelper'], exe: steam && steam + '\\steam.exe', args: ['-silent'], quitArgs: ['-shutdown'], confirm: true, autostart: { run: 'Steam' } },
  { id: 'discord', name: 'Discord', processes: ['Discord'], exe: '%LOCALAPPDATA%\\Discord\\Discord.exe', args: ['--processStart', 'Discord.exe', '--process-start-args', '--start-inactive'], autostart: { run: 'Discord' } },
  { id: 'spotify', name: 'Spotify', processes: ['Spotify'], exe: '%APPDATA%\\Spotify\\Spotify.exe', args: ['--minimized'], autostart: { run: 'Spotify' } },
  { id: 'ea', name: 'EA App', processes: ['EADesktop', 'EACefSubProcess', 'EALocalHostSvc'], exe: '%PROGRAMFILES%\\Electronic Arts\\EA Desktop\\EA Desktop\\EALauncher.exe', args: ['-silentOs'], keepDuringGame: true, autostart: { run: 'EADM' }, play: true },
  { id: 'wargaming', name: 'Wargaming', processes: ['wgc', 'wgc_renderer_host'], exe: '%PROGRAMDATA%\\Wargaming.net\\GameCenter\\wgc.exe', args: ['--background'], autostart: { run: 'Wargaming.net Game Center' }, play: true },
  { id: 'lm-studio', name: 'LM Studio', processes: ['LM Studio'], exe: '%LOCALAPPDATA%\\Programs\\LM Studio\\LM Studio.exe', args: ['--run-as-service'], autostart: { run: 'electron.app.LM Studio' }, play: true },
  { id: 'overwolf', name: 'Overwolf', processes: ['Overwolf', 'OverwolfBrowser', 'OverwolfHelper', 'OverwolfHelper64'], exe: '%PROGRAMFILES(X86)%\\Overwolf\\OverwolfLauncher.exe', args: ['-overwolfsilent'], autostart: { run: 'Overwolf' }, play: true },
  { id: 'onedrive', name: 'OneDrive', processes: ['OneDrive'], exe: '%LOCALAPPDATA%\\Microsoft\\OneDrive\\OneDrive.exe', args: ['/background'], quitArgs: ['/shutdown'], autostart: { run: 'OneDrive', task: 'OneDrive Startup Task*' }, play: true, work: true },
];
const found = (exe) => !!exe && existsSync(exe.replace(/%([^%]+)%/g, (_, n) => env(n)));

// ---------- the sleep setting ----------
// Windows sends a PC that was woken by a timer or over the network back to sleep after 2 minutes. A hidden setting per power plan turns that off.
const UNATTENDED = '7bc4a2f9-d8fc-4469-b07b-33eb785aaca0';
async function sleepSetting() { // powercfg speaks the language of Windows, so only numbers are read: the last two are "plugged in" and "on battery"
  const scheme = /[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/i.exec((await run(POWERCFG, ['/getactivescheme'], 10_000)).stdout)?.[0]; if (!scheme) return null;
  return { scheme, ac: await sleepValue(scheme) };
}
async function sleepValue(scheme) { const n = (await run(POWERCFG, ['/qh', scheme, 'SUB_SLEEP', UNATTENDED], 10_000)).stdout.match(/0x[0-9a-f]{8}\b/gi); return n?.length >= 2 ? Number(n.at(-2)) : null; }
async function setSleep(scheme, ac) { const a = await run(POWERCFG, ['/setacvalueindex', scheme, 'SUB_SLEEP', UNATTENDED, String(ac)], 10_000); await run(POWERCFG, ['/setactive', 'SCHEME_CURRENT'], 10_000); return a.ok && (await sleepValue(scheme)) === ac; }

const kept = () => { try { return JSON.parse(readFileSync(RESTORE, 'utf8')); } catch { return {}; } };
const keep = (key, value) => { const all = kept(); if (all[key]) return; mkdirSync(DATA, { recursive: true }); writeFileSync(RESTORE, JSON.stringify({ ...all, [key]: value }, null, 2)); }; // the first value is the one to go back to

// ---------- setup ----------
async function firstConfig(ts) {
  say('\nLooking at this PC…');
  const f = await once('facts').catch((e) => { say(`  Windows did not answer (${e.message}), using plain defaults.`); return {}; });
  const c = structuredClone(DEFAULTS); delete c.dryRun;
  while (!(await free(c.port)) && c.port < DEFAULTS.port + 50) c.port++;
  const steam = f.steam && existsSync(path.join(f.steam, 'steamapps')) ? f.steam : '';
  c.steam = steam; c.disks = f.drives?.length ? f.drives.slice(0, 3) : ['C'];
  c.filesDir = f.downloads && f.downloads.toLowerCase() !== path.join(homedir(), 'Downloads').toLowerCase() && existsSync(f.downloads) ? f.downloads : '';
  if (f.net?.mac) c.wake = { mac: f.net.mac.replaceAll('-', ':'), broadcast: f.net.broadcast };
  const apps = KNOWN(steam).filter((a) => found(a.exe));
  const { gpu, linux = [] } = await seen();
  c.apps = apps.map(({ play, work, ...a }) => a); const ids = (k) => apps.filter((a) => a[k]).map((a) => 'win:' + a.id);
  c.modes = [{ id: 'play', icon: 'game', on: [], off: ids('play') }, { id: 'work', icon: 'case', on: ids('work'), off: [] }];
  say(`  Port:      ${c.port}${c.port === DEFAULTS.port ? '' : ` (${DEFAULTS.port} is in use)`}\n  Files go to: ${c.filesDir || path.join(homedir(), 'Downloads')}\n  Drives:    ${c.disks.join(', ')}\n  Steam:     ${steam || 'not found, the games block stays hidden'}\n  Programs:  ${apps.map((a) => a.name).join(', ') || 'none of the well-known ones'}. Add others in Flick: Customize, Programs\n  Graphics:  ${gpu ?? 'no readings, the gauge stays hidden'}\n  Linux:     ${linux.length ? `${linux[0]}, Flick shows a switch for it` : 'not found, its switch stays hidden'}\n  Network:   ${c.wake.mac ? `${c.wake.mac}, ${c.wake.broadcast}${f.net.wifi ? ' (Wi-Fi: many PCs can only be woken over a cable)' : ''}` : 'no card found, waking from the phone stays hidden'}`);
  if (ts.name) c.address = ts.name;
  if (ts.login) { say(`\nYour Tailscale login on this PC is ${ts.login}. Only the logins in "allowedLogins" can open Flick from other devices.`); if (await yes('Allow this login?', true)) c.allowedLogins = [ts.login]; }
  return c;
}
async function publish(c, ts) { // returns true if config.json changed
  if (ts.state !== 'on' || !c.address) return false;
  const now = await served(), target = `http://127.0.0.1:${c.port}`; if (!now) return say('\nTailscale did not say what it already publishes, so Flick was not published. See the README, "Open it from the phone".') ?? false;
  const mine = Object.entries(now).find(([, v]) => v.target === target);
  if (mine?.[1].funnel) say('\nWARNING: Funnel is on for this address, which means the whole internet can reach it. Flick refuses such requests, but turn it off: tailscale funnel reset');
  const port = mine ? Number(mine[0]) : [443, 8443, 10443].find((p) => !now[p]), address = ts.name + (port === 443 ? '' : `:${port}`);
  if (!port) { say('\nPorts 443, 8443 and 10443 are already used by `tailscale serve`, so Flick was not published.'); return false; }
  if (!mine) {
    if (now[443] && port !== 443) say(`\nTailscale already publishes something else on port 443. It stays as it is, Flick would use ${port}.`);
    if (!ts.https) say('\nHTTPS certificates look switched off in your tailnet. Turn them on first: https://login.tailscale.com/admin/dns, "Enable HTTPS".');
    say(`\nTo open Flick on your phone, Tailscale has to publish it inside your tailnet:\n  tailscale serve --bg --https=${port} ${target}`);
    if (!(await yes('Run this now?', true))) return false;
    const r = await run(TS, ['serve', '--bg', `--https=${port}`, target], 60_000);
    if (!r.ok) { say(`  It did not work: ${(r.stderr.trim() || r.stdout.trim() || r.error).slice(0, 500)}`); return false; }
    keep('serve', { https: port, target }); say('  Done.');
  }
  if (c.address === address) return false;
  c.address = address; return true;
}
async function setup() {
  say(`Flick setup\n\nNode.js ${process.version}: fine.`);
  const ts = await tailscale();
  say({ none: 'Tailscale: not found. Flick will work on this PC only. Install it from https://tailscale.com/download, then run setup again.', off: 'Tailscale: installed, but not connected. Flick will work on this PC only until you sign in to it.', on: `Tailscale: connected as ${ts.name}.` }[ts.state]);
  let raw;
  if (existsSync(FILE)) {
    const l = load();
    if (!l.config) { say(`\nconfig.json is already here, but it needs a fix:\n${l.errors.map((e) => '  - ' + e).join('\n')}`); if (!(await yes('Make a new one? The old one is kept as config.old.json.', false))) process.exit(1); writeFileSync(FILE.replace(/json$/, 'old.json'), readFileSync(FILE)); }
    else { say('\nconfig.json is already here and has no mistakes, so it is used as it is.'); raw = JSON.parse(readFileSync(FILE, 'utf8').replace(/^\ufeff/, '')); }
  }
  const save = () => writeFileSync(FILE, JSON.stringify(raw, null, 2) + '\n');
  if (!raw) { raw = await firstConfig(ts); const { errors } = checkConfig(raw); if (errors.length) { say('\nSetup made a config.json with a mistake, please report this:\n' + errors.join('\n')); process.exit(1); } save(); say('\nconfig.json is written. You can change it at any time.'); }
  const c = load().config, port = c.port;

  const st = await once('status', { server: SERVER });
  if (st.task && !st.mine) say('\nAnother copy of Flick already starts with Windows. It stays as it is. Remove it there first if you want this one instead.');
  else if (st.task) { await once('restart', { server: SERVER }); say('\nFlick already starts with Windows. It was restarted.'); }
  else if (await yes('\nStart Flick now and every time you sign in to Windows?', true)) await once('install', { node: process.execPath, server: SERVER });
  const on = (await once('status', { server: SERVER })).mine;

  const s = await sleepSetting().catch(() => null);
  if (c.wake.mac && s?.ac > 0) {
    say(`\nWindows puts a PC that was woken from the phone or by the schedule back to sleep after ${Math.round(s.ac / 60)} min if nobody touches it.\nFlick can turn this off for the current power plan (plugged in only). Uninstall puts the old value back.`);
    if (await yes('Turn it off?', false)) { keep('sleep', { scheme: s.scheme, ac: s.ac }); say((await setSleep(s.scheme, 0)) ? '  Done.' : '  Windows did not accept it. Nothing else depends on it.'); }
  }
  if (await publish(raw, ts)) { save(); if (on) await once('restart', { server: SERVER }); }

  if (on) { const a = await alive(port); if (a?.code !== 200) { say(`\nFlick did not start. ${a ? a.text : 'The log is in data\\flick.log. To see the reason here, run: node app\\server.mjs'}`); process.exit(1); } }
  const last = load(), url = last.config.address;
  say(`\n${on ? 'Flick is running.' : 'Start Flick with: node app\\server.mjs'}\n  On this PC:   http://localhost:${port}`);
  if (url && last.config.allowedLogins.length && Object.values((await served()) ?? {}).some((v) => v.target === `http://127.0.0.1:${port}`)) say(`  On the phone: https://${url} (Tailscale has to be on there)`);
  for (const w of last.warnings) say('  Note: ' + w);
  if (on && (await yes('\nOpen it here now?', true))) { const helper = createHelper(() => {}); await helper('open', { url: `http://localhost:${port}` }).catch((e) => say('  ' + e.message)); helper.end(); }
}

// ---------- check ----------
async function check() {
  let bad = 0; const line = (ok, text) => { say(`${ok === null ? 'note' : ok ? 'ok  ' : 'FIX '}  ${text}`); if (ok === false) bad++; };
  line(true, `Node.js ${process.version}`);
  const l = load(), c = l.config;
  if (!c) { for (const e of l.errors) line(false, e); return 1; }
  line(true, 'config.json has no mistakes'); for (const w of l.warnings) line(null, w);
  if (!existsSync(c.filesDir)) line(false, `filesDir: there is no folder ${c.filesDir}`);
  if (c.steam && !existsSync(path.join(c.steam, 'steamapps'))) line(null, `steam: no games found in ${c.steam}`);
  for (const a of c.apps) if (!a.exe.startsWith('shell:') && !existsSync(a.exe)) line(null, `apps, ${a.name}: there is no ${a.exe}`);
  const { gpu, linux = [], error } = await seen(), want = c.linux.distro;
  if (error) line(false, `Windows PowerShell does not answer: ${error}`);
  else {
    line(gpu ? true : null, gpu ? `Graphics: ${gpu}` : 'No readings from a graphics card, so its gauge is hidden');
    const name = want ? linux.find((n) => n.toLowerCase() === want.toLowerCase()) : linux[0];
    if (c.linux.enabled === false) line(null, 'Linux is switched off in config.json, so its switch is hidden');
    else if (name) line(true, `Linux: ${name}`);
    else line(c.linux.enabled === true ? false : null, `Linux${want ? ` "${want}"` : ''} is not installed, so its switch is hidden`);
  }
  const ts = await tailscale();
  line(ts.state === 'on' ? true : null, ts.state === 'on' ? `Tailscale is connected as ${ts.name}` : 'Tailscale is not connected, so only this PC can open Flick');
  if (ts.state === 'on' && c.address) {
    if (c.address.split(':')[0] !== ts.name) line(false, `address is ${c.address}, but Tailscale calls this PC ${ts.name}`);
    const mine = Object.values((await served()) ?? {}).filter((v) => v.target === `http://127.0.0.1:${c.port}`);
    line(mine.length ? true : null, mine.length ? 'Tailscale publishes Flick inside your tailnet' : 'Tailscale does not publish Flick yet, see the README, "Open it from the phone"');
    if (mine.some((v) => v.funnel)) line(false, 'Funnel is on: the whole internet can reach this address. Turn it off with: tailscale funnel reset');
  }
  const st = await once('status', { server: SERVER }).catch(() => null), a = await answer(c.port);
  line(st?.mine ? true : null, st?.mine ? 'Flick starts with Windows' : 'Flick does not start with Windows');
  line(a?.code === 200 && a.text === 'flick', a ? (a.code === 200 && a.text === 'flick' ? `Flick answers on http://localhost:${c.port}` : `Port ${c.port} answers, but not as expected: ${a.text.slice(0, 200)}`) : `Flick is not running on port ${c.port}`);
  return bad ? 1 : 0;
}

// ---------- uninstall ----------
async function uninstall() {
  const old = kept(), st = await once('status', { server: SERVER });
  say('This stops Flick and takes back what it changed in Windows and Tailscale. Your files, programs and games are not touched.');
  if (!(await yes('Go on?', true))) return;
  let fine = true; const done = (ok, text) => { say(`${ok ? 'done' : 'FAILED'}  ${text}`); fine &&= ok; };
  const steps = old.autostart ? Object.values(old.autostart) : [];
  const back = steps.length ? await yes(`Flick changed what starts with Windows. Put it back (${steps.map((a) => `${a.name}: ${a.value ? 'on' : 'off'}`).join(', ')})?`, true) : false;
  if (st.task && !st.mine) say('note  the autostart task belongs to another copy of Flick and stays');
  else { const r = await once('remove', { server: SERVER }); done(!r.left && !r.running, 'server stopped, autostart and wake tasks removed'); }
  const port = load().config?.port ?? DEFAULTS.port; // started by hand, it is not known to the task and cannot be told apart from another copy
  if (!(st.task && !st.mine) && (await answer(port))?.text === 'flick') done(false, `Flick still answers on port ${port}. If you started it by hand, stop it with Ctrl+C in its window`);
  if (old.sleep) { const now = await sleepValue(old.sleep.scheme); if (now === 0) done(await setSleep(old.sleep.scheme, old.sleep.ac), `sleep setting is ${old.sleep.ac} s again`); else say('note  the sleep setting was changed by someone else since, so it stays'); }
  if (old.serve) {
    const v = (await served())?.[old.serve.https];
    if (v?.target === old.serve.target && v.only) { const r = await run(TS, ['serve', `--https=${old.serve.https}`, 'off'], 30_000); done(r.ok, 'no longer published by Tailscale'); }
    else say('note  what Tailscale publishes on that port is no longer Flick alone, so it stays');
  }
  if (back) { const helper = createHelper(() => {}); for (const a of steps) await helper('setautostart', a).then(() => done(true, `${a.name}: autostart ${a.value ? 'on' : 'off'}`), (e) => done(false, `${a.name}: ${e.message}`)); helper.end(); }
  if (!fine) { say('\nSomething did not work, so config.json and the data folder stay. Try again: node setup.mjs uninstall'); return 1; }
  if (await yes('Delete config.json and the data folder (settings, schedule, notification keys, log)?', true)) { rmSync(DATA, { recursive: true, force: true }); rmSync(FILE, { force: true }); }
  else rmSync(RESTORE, { force: true });
  say('\nFlick is removed. You can delete this folder. On the phone, remove the Flick icon and the Flick category in HTTP Shortcuts.');
}

const [cmd = 'setup'] = process.argv.slice(2);
const todo = { setup, check, uninstall, async restart() { const l = load(); if (!l.config) { say(l.errors.join('\n')); return 1; } const st = await once('status', { server: SERVER }); if (!st.mine) { say('Flick does not start with Windows. Stop it with Ctrl+C where it runs and start it again: node app\\server.mjs'); return 1; } await once('restart', { server: SERVER }); const a = await alive(l.config.port); say(a?.code === 200 ? 'Flick is running with the new settings.' : 'Flick did not start: ' + (a?.text ?? 'see data\\flick.log')); return a?.code === 200 ? 0 : 1; } };
if (!Object.hasOwn(todo, cmd)) { say('Usage: node setup.mjs [check | restart | uninstall]'); process.exit(1); }
process.exit((await todo[cmd]()) ?? 0);
