// Flick: serves the page and controls this Windows PC. Settings come from config.json.
// No dependencies. Listens on 127.0.0.1 only; `tailscale serve` can publish it to your own devices, and access.mjs decides who may come in.
import http from 'node:http';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readFile, statfs } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import path from 'node:path';
import { atPc, createGate, isHere } from './access.mjs';
import { change, check, DATA, DEFAULTS, isObject, load } from './config.mjs';
import { language, translate } from './i18n.mjs';
import { createHistory } from './history.mjs';
import { cover, cpuMeter, createHelper, disks, dueAt, games, minutesSince, nightOf, spaceLevel } from './pc.mjs';
import { createPush } from './push.mjs';
import { createInside } from './inside.mjs';
import { createServices, createWatch } from './services.mjs';
import { PART, receive } from './upload.mjs';
import { background, commandLine, must, once, POWERCFG, PS, run, SHUTDOWN, splitLine, WSL } from './win.mjs';

const APP = path.dirname(fileURLToPath(import.meta.url));
mkdirSync(DATA, { recursive: true });
const LOG = path.join(DATA, 'flick.log');
const log = (m) => { const l = `${new Date().toISOString()} ${m}\n`; if (process.stdout.isTTY) process.stdout.write(l); try { statSync(LOG, { throwIfNoEntry: false })?.size > 1e6 ? writeFileSync(LOG, l) : appendFileSync(LOG, l); } catch { /* a full disk must not stop the switch */ } };

const loaded = load();
if (!loaded.config) await broken(loaded.errors); // never returns
const CFG = loaded.config;
for (const w of loaded.warnings) log('config: ' + w);
const { port: PORT, address: ADDRESS, filesDir: FILES, steam: STEAM, wake: WAKE } = CFG;
let APPS, MODES, appById; // these can also be changed on the page
function use({ apps, modes }) { APPS = apps; MODES = modes; appById = new Map(apps.map((a) => [a.id, a])); }
use(CFG);
const LINUX = { ...CFG.linux, enabled: false }; // until findLinux() has found it
// Tests: everything that acts on the PC is only written to the log. PULT_DRY is the name from before Flick was called Flick.
const DRY = CFG.dryRun || !!process.env.FLICK_DRY || !!process.env.PULT_DRY;
const gate = createGate(CFG);

const MIN = 60_000;
// idle, night: how long everything must stay quiet. away: seconds without a key or mouse. The tests cannot wait for minutes.
const T = process.env.FLICK_FAST
  ? { idle: 300, night: 1500, poll: 100, tick: 150, min: 100, lead: 1500, last: 500, soon: 800, notice: 1500, away: 2 }
  : { idle: 3 * MIN, night: 20 * MIN, poll: 20_000, tick: 30_000, min: MIN, lead: MIN, last: 10_000, soon: 10_000, notice: MIN, away: 120 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const busy = new Map(); // id -> { action, since }
const errors = new Map(); // id -> message of the last failed action
// Serves the previous value while a fresh one loads; only the first caller waits.
function cached(fn, ttl) {
  let val, at = 0, flight = null;
  const refresh = () => (flight ??= fn().then((v) => { val = v; at = Date.now(); return v; }).finally(() => { flight = null; }));
  const get = () => { if (val !== undefined && Date.now() - at < ttl) return val; const p = refresh(); if (val === undefined) return p; p.catch(() => {}); return val; };
  return Object.assign(get, { refresh });
}

// ---------- windows ----------
const ACTS = new Set(['volume', 'mute', 'media', 'setautostart', 'clip', 'waketask', 'open', 'toast', 'sleep']);
let card = { at: -Infinity }; // the last answer about the graphics card, whoever asked: { at, temp, ever: a temperature was seen }. The history uses it
const heard = (r) => { if (r.gpu !== undefined) { const temp = r.gpu?.temp ?? null; card = { at: performance.now(), temp, ever: card.ever || temp !== null }; } return r; };
const quietly = (ask) => (cmd, more, timeout) => (DRY && ACTS.has(cmd) ? (log(`dry: ${cmd} ${JSON.stringify(more ?? {}).slice(0, 200)}`), Promise.resolve({})) : ask(cmd, more, timeout).then(heard));
const helper = quietly(createHelper(log));
// Private memory is what Task Manager shows: a process's own pages. The plain working set counts shared pages in every process, so its sums are too big.
// If the counters are unavailable the working set is used instead and the page says that the numbers are approximate.
const NAMES = { msedge: 'Microsoft Edge', chrome: 'Google Chrome', firefox: 'Firefox', msedgewebview2: 'WebView2 (windows inside apps)', msmpeng: 'Windows Defender', svchost: 'Windows services', explorer: 'File Explorer', dwm: 'Desktop (dwm)', searchhost: 'Windows Search', searchindexer: 'Search indexer', taskmgr: 'Task Manager', node: 'Node.js', powershell: 'PowerShell' };
const KERNEL = new Set(['system', 'registry', 'memory compression', 'secure system']);
const SKIP = new Set(['idle', '_total']);
const MEM_PS = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; $o=Get-CimInstance Win32_OperatingSystem; $priv=@{}; $np=$null; $pp=$null;
try { Get-CimInstance Win32_PerfRawData_PerfProc_Process -Property Name,WorkingSetPrivate | ForEach-Object { $n=$_.Name -replace '#\\d+$',''; $priv[$n]=[uint64]$priv[$n]+[uint64]$_.WorkingSetPrivate } } catch { $priv=@{} }
try { $m=Get-CimInstance Win32_PerfRawData_PerfOS_Memory; $np=$m.PoolNonpagedBytes; $pp=$m.PoolPagedResidentBytes } catch { }
@{ total=$o.TotalVisibleMemorySize*1024; free=$o.FreePhysicalMemory*1024; np=$np; pp=$pp; priv=$priv; procs=@(Get-Process | Where-Object { $_.HandleCount -gt 0 } | Group-Object Name | ForEach-Object { @{ n=$_.Name; m=($_.Group | Measure-Object WorkingSet64 -Sum).Sum } }) } | ConvertTo-Json -Depth 4 -Compress`;
const windows = cached(async () => {
  const o = JSON.parse(await must(PS, ['-NoProfile', '-NonInteractive', '-Command', MEM_PS], 25_000)); // a fixed text, nothing is inserted into it
  const ws = new Map(o.procs.map((p) => [p.n.toLowerCase(), { n: p.n, m: p.m }]));
  const priv = new Map(Object.entries(o.priv ?? {}).map(([n, m]) => [n.toLowerCase(), { n, m }]));
  const exact = priv.size > 0, src = exact ? priv : ws;
  const mem = (p) => (src.get(p) ?? ws.get(p))?.m ?? 0;
  const apps = APPS.map((a) => { const hit = a.processes.map((p) => p.toLowerCase()).filter((p) => ws.has(p)); return { id: a.id, name: a.name, confirm: a.confirm, on: hit.length > 0, mem: hit.reduce((s, p) => s + mem(p), 0) }; });
  const used = o.total - o.free, linux = LINUX.enabled ? ws.get('vmmemwsl')?.m ?? 0 : null;
  const mine = new Set(APPS.flatMap((a) => a.processes.map((p) => p.toLowerCase())));
  const others = new Map(); // shown name -> bytes
  for (const p of new Set([...src.keys(), ...[...ws.keys()].filter((k) => k.startsWith('vmmem'))])) {
    if (mine.has(p) || KERNEL.has(p) || SKIP.has(p) || (LINUX.enabled && p === 'vmmemwsl')) continue;
    const vm = p.startsWith('vmmem'), n = vm ? `Virtual machine (${(src.get(p) ?? ws.get(p)).n})` : Object.hasOwn(NAMES, p) ? NAMES[p] : src.get(p).n;
    others.set(n, (others.get(n) ?? 0) + (vm ? Math.max(mem(p), ws.get(p)?.m ?? 0) : mem(p)));
  }
  const other = [...others.values()].reduce((s, m) => s + m, 0);
  const top = [...[...others].map(([name, m]) => ({ name, mem: m })), ...apps.filter((a) => a.on).map((a) => ({ name: a.name, mem: a.mem }))].sort((a, b) => b.mem - a.mem).slice(0, 10);
  const system = Math.max(0, used - (linux ?? 0) - other - apps.reduce((s, a) => s + a.mem, 0));
  return { memory: { total: o.total, used, linux, other, system, exact, top, pools: { nonpaged: o.np ?? null, paged: o.pp ?? null, compressed: priv.get('memory compression')?.m ?? null } }, apps };
}, 45_000);
const library = cached(() => games(STEAM), 60_000);
const autostart = async () => { const l = APPS.filter((a) => a.run || a.store); return l.length ? (await helper('autostart', { apps: l.map(({ id, run, store }) => ({ id, run, store })) })).apps : {}; };
async function windowsView() {
  const [w, auto, steam] = await Promise.all([windows(), autostart().catch(() => ({})), Promise.resolve().then(library).catch(() => [])]);
  return { ...w, games: steam, apps: w.apps.filter((a) => appById.has(a.id)).map((a) => ({ ...a, name: appById.get(a.id).name, confirm: appById.get(a.id).confirm, keep: appById.get(a.id).keepDuringGame, auto: auto[a.id] ?? null, busy: busy.get('win:' + a.id) ?? null, error: errors.get('win:' + a.id) ?? null })) };
}
const SAID = { 'app did not start': 'The app did not start', 'app did not close': 'The app did not close' };
async function appAction(a, action) {
  if (DRY) { log(`dry: ${a.id} ${action}`); return sleep(1000); }
  await once(action === 'on' ? 'open' : 'close', { procs: a.processes, exe: a.exe, line: commandLine(a.args), quit: commandLine(a.quitArgs) }, 60_000).catch((e) => { throw new Error(SAID[e.message] ?? e.message); });
  await windows.refresh();
}
// Program pictures are taken from the programs on this PC and kept in data/icons, where any PNG can replace them. Without one the tile shows a letter.
const ICONS = path.join(DATA, 'icons'), letters = new Set();
async function icon(a) {
  const file = path.join(ICONS, a.id + '.png'), png = await readFile(file).catch(() => null);
  if (png) return [png, 'image/png'];
  if (!letters.has(a.id) && !a.exe.startsWith('shell:')) {
    const r = await once('icon', { exe: a.exe }).catch(() => null);
    if (r?.png) { const b = Buffer.from(r.png, 'base64'); try { mkdirSync(ICONS, { recursive: true }); writeFileSync(file, b); } catch (e) { log('icon: ' + e.message); } return [b, 'image/png']; }
  }
  letters.add(a.id);
  const hue = Math.round((APPS.indexOf(a) * 137.5 + 150) % 360); // neighbours never look alike
  return [`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 30 30"><rect width="30" height="30" rx="8" fill="hsl(${hue} 45% 42%)"/><text x="15" y="21" text-anchor="middle" font-family="system-ui,sans-serif" font-size="16" font-weight="600" fill="#fff">&#${[...a.name.trim()][0].toUpperCase().codePointAt()};</text></svg>`, 'image/svg+xml'];
}

