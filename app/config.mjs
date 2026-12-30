// Reads config.json, checks every value and says in plain words what is wrong. Everything personal lives there.
// The values later reach PowerShell and WSL only as data (JSON on stdin or a separate argument), never as part of a command text.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const HOME = process.env.FLICK_HOME || path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const DATA = path.join(HOME, 'data');
export const FILE = path.join(HOME, 'config.json');

export const DEFAULTS = {
  port: 8450, address: '', allowedLogins: [], language: 'auto', filesDir: '', disks: ['C'], steam: '', apps: [], modes: [],
  wake: { mac: '', broadcast: '' }, linux: { enabled: 'auto', distro: '', beforeStop: [] }, services: [], dryRun: false,
};

// Closing one of these would take down Windows, the way in, or Flick itself.
const PROTECTED = new Set(('system registry idle smss csrss wininit winlogon services lsass lsaiso svchost fontdrvhost dwm explorer sihost taskhostw ctfmon conhost runtimebroker searchhost startmenuexperiencehost '
  + 'shellexperiencehost logonui spoolsv msmpeng securityhealthservice node powershell pwsh cmd wsl wslservice wslhost wslrelay vmmem vmmemwsl vmcompute vmwp tailscaled tailscale-ipn').split(' '));
const VARS = ['LOCALAPPDATA', 'APPDATA', 'USERPROFILE', 'PROGRAMFILES', 'PROGRAMFILES(X86)', 'PROGRAMDATA', 'SYSTEMDRIVE'];
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;
const TWICE = 'In JSON every backslash is written twice: "C:\\\\Games\\\\Steam"';
export const SERVICE_ICONS = ['box', 'server', 'database', 'film', 'tv', 'music', 'globe', 'bot', 'brain', 'case', 'game', 'home', 'cloud', 'download', 'key', 'code'];
export const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

