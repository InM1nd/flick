// What Flick knows about the PC itself: the PowerShell helper (sound, music, graphics card, autostart), processor, disks and Steam games.
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { readFile, readdir, statfs } from 'node:fs/promises';
import { PS, script, tool } from './win.mjs';

export function createHelper(log) {
  let p = null, n = 0, idle = null; const waiting = new Map();
  const stop = (why, from = p) => { if (from !== p || !p) return; const old = p; p = null; clearTimeout(idle); for (const w of waiting.values()) w.no(new Error(why)); waiting.clear(); old.stdin.destroy(); old.kill(); };
  function launch() {
    const me = p = spawn(...tool(PS, script('helper.ps1')), { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    me.stdin.on('error', () => {});
    me.stdout.setEncoding('utf8').on('data', (c) => {
      buf += c;
      for (let i; (i = buf.indexOf('\n')) >= 0; buf = buf.slice(i + 1)) {
        let r; try { r = JSON.parse(buf.slice(0, i)); } catch { continue; }
        const w = waiting.get(r.n); if (!w) continue;
        waiting.delete(r.n); r.ok ? w.ok(r) : w.no(new Error(r.error));
      }
    });
    me.on('error', (e) => { log('helper: ' + e.message); stop('Windows did not answer', me); }).on('exit', () => stop('Windows did not answer', me));
  }
  const ask = (cmd, more = {}, timeout = 15_000) => {
    if (!p) launch();
    clearTimeout(idle); idle = setTimeout(() => (waiting.size ? idle.refresh() : stop('idle')), 180_000); idle.unref();
    const id = ++n, me = p;
    return new Promise((ok, no) => {
      const t = setTimeout(() => { if (waiting.has(id)) stop('Windows did not answer in time', me); }, timeout);
      waiting.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } });
      me.stdin.write(JSON.stringify({ n: id, cmd, ...more }) + '\n');
    });
  };
  return Object.assign(ask, { end: () => stop('idle') });
}

// The night that `now` belongs to, named after the day it began; null outside the window. Times are "HH:MM", the window may cross midnight.
const mins = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
export function nightOf(now, from, to) {
  const at = now.getHours() * 60 + now.getMinutes(), pos = (at - mins(from) + 1440) % 1440;
  if (pos >= (mins(to) - mins(from) + 1440) % 1440) return null;
  const d = new Date(now); if (at < mins(from)) d.setDate(d.getDate() - 1); // after midnight
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}
// The moment after `from` and up to `to` when an entry { time, days } is due; undefined if there is none. A time that the clock skips or shows twice (summer time) is one moment, too.
export const dueAt = ({ time, days }, from, to) => [from, to].map((d) => new Date(d).setHours(...time.split(':').map(Number), 0, 0)).find((at) => at > from && at <= to && days.includes(new Date(at).getDay()));
export const minutesSince = (now, time) => (now.getHours() * 60 + now.getMinutes() - mins(time) + 1440) % 1440;

export const cpuMeter = (last = null) => () => { // load since the previous call; everybody who asks has a meter of their own
  const t = os.cpus().reduce((a, c) => { const s = Object.values(c.times).reduce((x, y) => x + y, 0); return { idle: a.idle + c.times.idle, all: a.all + s }; }, { idle: 0, all: 0 });
  const was = last; last = t;
  return was && t.all > was.all ? Math.round((1 - (t.idle - was.idle) / (t.all - was.all)) * 100) : null;
};
const FEW = .12; // a drive with less than this part of it free is low on space, on the page and for the notification
export const disks = async (names) => (await Promise.all(names.map((d) => statfs(d + ':\\').then((s) => ({ name: d, total: s.blocks * s.bsize, free: s.bavail * s.bsize, few: s.bavail / s.blocks < FEW }), () => null)))).filter(Boolean);
// 2: almost full, 1: low, 0: enough. It goes down only when there is clearly more space again, so a drive that stands at a limit is not reported over and over.
export function spaceLevel({ free, total }, was = 0) {
  const part = free / total;
  return Math.max(part < .05 ? 2 : part < FEW ? 1 : 0, part < .07 ? was : part < .15 ? Math.min(was, 1) : 0);
}

// Steam keeps a small text file per installed game.
const NOT_GAMES = new Set(['228980', '431960', '250820', '365670']); // redistributables, Wallpaper Engine, SteamVR, Blender
export const field = (s, k) => new RegExp(`"${k}"\\s+"((?:[^"\\\\]|\\\\.)*)"`, 'i').exec(s)?.[1].replace(/\\(.)/g, '$1') ?? '';
export async function games(steam) {
  if (!steam) return [];
  const libs = [...(await readFile(path.join(steam, 'steamapps', 'libraryfolders.vdf'), 'utf8')).matchAll(/"path"\s+"((?:[^"\\]|\\.)*)"/g)].map((m) => m[1].replace(/\\(.)/g, '$1'));
  const all = await Promise.all(libs.map(async (l) => {
    const dir = path.join(l, 'steamapps'), names = (await readdir(dir).catch(() => [])).filter((f) => /^appmanifest_\d+\.acf$/.test(f));
    return Promise.all(names.map((f) => readFile(path.join(dir, f), 'utf8').then((s) => ({ id: field(s, 'appid'), name: field(s, 'name'), size: Number(field(s, 'SizeOnDisk')) || 0, played: Number(field(s, 'LastPlayed')) || 0, ready: (Number(field(s, 'StateFlags')) & 4) > 0 }), () => null)));
  }));
  return all.flat().filter((g) => g && /^\d+$/.test(g.id) && g.ready && !NOT_GAMES.has(g.id)).sort((a, b) => b.played - a.played).map(({ id, name, size }) => ({ id, name, size }));
}
export async function cover(steam, id) {
  const dir = path.join(steam, 'appcache', 'librarycache', id);
  const files = await readdir(dir, { recursive: true }).catch(() => []);
  const f = [/^library_(capsule|600x900)(_[a-z]+)?\.jpg$/, /^(library_)?header(_[a-z]+)?\.jpg$/].map((re) => files.find((x) => re.test(path.basename(x)))).find(Boolean);
  return f ? readFile(path.join(dir, f)) : null;
}