// ---------- linux (WSL), only where there is one ----------
async function findLinux() {
  if (CFG.linux.enabled === false) return;
  const { names } = await helper('distros', {}, 40_000), want = CFG.linux.distro, name = want ? names.find((n) => n.toLowerCase() === want.toLowerCase()) : names[0];
  if (name) { if (!LINUX.enabled) log(`linux: ${name}`); LINUX.distro = name; }
  else if (CFG.linux.enabled === true && !LINUX.enabled) log(`linux: ${want || 'nothing'} not found among: ${names.join(', ') || 'none'}`);
  LINUX.enabled = !!name;
}
const lookLinux = cached(() => findLinux().then(() => true, (e) => { log('linux: ' + e.message); return true; }), 10 * MIN); // somebody may install it later
const wsl = (args, timeout) => run(WSL, args, timeout, { env: { ...process.env, WSL_UTF8: '1' } });
// Only --list is safe while Linux is off: anything with -d, and any \\wsl$ path, starts it.
async function runningDistros() {
  const r = await wsl(['--list', '--running', '--quiet'], 10_000);
  if (r.error === 'timeout') throw new Error('WSL is not answering');
  return r.ok ? r.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean) : []; // with nothing running it prints a sentence and fails
}
const linuxUp = async () => LINUX.enabled && (await runningDistros()).includes(LINUX.distro);
const linuxSeen = cached(linuxUp, 10_000);
lookLinux();
async function until(cond, ms) { for (const end = Date.now() + ms; Date.now() < end; await sleep(1000)) if (await cond()) return true; return false; }

// Services in Linux, only with a "services" list in config.json. Looking must never start Linux: any wsl.exe with -d does. So every call asks first whether it runs, and none begins while Linux is switching.
const calls = new Set();
async function inLinux(script, timeout, root) {
  const call = (async () => {
    if (busy.has('linux')) throw new Error('Linux is switching');
    if (!(await linuxUp())) throw new Error('Linux is off');
    if (busy.has('linux')) throw new Error('Linux is switching');
    const r = await run(WSL, ['-d', LINUX.distro, ...(root ? ['-u', 'root'] : []), '--exec', '/bin/sh', '-lc', 'exec /bin/sh -s'], timeout, { input: script });
    if (r.error === 'timeout') throw new Error('Linux did not answer in time');
    return r.stdout;
  })();
  calls.add(call); try { return await call; } finally { calls.delete(call); }
}
const services = CFG.services.length ? createServices({ list: CFG.services, inLinux, file: path.join(DATA, 'services.json'), log, dry: DRY, sleep }) : null;
const linuxMem = createInside({ list: CFG.services, inLinux, log, dry: DRY, working: (id) => services.running([id]) });
async function servicesView() {
  if (!services || !LINUX.enabled) return null;
  const b = busy.get('linux') ?? null, up = async () => linuxSeen(); // an answer or a promise
  return services.view(b ? false : await up().catch(() => false), b);
}
async function linuxAction(action) {
  if (DRY) { log(`dry: linux ${action}`); return sleep(3000); }
  const D = LINUX.distro;
  if (action === 'off') {
    await Promise.allSettled([...calls]); services?.save();
    for (const c of LINUX.beforeStop) { // as the normal Linux user; a command that fails is reported in the log and does not keep Linux on
      const r = await wsl(['-d', D, '--exec', '/bin/sh', '-lc', c], 120_000);
      log(`before stop: ${r.ok ? 'ok' : r.error === 'timeout' ? 'no answer in 2 minutes' : `failed, ${(r.stderr.trim() || r.error).slice(0, 300)}`}: ${c.slice(0, 80)}`);
    }
    const r = await wsl(['-d', D, '-u', 'root', '--exec', '/bin/sh', '-c', '[ -d /run/systemd/system ] || exit 3; systemctl poweroff'], 60_000);
    const clean = r.code !== 3 && (await until(async () => !(await linuxUp()), 150_000));
    if (!clean) { log('linux: ending the distribution'); await wsl(['--terminate', D], 60_000); }
    if (await linuxUp()) throw new Error('Linux did not turn off: ' + (r.stderr.trim() || r.error || 'reason unknown').slice(0, 300));
    // The empty virtual machine keeps its memory for a while. Other distributions, Docker Desktop among them, live in the same one and are left alone.
    if (!(await runningDistros()).length) await wsl(['--shutdown'], 60_000);
  } else {
    const r = await wsl(['-d', D, '--exec', '/bin/true'], 90_000);
    if (!r.ok) throw new Error('Linux did not start: ' + (r.stderr.trim() || r.stdout.trim() || r.error).slice(0, 300));
    background(WSL, ['-d', D, '--exec', '/bin/sh', '-c', 'exec sleep infinity']); // WSL ends a distribution in which nothing was started from Windows
    if (!(await until(linuxUp, 30_000))) throw new Error('Linux did not start: reason unknown');
  }
  await windows.refresh().catch(() => {});
}
async function linuxView() {
  lookLinux(); if (!LINUX.enabled) return null;
  const b = busy.get('linux') ?? null;
  let on = false, error = errors.get('linux') ?? null;
  try { on = await (b ? linuxUp() : linuxSeen()); } catch (e) { error ??= e.message; }
  return { on, busy: b, error };
}