export function check(raw, env = process.env, win = process.platform === 'win32') {
  const errors = [], warnings = [], bad = (at, why) => { errors.push(`${at}: ${why}`); };
  const show = (v) => { const s = JSON.stringify(v) ?? 'nothing'; return s.length > 80 ? s.slice(0, 80) + '…' : s; };
  const keys = (o, allowed, at) => { for (const k of Object.keys(o)) if (!allowed.includes(k)) bad(at + k, `unknown setting. Known here: ${allowed.join(', ')}`); };
  const text = (v, at, max, re, why) => (typeof v !== 'string' ? bad(at, `must be text in quotes, got ${show(v)}`) : v.length > max ? bad(at, `is longer than ${max} characters`) : CONTROL.test(v) ? bad(at, `contains a control character. ${TWICE}`) : re && !re.test(v) ? bad(at, `${why}, got ${show(v)}`) : v);
  const bool = (v, at, or = 'true or false') => (typeof v === 'boolean' ? v : bad(at, `must be ${or}, got ${show(v)}`));
  const list = (v, at, max, each) => (!Array.isArray(v) ? bad(at, `must be a list in [ ], got ${show(v)}`) ?? [] : v.length > max ? bad(at, `has more than ${max} entries`) ?? [] : v.map((x, i) => each(x, `${at}[${i}]`)));
  const part = (name) => { const v = raw[name] ?? {}; if (!isObject(v)) { bad(name, `must be a group in { }, got ${show(v)}`); return DEFAULTS[name]; } keys(v, Object.keys(DEFAULTS[name]), name + '.'); return { ...DEFAULTS[name], ...v }; };
  function full(v, at) { // a full Windows path, with %NAME% for the usual folders
    if (text(v, at, 400) === undefined) return;
    let unknown = null;
    const s = v.replace(/%([^%]*)%/g, (all, n) => { const k = n.toUpperCase(), found = VARS.includes(k) && Object.entries(env).find(([e]) => e.toUpperCase() === k)?.[1]; if (!found) unknown = all; return found || all; });
    if (unknown) return bad(at, `does not know ${unknown}. Usable: ${VARS.map((x) => `%${x}%`).join(', ')}`);
    if (!win && path.isAbsolute(s)) return s; // only the tests run outside Windows
    const p = s.replaceAll('/', '\\');
    return /^[A-Za-z]:\\[^:*?"<>|]*$/.test(p) ? path.win32.normalize(p) : bad(at, `must be a full path such as "C:\\\\Folder", without : * ? " < > |, got ${show(v)}. ${TWICE}`);
  }

  if (!isObject(raw)) return { config: null, errors: ['config.json must contain one group in { }'], warnings };
  keys(raw, Object.keys(DEFAULTS), '');
  const v = { ...DEFAULTS, ...raw }, c = {};
  c.port = Number.isInteger(v.port) && v.port >= 1024 && v.port <= 65535 ? v.port : bad('port', `must be a whole number from 1024 to 65535, got ${show(v.port)}`);
  c.address = text(v.address, 'address', 253, /^$|^[a-z0-9-]+(\.[a-z0-9-]+)+\.ts\.net(:\d{1,5})?$/i, 'must be the Tailscale name of this PC without https://, for example "my-pc.example.ts.net"')?.toLowerCase().replace(/:443$/, '');
  c.allowedLogins = list(v.allowedLogins, 'allowedLogins', 50, (x, at) => text(x, at, 254, /^[^\s@,*]+@[^\s@,*]+$/, 'must be a whole Tailscale login such as "you@example.com" or "you@github"')?.toLowerCase());
  c.language = ['auto', 'en', 'ru', 'uk'].includes(v.language) ? v.language : bad('language', `must be "auto", "en", "ru" or "uk", got ${show(v.language)}`);
  c.filesDir = v.filesDir === '' ? path.join(homedir(), 'Downloads') : full(v.filesDir, 'filesDir');
  c.disks = list(v.disks, 'disks', 8, (x, at) => text(x, at, 400, /^[A-Za-z]:?$/, 'must be a drive letter such as "C"')?.[0].toUpperCase());
  c.steam = v.steam === '' ? '' : full(v.steam, 'steam');
  c.dryRun = bool(v.dryRun, 'dryRun');

  const ids = new Set();
  c.apps = list(v.apps, 'apps', 40, (a, at) => {
    if (!isObject(a)) return bad(at, `must be a group in { }, got ${show(a)}`);
    keys(a, ['id', 'name', 'processes', 'exe', 'args', 'quitArgs', 'confirm', 'keepDuringGame', 'autostart'], at + '.');
    const o = {};
    o.id = text(a.id, at + '.id', 32, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be short and use only a-z, 0-9 and -');
    if (o.id && ids.has(o.id)) bad(at + '.id', `"${o.id}" is used twice`); ids.add(o.id);
    o.name = text(a.name, at + '.name', 60, /\S/, 'must not be empty');
    o.processes = list(a.processes, at + '.processes', 12, (p, w) => {
      const s = text(p, w, 100, /^[^\\/:*?"<>|[\]]+$/, 'must be a process name from Task Manager, Details, without a path and without * ? [ ]'); if (!s) return;
      if (/\.exe$/i.test(s)) return bad(w, `write it without .exe: ${show(s.slice(0, -4))}`);
      return PROTECTED.has(s.trim().toLowerCase()) ? bad(w, `"${s}" is a part of Windows or of Flick itself and may not be closed`) : s.trim();
    });
    if (Array.isArray(a.processes) && !a.processes.length) bad(at + '.processes', 'must name at least one process');
    if (typeof a.exe === 'string' && a.exe.startsWith('shell:')) o.exe = text(a.exe, at + '.exe', 300, /^shell:AppsFolder\\[A-Za-z0-9._-]+![A-Za-z0-9._-]+$/, 'must look like "shell:AppsFolder\\\\<package>!<app>" for an app from the Microsoft Store');
    else { o.exe = full(a.exe, at + '.exe'); if (o.exe && !/\.exe$/i.test(o.exe)) o.exe = bad(at + '.exe', `must end with .exe, got ${show(a.exe)}`); }
    const args = (k) => (a[k] === undefined ? [] : list(a[k], `${at}.${k}`, 20, (x, w) => text(x, w, 300)));
    o.args = args('args'); o.quitArgs = args('quitArgs');
    if (o.exe?.startsWith('shell:') && o.args.length + o.quitArgs.length) bad(at + '.args', 'an app from the Microsoft Store takes no arguments here');
    o.confirm = a.confirm === undefined ? false : bool(a.confirm, at + '.confirm');
    o.keepDuringGame = a.keepDuringGame === undefined ? false : bool(a.keepDuringGame, at + '.keepDuringGame');
    if (a.autostart !== undefined) {
      const s = a.autostart, w = at + '.autostart';
      if (!isObject(s)) bad(w, `must be a group in { }, got ${show(s)}`);
      else {
        keys(s, ['run', 'store', 'task'], w + '.');
        if ((s.run === undefined) === (s.store === undefined)) bad(w, 'needs either "run" or "store"');
        if (s.run !== undefined) o.run = text(s.run, w + '.run', 200, /^[^\\*?]+$/, 'must be the exact name from the registry list, without \\ * ?');
        if (s.store !== undefined) o.store = text(s.store, w + '.store', 300, /^[A-Za-z0-9.-]+_[a-z0-9]{13}\\[A-Za-z0-9._-]+$/, 'must look like "<package family name>\\\\<task>"');
        // A star is allowed only at the end of a long name: OneDrive adds an id there. "*" alone would switch off every task in Windows.
        if (s.task !== undefined) o.task = text(s.task, w + '.task', 200, /^[^\\*?[\]]{8,}\*?$/, 'must be the name of a scheduled task, at least 8 characters, with * only at the end');
      }
    }
    return o;
  });
  const w = part('wake');
  c.wake = {
    mac: text(w.mac, 'wake.mac', 17, /^$|^[0-9a-f]{2}([:-][0-9a-f]{2}){5}$/i, 'must look like "00-11-22-33-44-55"')?.toUpperCase().replaceAll('-', ':'),
    broadcast: text(w.broadcast, 'wake.broadcast', 15, /^$|^((25[0-5]|2[0-4]\d|1?\d?\d)(\.(?!$)|$)){4}$/, 'must be the broadcast address of the home network, such as "192.168.1.255"'),
  };
  if (!c.wake.mac !== !c.wake.broadcast) bad('wake', 'needs both "mac" and "broadcast", or neither');
  const l = part('linux');
  c.linux = {
    enabled: l.enabled === 'auto' ? 'auto' : bool(l.enabled, 'linux.enabled', 'true, false or "auto"'), distro: text(l.distro, 'linux.distro', 64, /^$|^[A-Za-z0-9][\w.-]*$/, 'must be a name from "wsl --list"'),
    beforeStop: list(l.beforeStop, 'linux.beforeStop', 10, (x, at) => text(x, at, 1000, /\S/, 'must not be empty')),
  };

  // Names and paths go into a shell in Linux as quoted text. Only "command" is run as it is: it comes from this file and never from the page.
  const sids = new Set(), lids = new Set(), group = (v, at, allowed) => (isObject(v) ? (keys(v, allowed, at + '.'), true) : (bad(at, `must be a group in { }, got ${show(v)}`), false));
  const str = (v, at, max = 200) => (v === undefined ? '' : text(v, at, max)), command = (v, at) => text(v, at, 1000, /\S/, 'must not be empty'), title = (v, at) => text(v, at, 60, /\S/, 'must not be empty');
  const ID = [32, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'must be short and use only a-z, 0-9 and -'], once = (set, v, at) => { if (v && set.has(v)) bad(at, `"${v}" is used twice`); set.add(v); return v; };
  const unit = (v, at, end) => text(v, at, 200, new RegExp(`^[A-Za-z0-9_][A-Za-z0-9_.@:-]*\\.${end}$`), `must be the name of a systemd user unit that ends with .${end}`);
  const link = (v, at) => text(v, at, 500, /^https?:\/\/[^\s"'<>]+$/i, 'must be a whole address that starts with http:// or https://');
  const folder = (v, at) => text(v, at, 400, /^(~\/|\/)[^*?]*$/, 'must be a folder in Linux, such as "~/media"');
  c.services = list(v.services, 'services', 30, (s, at) => {
    if (!group(s, at, ['id', 'name', 'icon', 'what', 'whenOff', 'confirm', 'restartOnly', 'compose', 'units', 'timers', 'labels', 'links', 'logins', 'backup', 'active', 'waiting'])) return;
    const o = { id: once(sids, text(s.id, at + '.id', ...ID), at + '.id'), name: title(s.name, at + '.name'), icon: s.icon === undefined ? 'box' : SERVICE_ICONS.includes(s.icon) ? s.icon : bad(at + '.icon', `must be one of ${SERVICE_ICONS.join(', ')}`), what: str(s.what, at + '.what'), whenOff: str(s.whenOff, at + '.whenOff') };
    for (const k of ['confirm', 'restartOnly']) o[k] = s[k] === undefined ? false : bool(s[k], `${at}.${k}`);
    o.compose = null;
    if (s.compose !== undefined && group(s.compose, at + '.compose', ['dir', 'project', 'last', 'grace'])) {
      const w = at + '.compose', NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/, dir = folder(s.compose.dir, w + '.dir')?.replace(/\/+$/, ''), g = s.compose.grace ?? 10;
      o.compose = { dir, project: text(s.compose.project ?? dir?.split('/').pop().toLowerCase().replace(/[^a-z0-9_-]/g, '') ?? 'x', w + '.project', 100, NAME, 'must be the name from "docker compose ls"'), last: s.compose.last === undefined ? '' : text(s.compose.last, w + '.last', 100, NAME, 'must be the name of a service in the compose file'), grace: Number.isInteger(g) && g >= 0 && g <= 120 ? g : bad(w + '.grace', 'must be a whole number of seconds from 0 to 120') };
    }
    o.units = list(s.units ?? [], at + '.units', 20, (x, w) => group(x, w, ['unit', 'name']) && { unit: unit(x.unit, w + '.unit', 'service'), name: title(x.name ?? x.unit, w + '.name') });
    o.timers = list(s.timers ?? [], at + '.timers', 20, (x, w) => group(x, w, ['unit', 'runs', 'name']) && { unit: unit(x.unit, w + '.unit', 'timer'), runs: unit(x.runs ?? String(x.unit).replace(/\.timer$/, '.service'), w + '.runs', 'service'), name: title(x.name ?? x.unit, w + '.name') });
    if (!s.compose && !s.units?.length && !s.timers?.length) bad(at, 'needs "compose", "units" or "timers"');
    o.labels = {}; if (s.labels !== undefined && group(s.labels, at + '.labels', Object.keys(isObject(s.labels) ? s.labels : {}))) o.labels = Object.fromEntries(Object.entries(s.labels).map(([k, x]) => [k, title(x, `${at}.labels.${k}`)]));
    o.links = list(s.links ?? [], at + '.links', 10, (x, w) => group(x, w, ['name', 'url']) && { name: title(x.name, w + '.name'), url: link(x.url, w + '.url') });
    o.logins = list(s.logins ?? [], at + '.logins', 10, (x, w) => group(x, w, ['id', 'name', 'url', 'token', 'fields']) && {
      id: once(lids, text(x.id, w + '.id', ...ID), w + '.id'), name: title(x.name, w + '.name'), url: link(x.url, w + '.url'), token: x.token === undefined ? false : bool(x.token, w + '.token'),
      fields: list(x.fields ?? [], w + '.fields', 5, (f, z) => group(f, z, ['name', 'command']) && { name: title(f.name, z + '.name'), command: command(f.command, z + '.command') }),
    });
    o.backup = null;
    if (s.backup !== undefined && group(s.backup, at + '.backup', ['files', 'unit', 'staleHours'])) {
      const w = at + '.backup', h = s.backup.staleHours ?? 48;
      o.backup = { files: text(s.backup.files, w + '.files', 400, /^(~\/|\/)([^*?]*\/)?[^/]+$/, 'must look like "~/backups/*.dump", with * only in the last part'), unit: s.backup.unit === undefined ? '' : unit(s.backup.unit, w + '.unit', 'service'), staleHours: Number.isInteger(h) && h > 0 && h <= 9999 ? h : bad(w + '.staleHours', 'must be a whole number of hours') };
    }
    o.active = null;
    if (s.active !== undefined && group(s.active, at + '.active', ['command', 'name', 'notify'])) o.active = { command: command(s.active.command, at + '.active.command'), name: s.active.name === undefined ? null : title(s.active.name, at + '.active.name'), notify: s.active.notify === undefined ? false : bool(s.active.notify, at + '.active.notify') };
    o.waiting = s.waiting === undefined ? '' : command(s.waiting, at + '.waiting');
    return o;
  });
  // Named like the switches on the page. Only "play" and "work" may go without a name: the page has a translated one for them.
  const mids = new Set(), sure = new Set(c.services.filter((s) => s?.restartOnly).map((s) => s.id));
  c.modes = list(v.modes, 'modes', 4, (m, at) => {
    if (!group(m, at, ['id', 'name', 'icon', 'on', 'off', 'volume'])) return;
    const o = { id: once(mids, text(m.id, at + '.id', ...ID), at + '.id') }, seen = new Set();
    o.name = (m.name ?? '') === '' && ['play', 'work'].includes(o.id) ? '' : text(m.name, at + '.name', 24, /\S/, 'must not be empty');
    o.icon = m.icon === undefined ? 'box' : SERVICE_ICONS.includes(m.icon) ? m.icon : bad(at + '.icon', `must be one of ${SERVICE_ICONS.join(', ')}`);
    for (const k of ['on', 'off']) o[k] = list(m[k] ?? [], `${at}.${k}`, 80, (x, w) => {
      if (seen.has(x)) return bad(w, `${show(x)} is there twice`); seen.add(x);
      if (typeof x === 'string' && x.startsWith('svc:') && sure.has(x.slice(4))) return bad(w, `${show(x)} can only be restarted`);
      return x === 'linux' || (typeof x === 'string' && ((x.startsWith('win:') && ids.has(x.slice(4))) || (x.startsWith('svc:') && sids.has(x.slice(4))))) ? x : bad(w, `must be "linux", "win:<id>" from "apps" or "svc:<id>" from "services", got ${show(x)}`);
    });
    if (o.off.includes('linux') && o.on.some((x) => x?.startsWith('svc:'))) bad(at, 'turns Linux off and a service in it on');
    o.volume = m.volume === undefined || m.volume === null ? null : Number.isInteger(m.volume) && m.volume >= 0 && m.volume <= 100 ? m.volume : bad(at + '.volume', 'must be a whole number from 0 to 100');
    return o;
  });
  if (c.services.length && c.linux.enabled === false) warnings.push('services are not shown, because linux.enabled is false.');
  if (c.address && !c.allowedLogins.length) warnings.push('allowedLogins is empty, so only this PC can open Flick. Add your Tailscale login to open it from the phone.');
  if (!c.address && c.allowedLogins.length) warnings.push('address is empty, so only this PC can open Flick.');
  return { config: errors.length ? null : c, errors, warnings };
}

export const load = (file = FILE) => { const { raw, ...r } = read(file); return { file, ...r }; };
// A change made on the page. The file is read again first, so what somebody has just written into it by hand is not lost, and a mistake is never saved.
export function change(fn, file = FILE) {
  const { raw, errors } = read(file); if (errors.length) throw new Error('config.json has a mistake, fix it first: ' + errors[0]);
  fn(raw); const r = check(raw); if (!r.config) throw new Error(r.errors[0]);
  writeFileSync(file + '.tmp', JSON.stringify(raw, null, 2) + '\n'); renameSync(file + '.tmp', file);
  return r.config;
}
function read(file) {
  let s;
  try { const b = readFileSync(file); s = (b[0] === 0xff && b[1] === 0xfe ? b.toString('utf16le') : b.toString('utf8')).replace(/^\ufeff/, ''); }
  catch (e) { return { config: null, missing: e.code === 'ENOENT', errors: [e.code === 'ENOENT' ? `There is no config.json. Create it with: node setup.mjs (looked for ${file})` : `config.json cannot be read: ${e.message}`], warnings: [] }; }
  let raw;
  try { raw = JSON.parse(s); } catch (e) {
    const n = /position (\d+)/.exec(e.message)?.[1], line = n === undefined ? '' : ` near line ${s.slice(0, Number(n)).split('\n').length}`;
    return { config: null, errors: [`config.json is not valid JSON${line}: ${e.message}. ${/(^|[^\\])\\(\\\\)*[^"\\/bfnrtu]/.test(s) ? TWICE : 'Look for a missing or an extra comma, quote or bracket.'}`], warnings: [] };
  }
  return { raw, ...check(raw) };
}