// ---------- actions ----------
async function act({ id, action, force }) {
  if (typeof id === 'string' && id.startsWith('svc:') && services && LINUX.enabled) return busy.has('linux') ? [409, 'Linux is switching'] : (await linuxUp().catch(() => false)) ? services.act(id.slice(4), action) : [409, 'Linux is off'];
  const app = typeof id === 'string' && id.startsWith('win:') ? appById.get(id.slice(4)) : null;
  if (!(app || (id === 'linux' && LINUX.enabled)) || !['on', 'off'].includes(action)) return [400, 'No such action'];
  if (busy.has(id)) return [409, 'Wait, the previous action is still running'];
  if (id === 'linux' && action === 'off' && services && (await linuxUp().catch(() => true))) { // the page may be out of date, so this is checked here, right before the switch
    if (services.busy() || linuxMem.busy()) return [409, 'Wait, an action in Linux is still running'];
    const r = force === true ? [] : await services.running();
    if (r.length) return [409, `Running now: ${r.join(', ')}. Tap again to continue anyway.`];
    if (busy.has(id)) return [409, 'Wait, the previous action is still running'];
  }
  busy.set(id, { action, since: Date.now() }); // taken before any await, so two clicks cannot both pass
  errors.delete(id);
  log(`action ${id} ${action}`);
  (id === 'linux' ? linuxAction(action).finally(() => linuxSeen.refresh().catch(() => {})) : appAction(app, action))
    .then(() => log(`done ${id} ${action}`), (e) => { log(`failed ${id} ${action}: ${e.message}`); errors.set(id, e.message.slice(0, 400)); }).finally(() => busy.delete(id));
  return [202, 'ok'];
}

// ---------- sleep, power off, restart ----------
// "Turn off" hibernates: it draws as little power as a real shutdown, loses no unsaved work, keeps the network card ready to be woken and brings Flick
// back without a sign-in. The Start menu shutdown gives none of that.
let plan = null; // { action, when: 'now' | 'idle' | 'timer', stage: 'wait' | 'timer' | 'count' | 'linux' | 'go', at, why, auto: started by the schedule }. In memory only: a forgotten plan must not fire after the next start.
let pcError = null, pcErrorAt = 0, linuxAfterWake = false;
const pcFailed = (m, p) => { pcError = m.slice(0, 300); pcErrorAt = Date.now(); if (p?.auto) skipNight = nightOf(new Date(), sched.sleep, sched.wake); /* tell it once, do not try all night */ if (p && p.when !== 'now') push.tell('Flick', pcError); };
const SOON = { sleep: 'The PC goes to sleep in a minute', off: 'The PC turns off in a minute', restart: 'The PC restarts in a minute' }, DOES = { sleep: 'go to sleep', off: 'turn off', restart: 'restart' };
const steamGame = async () => { const { game } = await helper('state'); return game ? (await Promise.resolve().then(library).catch(() => [])).find((g) => Number(g.id) === game)?.name ?? 'a Steam game' : null; };
const playing = () => steamGame().then((g) => g && (g === 'a Steam game' ? g : `game ${g}`), () => 'maybe a game (could not check)');
// What would be cut short right now. Anything that could not be checked counts as running.
async function running() {
  const inside = async () => (services && (await linuxUp().catch(() => true)) ? services.running() : []);
  const [game, linux] = await Promise.all([playing(), inside()]);
  return [...(incoming ? ['a file from the phone'] : []), ...(game ? [game] : []), ...linux];
}
// The schedule asks more: nobody may be at the PC either.
async function occupied() {
  const [busyNow, a, s] = await Promise.all([running(), helper('attended').catch(() => null), helper('state').catch(() => null)]);
  if (!a || !s) return [...busyNow, 'Windows (could not check)'];
  return [...busyNow, ...(a.idle < T.away ? ['someone is at the PC'] : []), ...(a.full ? ['a full-screen app'] : []), ...(s.media?.playing ? ['music or video'] : []), ...(s.gpu?.load >= 40 ? ['the graphics card is busy'] : [])];
}
// Still only waiting: nothing else is blocked, and a new order simply replaces it.
const loose = () => !!plan && (plan.stage === 'timer' || (plan.stage === 'wait' && plan.when === 'idle'));
async function runPlan(p) {
  const mine = () => plan === p, check = p.auto ? occupied : running;
  if (p.when === 'timer') {
    p.stage = 'timer'; p.at ??= Date.now() + p.min * T.min;
    while (mine() && Date.now() < p.at - T.lead) await sleep(Math.min(1000, T.poll));
    if (!mine()) return;
  }
  for (;;) {
    if (p.when === 'idle') { // everything has to stay quiet for a while
      p.stage = 'wait';
      for (let quiet = null; mine();) {
        const busyNow = await check();
        if (p.auto && busyNow.join() !== p.why.join()) log(`night: ${busyNow.length ? 'waiting for ' + busyNow.join(', ') : 'quiet'}`);
        p.why = busyNow;
        quiet = busyNow.length ? null : quiet ?? Date.now();
        if (quiet && Date.now() - quiet >= (p.auto ? T.night : T.idle)) break;
        await sleep(T.poll);
      }
      if (!mine()) return;
    }
    p.stage = 'count'; p.at = p.when === 'timer' ? Math.max(p.at, Date.now() + T.last) : Date.now() + (p.when === 'idle' ? T.notice : T.soon);
    if (p.when !== 'now') {
      helper('toast', { title: 'Flick', text: [...(p.when === 'idle' ? ['Everything is done.'] : []), SOON[p.action], 'You can cancel in Flick.'].map((x) => translate(x, p.lang).replace(/[^.]$/, '$&.')).join(' ') }).catch(() => {});
      push.tell(SOON[p.action], 'You can cancel in Flick.');
    }
    while (mine() && Date.now() < p.at) await sleep(250);
    if (!mine()) return;
    if (p.when !== 'idle' || !(await check()).length) break;
  }
  if (!mine()) return;
  const linuxOn = await linuxUp().catch(() => true);
  if (p.action !== 'sleep' && linuxOn) {
    p.stage = 'linux';
    while (busy.has('linux')) await sleep(500);
    const [code, text] = await act({ id: 'linux', action: 'off', force: true });
    if (code !== 202) throw new Error(text);
    while (busy.has('linux')) await sleep(500);
    if (errors.has('linux')) throw new Error(errors.get('linux'));
  }
  p.stage = 'go'; if (p.action === 'restart') history.save(); // Windows ends Flick without asking
  if (p.action === 'off' && sched.morning) await armWake(false); // switched off by hand: it must stay off in the morning
  linuxAfterWake = p.action !== 'sleep' && linuxOn;
  log(`pc ${p.action}${DRY ? ' (dry)' : ''}`);
  if (DRY) return sleep(1000);
  // Its own helper process, no time limit: the answer comes only after waking up, and timers that ran out during the sleep must not look like a failure.
  if (p.action === 'sleep') createHelper(log)('sleep', { hibernate: false }, 2 ** 31 - 1).then(() => { log('slept'); if (mine()) plan = null; }, (e) => { log('sleep: ' + e.message); if (mine()) { pcFailed('The PC did not go to sleep: ' + e.message, p); plan = null; } });
  // Never /f and never a delay (a delay implies /f): a program with unsaved work may stop this, and that is right. /g signs in and locks by itself when Windows allows it.
  else await must(SHUTDOWN, p.action === 'off' ? ['/h'] : ['/g', '/t', '0'], 60_000);
  for (let i = 0; mine() && i < 90; i++) await sleep(1000); // counted, not timed: the clock jumps. The wake-up check below ends the plan
  if (mine()) throw new Error(`The PC did not ${DOES[p.action]}. An open app may have blocked it.`);
}
function launch(p) {
  runPlan(p).catch((e) => {
    log('pc plan failed: ' + e.message); if (plan !== p) return;
    pcFailed(e.message, p);
    if (p.action === 'off' && sched.morning) armWake(true).catch(() => {});
    if (linuxAfterWake) { linuxAfterWake = false; act({ id: 'linux', action: 'on' }); }
  }).finally(() => { if (plan === p) plan = null; });
}
async function pcAct({ action, when = 'now', min, force, lang }) {
  if (action === 'cancel') { if (!plan) return [200, 'ok']; if (!['wait', 'timer', 'count'].includes(plan.stage)) return [409, 'Too late to cancel']; log('pc plan cancelled'); if (plan.auto) skipNight = nightOf(new Date(), sched.sleep, sched.wake); plan = null; return [200, 'ok']; }
  if (!Object.hasOwn(DOES, action) || !(['now', 'idle'].includes(when) || (when === 'timer' && ['sleep', 'off'].includes(action) && [30, 60, 90].includes(min)))) return [400, 'No such action'];
  if (when === 'timer' && action === 'off' && !extras.timer) return [409, 'The turn-off timer is switched off under “Extras”'];
  if (plan && !loose()) return [409, 'Already planned. Cancel it first.'];
  if (busy.has('linux')) return [409, 'Wait, Linux is still switching'];
  const was = plan, p = plan = { action, when, min, lang, stage: 'wait', at: null, why: [] }; // taken before any await, so two clicks cannot both pass
  pcError = null;
  if (when === 'now' && force !== true) {
    const r = await running();
    if (r.length) { if (plan === p) { plan = was && { ...was }; if (plan) launch(plan); } return [409, /* refused: what was planned before goes on */ `Running now: ${r.join(', ')}. Tap again to continue anyway.`]; }
  }
  if (plan !== p) return [200, 'ok'];
  log(`pc plan ${action} ${when}`);
  launch(p);
  return [202, 'ok'];
}
// Timers stand still while the PC sleeps, so a jump of the clock means it has just woken up.
let beat = Date.now();
setInterval(() => {
  const gap = Date.now() - beat; beat = Date.now();
  if (gap < (plan?.stage === 'go' ? 12_000 : 45_000)) return; // a short nap counts too when we asked for it
  log(`woke up after ${Math.round(gap / 1000)} s`);
  plan = null; pcError = null;
  if (sched.morning) armWake(true).catch((e) => log('wake task: ' + e.message)); // "Turn off" took it away
  if (linuxAfterWake) { linuxAfterWake = false; act({ id: 'linux', action: 'on' }); }
}, 5000).unref();

// ---------- schedule ----------
const SCHED = path.join(DATA, 'schedule.json'), TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
let sched = { night: false, morning: false, sleep: '02:00', wake: '07:00', start: '', lang: 'en' }; // start: what the morning turns on, "linux", the id of a mode or nothing
try { sched = { ...sched, ...JSON.parse(readFileSync(SCHED, 'utf8')) }; } catch { /* never set */ }
let skipNight = null, morningDone = null; // cancelled for this night; the day whose morning is done
const armWake = (on, time = sched.wake) => helper('waketask', { on, time }, 40_000);
if (sched.morning) armWake(true).catch((e) => log('wake task: ' + e.message));
async function schedAct({ night, morning, sleep: from, wake: to, start, lang }) {
  if (typeof night !== 'boolean' || typeof morning !== 'boolean' || !TIME.test(from) || !TIME.test(to)) return [400, 'No such action'];
  if (from === to) return [400, 'Sleep and wake times must differ'];
  if (morning !== sched.morning || (morning && to !== sched.wake)) await armWake(morning, to);
  if (to !== sched.wake || !sched.morning) morningDone = null;
  sched = { night, morning, sleep: from, wake: to, start: start === 'linux' || MODES.some((m) => m.id === start) ? start : '', lang: language(lang) }; skipNight = null;
  writeFileSync(SCHED, JSON.stringify(sched));
  if (plan?.auto && plan.stage === 'wait') plan = null; // starts over with the new times
  log(`schedule ${JSON.stringify(sched)}`); return [200, 'ok'];
}
async function schedTick(now = new Date()) {
  planTick(+now);
  const night = sched.night ? nightOf(now, sched.sleep, sched.wake) : null, day = now.toDateString();
  if (plan?.auto && plan.stage === 'wait' && !night) plan = null;
  if (night && night !== skipNight && !plan && !busy.has('linux')) { log('night begins'); launch(plan = { action: 'sleep', when: 'idle', auto: true, lang: sched.lang, stage: 'wait', at: null, why: [] }); }
  // The PC is awake and nobody is there: start the day. If somebody is there, the choice is theirs.
  if (sched.morning && morningDone !== day && minutesSince(now, sched.wake) < 10) {
    morningDone = day;
    const start = sched.start, linux = start === 'linux'; if (linux ? !LINUX.enabled : !MODES.some((m) => m.id === start)) return;
    if (!linux && extras.plan && plans.list.some((e) => e.time === sched.wake && e.days.includes(now.getDay()))) return; // a mode is set for this very time: two at once would only get in each other's way
    const who = linux && (await linuxUp().catch(() => true)) ? ['Linux'] : await occupied();
    log(`morning: ${who.length ? 'nothing to do, ' + who.join(', ') : 'starting ' + start}`);
    if (!who.length) await (linux ? act({ id: 'linux', action: 'on' }) : modeAct({ action: start }));
  }
}
setInterval(() => schedTick().catch((e) => log('schedule: ' + e.message)), T.tick).unref();

// ---------- extras: what can be switched off as a whole, on the page under "Customize" ----------
const EXTRAS = path.join(DATA, 'extras.json'), extras = { plan: true, history: true, space: true, timer: true };
try { const o = JSON.parse(readFileSync(EXTRAS, 'utf8')); for (const k in extras) if (typeof o?.[k] === 'boolean') extras[k] = o[k]; } catch (e) { if (e.code !== 'ENOENT') log('extras.json: ' + e.message); }
async function extrasAct({ action, value }) {
  if (typeof action !== 'string' || !Object.hasOwn(extras, action) || typeof value !== 'boolean') return [400, 'No such action'];
  writeFileSync(EXTRAS, JSON.stringify({ ...extras, [action]: value })); extras[action] = value;
  if (!extras.plan) due = null; // a turn-off timer that is already running stays: it is on the page and can be cancelled
  log(`extras ${action} ${value}`); return [200, 'ok'];
}

// ---------- modes on a schedule ----------
const PLANS = path.join(DATA, 'plans.json'), MANY = 8;
let plans = { lang: 'en', list: [] }; // list: { id, mode, time, days: 0 is Sunday, done: the day and time that are dealt with }. done is kept in the file: a restart must not start a mode twice
let due = null; // the entry whose time has come: { e, when, at: the end of the countdown, null before the notice, go: too late to cancel, why: it did not start, shown until it is closed }
const slot = (e, at) => `${new Date(at).toDateString()} ${e.time}`; // as the clock shows it: the clock and the time zone can be changed
const isPlan = (e) => isObject(e) && typeof e.id === 'string' && /^[a-z0-9-]{1,32}$/.test(e.id) && MODES.some((m) => m.id === e.mode) && typeof e.time === 'string' && TIME.test(e.time) && Array.isArray(e.days) && e.days.length > 0 && new Set(e.days).size === e.days.length && e.days.every((d) => Number.isInteger(d) && d >= 0 && d <= 6);
const clash = (e, list) => list.some((x) => x.time === e.time && x.days.some((d) => e.days.includes(d)));
try {
  const p = JSON.parse(readFileSync(PLANS, 'utf8')); plans.lang = language(p.lang);
  for (const e of p.list) if (plans.list.length < MANY && isPlan(e) && !plans.list.some((x) => x.id === e.id) && !clash(e, plans.list)) plans.list.push({ id: e.id, mode: e.mode, time: e.time, days: e.days, done: String(e.done) });
} catch (e) { if (e.code !== 'ENOENT') log('plans.json: ' + e.message); }
function keepPlans(list, lang = plans.lang) {
  writeFileSync(PLANS + '.tmp', JSON.stringify({ lang, list })); renameSync(PLANS + '.tmp', PLANS); plans = { lang, list };
  if (due && !list.includes(due.e)) due = null; // changed or removed during the countdown: planTick starts over with the new one
}
const dealt = ({ e, when }) => { e.done = slot(e, when); try { keepPlans(plans.list); } catch (x) { log('plans.json: ' + x.message); } };
async function plansAct({ action, entry, lang }) {
  if (action === 'cancel') {
    if (due?.go && !due.why) return [409, 'Too late to cancel'];
    if (due?.at && !due.why) { log('mode on schedule cancelled'); dealt(due); }
    due = null; return [200, 'ok'];
  }
  const was = isObject(entry) ? plans.list.find((x) => x.id === entry.id) : null, rest = plans.list.filter((x) => x !== was);
  if (action === 'remove' && was) keepPlans(rest);
  else if (action === 'save' && isObject(entry)) { // without an id, or removed on another device meanwhile: a new one
    const e = { id: was?.id ?? 'plan-' + Math.random().toString(36).slice(2, 12), mode: entry.mode, time: entry.time, days: entry.days, done: was?.done ?? '' }, now = Date.now();
    if (!isPlan(e)) return [400, 'No such action'];
    if (rest.length >= MANY) return [400, 'Eight entries is the most.'];
    if (clash(e, rest)) return [400, 'A mode is already set for this time on one of these days'];
    const past = dueAt(e, now - MIN, now); if (past) e.done = slot(e, past); // set for a moment ago: that means the next time
    keepPlans([...rest, e].sort((a, b) => a.time.localeCompare(b.time)), language(lang));
  } else return [400, 'No such action'];
  log(`plans ${JSON.stringify(plans.list)}`); return [200, 'ok'];
}
// What the mode would close although Flick asks before closing it by hand. null: everything is the way the mode wants it already. Services are not looked at, they count as a change.
async function ahead(m) {
  if (modeRun?.id === m.id && modeRun.busy) return null;
  const [w, up, s] = await Promise.all([windows.refresh(), linuxUp(), m.volume === null ? { vol: null } : helper('state')]), is = (id) => (id === 'linux' ? up : w.apps.some((a) => 'win:' + a.id === id && a.on));
  const [on, off] = [m.on, m.off].map((l) => l.filter((id) => LINUX.enabled || id.startsWith('win:')));
  if (s.vol === m.volume && ![...on, ...off].some((id) => id.startsWith('svc:')) && on.every(is) && !off.some(is)) return null;
  return w.apps.filter((a) => a.confirm && a.on && off.includes('win:' + a.id)).map((a) => a.name);
}
// Called by schedTick. At most a minute late: what the PC slept through is not caught up on.
function planTick(now) {
  if (!extras.plan || (due && !due.why)) return;
  const next = plans.list.map((e) => ({ e, when: dueAt(e, now - MIN, now + T.lead + T.tick), at: null, go: false, why: null })).filter((d) => d.when && d.e.done !== slot(d.e, d.when)).sort((a, b) => a.when - b.when)[0];
  if (next) runDue(due = next).catch((e) => { log('mode on schedule: ' + e.message); if (due === next) due = null; dealt(next); });
}
async function runDue(d) {
  const mine = () => due === d, m = () => MODES.find((x) => x.id === d.e.mode);
  const wait = async (at) => { while (mine() && Date.now() < at) { if (at - Date.now() > 2 * MIN) due = null; /* the clock was set back: the time comes once more */ else await sleep(250); } };
  const already = () => { due = null; dealt(d); if (!modeRun?.busy) modeRun = { id: d.e.mode, busy: false, error: null }; }; // nothing to switch, but the page keeps the last chosen mode lit, so it has to be this one
  if (!(await ahead(m()).catch(() => []))) { if (mine()) already(); return; }
  await wait(d.when - T.lead);
  if (mine() && Date.now() - d.when > MIN) due = null; // the PC slept meanwhile
  if (!mine()) return;
  const name = m().name || { play: 'Play', work: 'Work' }[m().id], soon = `Mode “${name}” starts in a minute`;
  d.at = Math.max(d.when, Date.now() + T.lead); // always a whole minute to cancel
  log(`mode on schedule: ${d.e.mode} at ${d.e.time}`);
  helper('toast', { title: 'Flick', text: [soon, 'You can cancel in Flick.'].map((x) => translate(x, plans.lang).replace(/[^.]$/, '$&.')).join(' ') }).catch(() => {});
  push.tell(soon, 'You can cancel in Flick.');
  await wait(d.at);
  if (mine() && Date.now() - d.at > 5000) due = null; // the PC slept during the countdown: planTick knows whether it is too late, and gives a new notice if not
  if (!mine()) return;
  const [open, game] = await Promise.all([ahead(m()).catch(() => ['Windows (could not check)']), playing()]);
  if (mine() && Date.now() - d.at > MIN) due = null;
  if (!mine()) return;
  if (!open) return already();
  d.go = true; dealt(d);
  const now = [...(game ? [game] : []), ...open];
  const [code, text] = now.length ? [409, `Running now: ${now.join(', ')}`] : busy.size || modeRun?.busy || services?.busy() ? [409, 'Something is still switching'] : await modeAct({ action: d.e.mode }).catch((e) => [500, e.message]);
  if (code === 202) { if (mine()) due = null; return; }
  d.why = text.replace('. Tap again to continue anyway.', '').slice(0, 300); log(`mode on schedule: ${d.e.mode} did not start: ${d.why}`);
  push.tell(`Mode “${name}” did not start`, d.why);
}

// ---------- the look: one for all devices ----------
// Only plain data with plain names is taken. What the names mean is up to the page, which cleans what it gets.
const LOOK = path.join(DATA, 'look.json'), NAME = /^[A-Za-z0-9-]{0,40}$/;
const tidy = (v, deep = 5) => typeof v === 'boolean' || Number.isFinite(v) || (typeof v === 'string' ? NAME.test(v) : !!v && typeof v === 'object' && deep > 0 && (Array.isArray(v) ? v.every((x) => tidy(x, deep - 1)) : Object.entries(v).every(([k, x]) => NAME.test(k) && k !== 'constructor' && k !== 'prototype' && tidy(x, deep - 1))));
const isLook = (l) => !!l && typeof l === 'object' && !Array.isArray(l) && tidy(l) && (!Object.hasOwn(l, 'theme') || ['dark', 'light'].includes(l.theme)) && JSON.stringify(l).length <= 6000;
let look = null; // { rev, look }, or null while no device has changed anything
try { const l = JSON.parse(readFileSync(LOOK, 'utf8')); if (Number.isSafeInteger(l?.rev) && isLook(l.look)) look = { rev: l.rev, look: l.look }; else log('look.json: cannot be used'); } catch (e) { if (e.code !== 'ENOENT') log('look.json: ' + e.message); }
async function lookAct({ look: change }) { // a device sends only the parts it has changed, so two devices do not undo each other
  const all = isLook(change) && { ...look?.look, ...change };
  if (!all || !isLook(all)) return [400, 'No such action'];
  const next = { rev: Math.max(Date.now(), (look?.rev ?? 0) + 1), look: all }; // the time: a lost file must not bring an old number back
  writeFileSync(LOOK + '.tmp', JSON.stringify(next)); renameSync(LOOK + '.tmp', LOOK); look = next;
  return [200, JSON.stringify(look)];
}

// ---------- the PC tab ----------
const push = createPush(path.join(DATA, 'push.json'), log, DRY);
if (services) {
  const TOLD = path.join(DATA, 'told.json'); let told = []; try { told = JSON.parse(readFileSync(TOLD, 'utf8')); } catch { /* nothing reported yet */ }
  const watch = createWatch(CFG.services, new Set(told), (ids) => { try { writeFileSync(TOLD, JSON.stringify(ids)); } catch (e) { log('told: ' + e.message); } });
  setInterval(async () => {
    if (!push.count() || services.busy()) return;
    const o = busy.has('linux') ? null : await services.fresh().catch(() => null); // no answer: Linux is off or starting, both normal
    if (!o) return watch.reset();
    for (const m of watch.step(o)) await push.tell(...m);
  }, MIN).unref();
}
// ---------- the last 24 hours, and drives that are almost full ----------
const EVERY = process.env.FLICK_FAST ? { sample: 300, retry: 1000, save: 600, space: 300 } : { sample: MIN, retry: 10 * MIN, save: 10 * MIN, space: 10 * MIN }; // save: rarely, for the sake of the SSD
const history = createHistory(path.join(DATA, 'history.json'), log), meter = cpuMeter(); meter();
let asked = -Infinity;
async function sample() {
  if (!extras.history) return history.clear();
  // An open page and the night watch ask for the temperature anyway. When nobody does, one small question a minute keeps the helper running: that costs less than starting it anew.
  // No temperature: not asked for a while, so that the helper can end and look for the driver again when it starts. A card that never had one is not asked at all.
  const since = performance.now() - Math.max(card.at, asked), wait = card.temp != null ? EVERY.sample / 2 : card.temp === undefined || card.ever ? EVERY.retry : Infinity;
  if (since > wait) { asked = performance.now(); await helper('temp', {}, 40_000).catch(() => { card = { ...card, temp: undefined }; }); }
  if (extras.history) history.add({ temp: performance.now() - card.at < EVERY.sample ? card.temp : null, cpu: meter(), mem: Math.round((1 - os.freemem() / os.totalmem()) * 100) });
}
setInterval(() => sample().catch((e) => log('history: ' + e.message)), EVERY.sample).unref();
setInterval(history.save, EVERY.save).unref();
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGBREAK']) process.on(s, () => { history.save(); process.exit(); });

const SPACE = path.join(DATA, 'space.json'); let low = {}; // drive -> the level that was reported
try { const o = JSON.parse(readFileSync(SPACE, 'utf8')); if (isObject(o)) low = o; } catch (e) { if (e.code !== 'ENOENT') log('space.json: ' + e.message); }
async function lookSpace() {
  if (!extras.space || !push.count()) return; // nobody to tell yet: whoever turns notifications on later still hears of it
  for (const d of await disks(CFG.disks)) {
    const was = [1, 2].includes(low[d.name]) ? low[d.name] : 0, now = d.total ? spaceLevel(d, was) : was; if (now === was) continue;
    if (now > was && !(await push.tell(`Drive ${d.name}: ${Math.round(d.free / 1024 ** 3)} GB left`, now === 2 ? 'It is almost full. Free up some space soon.' : 'Space is running low.'))) continue; // no device could be reached, so once more at the next look
    low[d.name] = now; writeFileSync(SPACE + '.tmp', JSON.stringify(low)); renameSync(SPACE + '.tmp', SPACE);
  }
}
const spaceTick = () => lookSpace().catch((e) => log('space: ' + e.message));
setTimeout(spaceTick, EVERY.sample).unref(); setInterval(spaceTick, EVERY.space).unref();

const cpu = cpuMeter(), media = { 'Spotify.exe': 'Spotify', MSEdge: 'Edge', Chrome: 'Chrome' };
const READY = path.join(DATA, 'wake-ready'); // the file exists once the phone is set up to wake this PC
let known = null; // a slow player must not make the page think that the PC is off
async function pcView(here, local) { // here: without Tailscale, so nobody's login is known; local: at the PC, either way
  const state = helper('state').then((r) => (known = r), () => (known = null));
  const [s, d, linux] = await Promise.all([Promise.race([state, sleep(3000).then(() => known)]), disks(CFG.disks), linuxView()]);
  return {
    now: Date.now(), cpu: cpu(), gpu: s?.gpu ?? null, disks: d, sound: s && s.vol !== null ? { vol: s.vol, muted: s.muted } : null, game: s?.game ? String(s.game) : null,
    media: s?.media ? { ...s.media, app: Object.hasOwn(media, s.media.app) ? media[s.media.app] : s.media.app.replace(/\.exe$/i, '').split(/[!_]/)[0] } : null, plan, error: Date.now() - pcErrorAt < 600_000 ? pcError : null, wake: existsSync(READY), sched,
    linux, services: !!services && !!linux, modes: MODES, mode: modeRun, steam: !!STEAM, phone: { wake: !!(ADDRESS && WAKE.mac), send: !!ADDRESS }, dry: DRY, here, add: local, look, extras, plans: plans.list, due: due?.at ? { mode: due.e.mode, at: due.at, why: due.why } : null, local: `http://localhost:${PORT}`,
  };
}
// A mode turns some things on and others off: Linux, programs, services. What it does not name stays as it is.
let modeRun = null; // the last mode that was chosen: { id, busy: not everything has switched yet, error }. The page keeps it lit while something it turned on is on
async function modeAct({ action, force }) {
  const m = MODES.find((x) => x.id === action); if (!m) return [400, 'No such action'];
  if (plan && !loose()) return [409, 'The PC is just turning off'];
  const ids = (l, pre) => l.filter((id) => id.startsWith(pre)), linux = !LINUX.enabled ? null : m.off.includes('linux') ? 'off' : m.on.some((id) => !id.startsWith('win:')) ? 'on' : null; // a service needs Linux
  const inside = !LINUX.enabled || linux === 'off' ? [] : ['off', 'on'].flatMap((action) => ids(m[action], 'svc:').map((id) => ({ id, action })));
  const stops = inside.filter((x) => x.action === 'off').map((x) => x.id.slice(4)), cut = stops.length && force !== true && (await linuxUp().catch(() => true)) ? await services.running(stops) : [];
  if (cut.length) return [409, `Running now: ${cut.join(', ')}. Tap again to continue anyway.`];
  const turns = linux && (await linuxUp().catch(() => null)) !== (linux === 'on');
  if (turns) { const r = await act({ id: 'linux', action: linux, force }); if (r[0] !== 202) return r; }
  const mine = modeRun = { id: m.id, busy: true, error: null }, held = (id) => (id.startsWith('svc:') ? services.busy(id.slice(4)) : busy.has(id));
  // One thing. If it is still switching from the mode before, its turn comes after that, unless another mode is chosen meanwhile. Ends when it has switched.
  const go = async ({ id, action }) => {
    for (let waited = false; modeRun === mine; waited = true) {
      const now = waited && action === 'off' && id.startsWith('svc:') ? await services.running([id.slice(4)]) : []; // the answer from before the wait is out of date
      const [code, text] = now.length ? [409, `Running now: ${now.join(', ')}. Tap again to continue anyway.`] : await act({ id, action });
      if (code === 202) { while (held(id)) await sleep(250); return; }
      if (!text.startsWith('Wait')) { log(`mode ${m.id}: ${id} ${action}: ${text}`); mine.error = text; setTimeout(() => { mine.error = null; }, 10 * MIN).unref(); return; }
      await sleep(500);
    }
  };
  const keep = (id) => appById.get(id.slice(4))?.keepDuringGame, game = ids(m.off, 'win:').some(keep) ? await steamGame().catch(() => 'unknown') : null;
  const programs = [...ids(m.off, 'win:').filter((id) => !(game && keep(id))).map((id) => ({ id, action: 'off' })), ...ids(m.on, 'win:').map((id) => ({ id, action: 'on' }))];
  if (m.volume !== null) helper('volume', { value: m.volume }).catch((e) => log('mode volume: ' + e.message));
  const rest = async () => {
    while (busy.has('linux')) await sleep(500);
    if (turns && errors.has('linux')) return; // the Linux block shows it
    if (turns && inside.length) for (const end = Date.now() + 2 * MIN; Date.now() < end && modeRun === mine; await sleep(1000)) if ((await services.fresh().catch(() => null))?.groups.every((g) => g.state !== 'wait')) break; // Docker starts later than Linux
    for (const x of inside) if (x.action === 'on' || (await linuxUp().catch(() => true))) await go(x);
  };
  Promise.all([...programs.map(go), rest()]).catch((e) => { log('mode: ' + e.message); mine.error = e.message.slice(0, 300); }).finally(() => { mine.busy = false; });
  return [202, 'ok'];
}
// "Modes" and "Programs" on the page. Any device may change them, but adding a program gives everybody with access a button for it, so that is possible only on the PC itself, and only from the Start menu list.
let offered = null; // the last list, by key: the page sends a key, never a path
const slug = (name) => { const base = name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26).replace(/-+$/, '') || 'app'; for (let n = 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!appById.has(id)) return id; } };
const HERE_ONLY = [403, 'Programs can be added only on the PC itself'];
async function setupAct({ action, key, app, ...b }, here, local) {
  // A mode can only switch what has a switch already, so any device may change it. The whole mode comes, change() checks it.
  if (action === 'mode' && isObject(b.mode)) {
    const { id = 'mode-' + Date.now().toString(36), ...m } = b.mode; // never used twice: the schedule and the colours know a mode by its id
    use(change((c) => { const l = (c.modes ??= []), i = l.findIndex((x) => x.id === id); if (i < 0) l.push({ id, ...m }); else l[i] = { id, ...m }; }));
    return [200, id];
  }
  if (action === 'mode-remove' && MODES.some((m) => m.id === app)) { use(change((c) => { c.modes = c.modes.filter((m) => m.id !== app); })); if (plans.list.some((e) => e.mode === app)) keepPlans(plans.list.filter((e) => e.mode !== app)); return [200, 'ok']; }
  if (!local && ['list', 'add'].includes(action)) return HERE_ONLY;
  if (action === 'list') {
    const { programs } = await once('programs', {}, 60_000), have = new Set(APPS.flatMap((a) => a.processes.map((p) => p.toLowerCase())));
    offered = new Map();
    for (const p of programs) {
      const a = { id: 'x', name: p.name.slice(0, 60), processes: [p.proc], exe: p.exe, ...(p.line && { args: splitLine(p.line) }), ...(p.run && { autostart: { run: p.run } }) };
      if (!have.has(p.proc.toLowerCase()) && check({ apps: [a] }).config) offered.set(String(offered.size + 1), a);
    }
    return [200, JSON.stringify([...offered].map(([k, a]) => ({ key: k, name: a.name, exe: a.exe })).sort((a, b) => a.name.localeCompare(b.name)))];
  }
  if (action === 'add') {
    const a = offered?.get(key); if (!a) return [400, 'No such action'];
    offered.delete(key); use(change((c) => { (c.apps ??= []).push({ ...a, id: slug(a.name) }); }));
  } else if (action === 'edit' && appById.has(app)) {
    use(change((c) => { const a = c.apps.find((x) => x.id === app); a.name = String(b.name ?? '').trim(); a.confirm = b.confirm; a.keepDuringGame = b.keep; }));
  } else if (action === 'remove' && appById.has(app)) {
    use(change((c) => { c.apps = c.apps.filter((x) => x.id !== app); for (const m of c.modes ?? []) for (const k of ['on', 'off']) if (m[k]) m[k] = m[k].filter((x) => x !== 'win:' + app); }));
    rmSync(path.join(ICONS, app + '.png'), { force: true }); letters.delete(app); errors.delete('win:' + app);
  } else return [400, 'No such action'];
  log(`setup ${action} ${app ?? ''}`); await windows.refresh().catch(() => {}); return [200, 'ok'];
}
// What setup.mjs must put back when Flick is removed: the first value it found, never a later one.
const RESTORE = path.join(DATA, 'restore.json');
function remember(key, value) {
  let all = {}; try { all = JSON.parse(readFileSync(RESTORE, 'utf8')); } catch { /* nothing changed yet */ }
  if (all.autostart?.[key]) return;
  writeFileSync(RESTORE, JSON.stringify({ ...all, autostart: { ...all.autostart, [key]: value } }, null, 2));
}
// Quick things: the answer comes when it is done.
const quick = {
  linuxmem: async ({ action, name, force }) => (!LINUX.enabled ? [404, 'not found'] : action === 'free' ? linuxMem.free().then((r) => { windows.refresh().catch(() => {}); return r; }) : action === 'restart' && typeof name === 'string' ? linuxMem.restart(name, force) : [400, 'No such action']),
  pc: pcAct, mode: modeAct, schedule: schedAct, setup: setupAct, look: lookAct, extras: extrasAct, plans: plansAct,
  async sound({ action, value }) {
    if (action === 'volume' && Number.isInteger(value) && value >= 0 && value <= 100) await helper('volume', { value });
    else if (action === 'mute' && typeof value === 'boolean') await helper('mute', { value });
    else return [400, 'No such action'];
    return [200, 'ok'];
  },
  async media({ action }) { if (!['toggle', 'next', 'prev'].includes(action)) return [400, 'No such action']; await helper('media', { value: action }); return [200, 'ok']; },
  async game({ action }) { const g = (await library()).find((x) => x.id === action); if (!g) return [400, 'No such game']; log('game ' + g.id); await helper('open', { url: `steam://rungameid/${g.id}` }); return [200, 'ok']; },
  // Only through Tailscale, where the login of the person is known. On the PC itself any program could ask.
  async login({ action }, here) { return !services || !LINUX.enabled ? [404, 'No such service'] : here ? [403, 'Logins are shown only at the Tailscale address of Flick'] : services.login(action); },
  async link({ url }) {
    let u; try { u = new URL(url); } catch { return [400, "That doesn't look like a link"]; }
    if (!['http:', 'https:'].includes(u.protocol)) return [400, 'Only http and https links can be opened'];
    await helper('open', { url: u.href }); return [200, 'ok'];
  },
  async clip({ text }) {
    if (typeof text !== 'string' || !text.trim() || text.length > 50_000) return [400, 'The text is empty or too long'];
    await helper('clip', { text }); return [200, 'ok'];
  },
  async auto({ action, value }) {
    const a = appById.get(action); if (!a || !(a.run || a.store) || typeof value !== 'boolean') return [400, 'No such action'];
    const was = (await autostart())[a.id], what = { run: a.run, store: a.store, task: a.task };
    if (typeof was === 'boolean' && !DRY) remember(a.id, { name: a.name, ...what, value: was });
    log(`autostart ${a.id} ${value}`); await helper('setautostart', { ...what, value }); return [200, 'ok'];
  },
  async wake({ action, value }) {
    if (action !== 'ready' || typeof value !== 'boolean') return [400, 'No such action'];
    if (value) writeFileSync(READY, ''); else rmSync(READY, { force: true });
    return [200, 'ok'];
  },
  async push({ action, sub }) {
    if (action === 'on') return (await push.add(sub)) ? [200, 'ok'] : [400, 'The browser gave an unknown notification address'];
    if (action === 'off') { push.remove(sub?.endpoint); return [200, 'ok']; }
    if (action === 'has') return [200, push.has(sub?.endpoint, sub?.lang) ? 'yes' : 'no'];
    return [400, 'No such action'];
  },
};
// For the Android app HTTP Shortcuts: a button that wakes this PC from home Wi-Fi (its id is what the page's button opens), and "To PC" (text) and "File to PC" for the phone's Share menu.
// Those two are needed because Chrome quietly installs Flick as a plain shortcut when it cannot build a real app, and then Android ignores share_target.
// The phone sends them through Tailscale like any page, so the gate sees the phone owner's login here too.
const ID = { group: 'cea33c3e-69d9-427a-baf6-a8a499cd9c4e', wake: '3e495c6a-8cc5-437a-9c44-6829eb8f4d18', text: '46e72bac-01c5-469d-9f46-c6c169f74620', file: 'd071a2c4-a358-4951-8ac7-fe2bcbdd6005', shared: 'a644f655-3bc6-440c-86ed-a7212666da26' };
function wakeFile(lang) {
  const say = (s) => translate(s, lang);
  return JSON.stringify({ version: 90, compatibilityVersion: 90, categories: [{ id: ID.group, name: 'Flick', shortcuts: [
    ...(WAKE.mac ? [{ id: ID.wake, name: say('Wake PC'), executionType: 'wol', iconName: 'flat_color_rocket', wolMacAddress: WAKE.mac, wolPort: 9, wolBroadcastAddress: WAKE.broadcast, launcherShortcut: true, quickSettingsTileShortcut: true }] : []),
    { id: ID.text, name: say('To PC'), executionType: 'browser', iconName: 'flat_color_computer', url: `https://${ADDRESS}/?text={{${ID.shared}}}` },
    { id: ID.file, name: say('File to PC'), executionType: 'app', iconName: 'flat_color_upload', method: 'POST', url: `https://${ADDRESS}/api/file?lang=${language(lang)}`, timeout: 60_000, runInForegroundService: true,
      headers: [{ key: 'X-Control', value: '1' }, { key: 'Origin', value: `https://${ADDRESS}` }], requestBodyType: 'form_data', parameters: [{ key: 'file', type: 'file', fileUploadOptions: { fileUploadType: 'file_picker_multi' } }], responseHandling: { uiType: 'toast', successOutput: 'response', failureOutput: 'detailed' } }] }],
  variables: [{ id: ID.shared, key: 'flick_text', type: 'text', title: say('Send to the PC'), urlEncode: true, isShareText: true, isMultiline: true }] });
}

// ---------- files from the phone ----------
let incoming = 0; // keeps "when everything is done" and the night sleep waiting
try { for (const f of readdirSync(FILES)) if (PART.test(f)) rmSync(path.join(FILES, f), { force: true }); } catch (e) { log('filesDir: ' + e.message); } // left by a restart in the middle
async function takeFiles(req, res, lang) {
  const say = (s) => translate(s, lang), full = 'Not enough space on the PC';
  incoming++; req.setTimeout(120_000); // the phone went away: Node closes the connection
  try {
    const d = await statfs(FILES);
    if (Number(req.headers['content-length']) > d.bavail * d.bsize - 1e9) { req.resume(); return send(res, 507, say(full)); }
    const names = await receive(req, req.headers['content-type'], FILES);
    if (!names.length) return send(res, 400, say('The file did not arrive'));
    const text = say(names.length === 1 ? `Saved on the PC: ${names[0]}` : `Files saved on the PC: ${names.length}`);
    log(`files ${names.length}`); helper('toast', { title: 'Flick', text }).catch(() => {});
    send(res, 200, text);
  } catch (e) {
    log('files: ' + e.message); req.resume();
    if (!res.destroyed) send(res, 500, say(e.code === 'ENOSPC' ? full : e.code === 'ENOENT' ? 'The folder for files from config.json does not exist on the PC' : e.message.slice(0, 300)));
  } finally { incoming--; req.setTimeout(0); }
}

// ---------- http ----------
const ORIGINS = new Set([`http://localhost:${PORT}`, `http://127.0.0.1:${PORT}`, ...(ADDRESS ? [`https://${ADDRESS}`] : [])]);
// share_target: Android offers Flick in its Share menu. The page only shows what came and waits for a tap, because any website can open this address too.
const MANIFEST = JSON.stringify({ id: '/', name: 'Flick', short_name: 'Flick', start_url: '/', scope: '/', share_target: { action: '/', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } }, display: 'standalone', background_color: '#101113', theme_color: '#101113', icons: [{ src: '/icons/flick.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }] });
const JS = 'text/javascript; charset=utf-8';
const PAGES = { '/sw.js': ['sw.js', JS], '/i18n.mjs': ['i18n.mjs', JS], '/icons/flick.png': ['icons/flick.png', 'image/png'], '/icons/tab.png': ['icons/tab.png', 'image/png'], ...Object.fromEntries(['golos-cyrillic', 'golos-latin', 'unbounded-cyrillic', 'unbounded-latin'].map((f) => [`/fonts/${f}.woff2`, [`fonts/${f}.woff2`, 'font/woff2']])) };
function send(res, code, body, type = 'text/plain; charset=utf-8', extra) {
  res.writeHead(code, {
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store',
    'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",
    'Content-Type': type, ...extra,
  });
  res.end(body);
}
const json = (res, v) => send(res, 200, JSON.stringify(v), 'application/json');
async function body(req) {
  let s = ''; req.setEncoding('utf8'); // a letter may be split between two pieces
  for await (const c of req) { s += c; if (s.length > 200_000) throw new Error('too large'); }
  return JSON.parse(s);
}
const server = http.createServer({ maxHeaderSize: 512 * 1024, requestTimeout: 0 }, async (req, res) => { // shared text comes in the address, a big file takes longer than 5 minutes
  try {
    const no = gate(req.headers);
    if (no) { req.resume(); return send(res, 403, no); }
    const u = new URL(req.url, 'http://x'), p = u.pathname;
    if (req.method === 'POST' && (p === '/api/file' || p === '/api/action')) {
      // Any website open on this PC can reach localhost: only our own page may act.
      if (!ORIGINS.has(req.headers.origin) || req.headers['x-control'] !== '1') return send(res, 403, 'forbidden');
      if (p === '/api/file') return await takeFiles(req, res, u.searchParams.get('lang'));
      if (req.headers['content-type'] !== 'application/json') return send(res, 403, 'forbidden');
      const b = await body(req).catch(() => null);
      if (!b || typeof b !== 'object') return send(res, 400, 'bad request');
      if (Object.hasOwn(quick, b.id)) return send(res, ...(await quick[b.id](b, isHere(req.headers), atPc(req.headers)).catch((e) => { log(`failed ${b.id}: ${e.message}`); return [500, e.message.slice(0, 300)]; })));
      return send(res, ...(await act(b)));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
    if (p === '/') return send(res, 200, (await readFile(path.join(APP, 'index.html'), 'utf8')).replace('data-lang="auto"', `data-lang="${CFG.language}"`), 'text/html; charset=utf-8');
    if (Object.hasOwn(PAGES, p)) return send(res, 200, await readFile(path.join(APP, PAGES[p][0])), PAGES[p][1], PAGES[p][1] === JS ? {} : { 'Cache-Control': 'max-age=86400' });
    if (p === '/manifest.webmanifest') return send(res, 200, MANIFEST, 'application/manifest+json');
    if (p.startsWith('/icons/app/')) {
      const a = appById.get(p.slice(11)); if (!a) return send(res, 404, 'not found');
      return send(res, 200, ...(await icon(a)), { 'Cache-Control': 'max-age=86400' });
    }
    if (/^\/games\/\d+\.jpg$/.test(p)) {
      const id = p.slice(7, -4), l = STEAM ? await Promise.resolve().then(library).catch(() => []) : [], jpg = l.some((g) => g.id === id) ? await cover(STEAM, id) : null;
      return jpg ? send(res, 200, jpg, 'image/jpeg', { 'Cache-Control': 'max-age=604800' }) : send(res, 404, 'not found');
    }
    if (p === '/wake.json' && ADDRESS) return send(res, 200, wakeFile(u.searchParams.get('lang')), 'application/json');
    if (p === '/api/pc') return json(res, await pcView(isHere(req.headers), atPc(req.headers)));
    if (p === '/api/history') return extras.history ? json(res, history.view()) : send(res, 404, 'not found');
    if (p === '/api/push-key') return send(res, 200, push.pub);
    if (p === '/api/windows') return json(res, await windowsView());
    if (p === '/api/services') return json(res, await servicesView());
    if (p === '/api/linux') return LINUX.enabled ? linuxMem.look().then((v) => json(res, v), (e) => send(res, 409, e.message.slice(0, 300))) : send(res, 404, 'not found');
    if (p === '/api/log') return services ? send(res, ...(await services.logs(u.searchParams.get('kind'), u.searchParams.get('name')).catch((e) => [409, e.message]))) : send(res, 404, 'not found');
    if (p === '/healthz') return send(res, 200, 'flick');
    send(res, 404, 'not found');
  } catch (e) {
    log(e.stack);
    if (!res.headersSent) send(res, 500, String(e.message).slice(0, 300));
  }
});
function taken(port) { return (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${port} is in use. Flick may be running already; otherwise change "port" in config.json.` : e.message); if (e.code !== 'EADDRINUSE') log('listen: ' + e.message); process.exit(1); }; }
server.on('error', taken(PORT));
process.on('uncaughtException', (e) => { log('crash: ' + e.stack); process.exit(1); }); // the task starts it again within a minute
server.listen(PORT, '127.0.0.1', () => { log(`listening on ${PORT}${DRY ? ', dry run' : ''}`); console.log(`Flick is running: http://localhost:${PORT}`); });

// config.json cannot be used, so nothing may be controlled and nobody from outside may come in. The reasons are shown on this PC only.
async function broken(why) {
  const text = `Flick cannot start, config.json needs a fix:\n\n${why.map((w) => '- ' + w).join('\n')}\n\nThen run: node setup.mjs restart\n`;
  console.error(text); for (const w of why) log('config: ' + w);
  let port = DEFAULTS.port; try { port = Number(/"port"\s*:\s*(\d{4,5})\b/.exec(readFileSync(loaded.file, 'utf8'))?.[1]) || port; } catch { /* no file */ }
  const inside = createGate({ port, address: '', allowedLogins: [] });
  await new Promise(() => http.createServer((req, res) => (inside(req.headers) ? send(res, 503, 'Flick is not set up correctly. Open it on the PC itself to see why.') : send(res, 500, text))).on('error', taken(port)).listen(Math.min(port, 65535), '127.0.0.1'));
}
