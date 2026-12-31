// "services" from config.json: Docker Compose projects and systemd user units inside Linux (WSL). Without that list nothing here runs.
// Nothing has to be installed in Linux. Every look and every action is one shell script on stdin of wsl.exe; server.mjs makes sure that it never starts Linux.
import { readFileSync, writeFileSync } from 'node:fs';

export const q = (s) => `'${String(s).replaceAll("'", `'\\''`)}'`;
export const home = (p) => (p.startsWith('~/') ? `"$HOME"/${q(p.slice(2))}` : q(p));
// Runs the commands side by side. Answer: one line each, "<exit code> <stdout> <stderr>" in base64, so no output can be taken for something else.
export const batch = (cmds) => `r() { ( timeout "$2" /bin/sh -c "$3" ) >"$d/$1" 2>"$d/$1e"; echo $? >"$d/$1c"; }
main() {
export XDG_RUNTIME_DIR="\${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"
d=$(mktemp -d) || exit 1
${cmds.map(([c, s = 8], i) => `r ${i} ${s} ${q(c)} &`).join('\n')}
wait
${cmds.map((_, i) => `echo "$(cat "$d/${i}c") $(base64 <"$d/${i}" | tr -d '\\n') $(base64 <"$d/${i}e" | tr -d '\\n')"`).join('\n')}
rm -rf "$d"
}
main </dev/null
`;
export const answers = (out, n) => {
  const text = (b) => Buffer.from(b ?? '', 'base64').toString('utf8'), l = out.split(/\r?\n/).filter((x) => /^\d+ /.test(x)).slice(-n);
  if (l.length !== n) throw new Error('Linux did not answer');
  return l.map((x) => { const [code, o, e] = x.split(' '); return { ok: code === '0', timeout: code === '124', out: text(o), err: text(e).trim() }; });
};

const jsonLines = (s) => s.split('\n').filter(Boolean).flatMap((l) => { try { return [JSON.parse(l)]; } catch { return []; } });
const lines = (s) => s.split('\n').map((l) => l.trim().slice(0, 120)).filter(Boolean).slice(0, 20);
const ts = (v) => (v?.startsWith('@') ? Number(v.slice(1)) * 1000 : null);
export function toBytes(s) {
  const m = /([\d.]+)\s*([KMGT]?)(i?)B/i.exec(s ?? '');
  return m ? Math.round(parseFloat(m[1]) * (m[3] ? 1024 : 1000) ** ' KMGT'.indexOf(m[2].toUpperCase() || ' ')) : null;
}
// A service that keeps dying is "activating" or "active" at any given moment, so ask how often systemd had to bring it back.
// NRestarts only grows until the next manual start, hence the second half: it must have started within the last 5 minutes.
export const looping = (p, now = Date.now()) => Number(p.NRestarts) >= 3 && (p.SubState === 'auto-restart' || now - (ts(p.ExecMainStartTimestamp) ?? 0) < 300_000);
export function groupState(parts) {
  const on = parts.filter((p) => p.state !== 'off').length;
  if (!on) return 'off';
  if (parts.some((p) => p.state === 'bad')) return 'bad';
  if (on < parts.length) return 'partial';
  return parts.some((p) => p.state === 'wait') ? 'wait' : 'on';
}
const unitState = (u) => (!u ? 'off' : u.looping ? 'bad' : u.active === 'active' ? 'on' : u.active === 'failed' ? 'bad' : /activating|reloading/.test(u.active) ? 'wait' : 'off');
const PROPS = 'Id,Description,ActiveState,SubState,NRestarts,Result,MemoryCurrent,ExecMainStartTimestamp,NextElapseUSecRealtime,LastTriggerUSec';
function units(text) {
  const all = {};
  for (const block of text.split('\n\n')) {
    const p = Object.fromEntries(block.split('\n').filter(Boolean).map((l) => { const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)]; })), mem = Number(p.MemoryCurrent);
    if (p.Id) all[p.Id] = { active: p.ActiveState, looping: looping(p), result: p.Result, mem: mem > 0 && mem < 2 ** 60 ? mem : null, last: ts(p.LastTriggerUSec) ?? ts(p.ExecMainStartTimestamp), next: ts(p.NextElapseUSecRealtime) };
  }
  return all;
}
// Parts of the desktop and of systemd itself, not worth a line.
const NOISE = /^(dbus|dirmngr|gpg-agent|keyboxd|launchpadlib-cache-clean|pipewire.*|wireplumber|pulseaudio|snapd\..*|xdg-.*|gvfs-.*|at-spi.*|systemd-.*|ssh-agent|session-.*|dconf|init-systemd.*|update-notifier.*|ubuntu-.*|wslg-.*|run-.*)\.service$/;

// inLinux(script, timeout): the output of the script. It must refuse when Linux is off or switching.
export function createServices({ list, inLinux, file, log, dry, sleep }) {
  const byId = new Map(list.map((s) => [s.id, s])), logins = new Map(list.flatMap((s) => s.logins.map((l) => [l.id, l])));
  const own = [...new Set(list.flatMap((s) => [...s.units.map((u) => u.unit), ...s.timers.flatMap((t) => [t.unit, t.runs]), ...(s.backup?.unit ? [s.backup.unit] : [])]))];
  const docker = list.some((s) => s.compose), projects = new Set(list.filter((s) => s.compose).map((s) => s.compose.project));
  const busy = new Map(), errors = new Map(); // by service id; a running backup is "<id>/backup"
  const ask = async (...cmds) => answers(await inLinux(batch(cmds), Math.max(...cmds.map(([, s = 8]) => s)) * 1000 + 15_000), cmds.length);
  const must = async (cmd, seconds) => { const [r] = await ask([cmd, seconds]); if (!r.ok) throw new Error(r.timeout ? 'Linux did not answer in time' : r.err.split('\n').slice(-3).join('\n') || 'Linux gave no reason'); return r.out; };

  let last = null, saved = false; // the last look, so that the services stay on the page while Linux is off
  try { last = JSON.parse(readFileSync(file, 'utf8')); } catch { /* first run */ }
  const save = () => { if (last) try { writeFileSync(file, JSON.stringify(last)); saved = true; } catch (e) { log('services: ' + e.message); } };
  let stats = {}, statsAt = 0, stat0 = null; const why = new Map();
  async function dockerStats() {
    if (Date.now() - statsAt < 10_000) return; statsAt = Date.now();
    const [r] = await ask(["docker stats --no-stream --format '{{json .}}'", 12]);
    stats = Object.fromEntries(jsonLines(r.out).map((s) => [s.Name, toBytes(s.MemUsage?.split('/')[0])]));
  }
  // light: for what runs every minute, without the slow `docker stats`
  async function look(light) {
    const wanted = [
      ['units', own.length && `systemctl --user show --timestamp=unix -p ${PROPS} -- ${own.map(q).join(' ')}`],
      ['others', 'systemctl --user list-units --type=service --state=running,failed --output=json'],
      ['ps', docker && "docker ps -a --format '{{json .}}'"],
      ['sys', 'cat /proc/uptime; head -n 1 /proc/stat'],
      ...list.flatMap((s) => [
        ['active:' + s.id, s.active?.command], ['waiting:' + s.id, s.waiting],
        ['backup:' + s.id, s.backup && `find ${home(s.backup.files.replace(/\/[^/]*$/, ''))} -maxdepth 1 -type f -name ${q(s.backup.files.replace(/^.*\//, ''))} -printf '%T@ %s\\n'`],
      ]),
    ].filter(([, c]) => c);
    const [got] = await Promise.all([ask(...wanted.map(([, c]) => [c])), docker && !light ? dockerStats().catch(() => {}) : null]);
    const a = Object.fromEntries(wanted.map(([k], i) => [k, got[i]])), u = units(a.units?.out ?? '');
    const [up, cpuLine = ''] = a.sys.out.split('\n'), uptime = parseFloat(up) || 1e9, n = cpuLine.trim().split(/\s+/).slice(1).map(Number), now = { idle: n[3] + (n[4] || 0), all: n.reduce((x, y) => x + y, 0) };
    const cpu = stat0 && now.all > stat0.all ? Math.round((1 - (now.idle - stat0.idle) / (now.all - stat0.all)) * 100) : null; stat0 = now;
    const noDocker = docker && !a.ps.ok ? a.ps.err.split('\n').at(-1) || 'timeout' : null, booting = uptime < 240;
    const containers = jsonLines(a.ps?.out ?? '').map((c) => ({ kind: 'container', name: c.Names, project: /com\.docker\.compose\.project=([^,]+)/.exec(c.Labels || '')?.[1], mem: c.State === 'running' ? stats[c.Names] ?? null : null,
      state: c.State !== 'running' ? (c.State === 'restarting' ? 'bad' : 'off') : /unhealthy/.test(c.Status) ? 'bad' : /health: starting/.test(c.Status) ? 'wait' : 'on' }));
    const ill = own.filter((x) => u[x] && (u[x].looping || u[x].active === 'failed' || !['success', undefined, ''].includes(u[x].result)) && !(Date.now() - why.get(x)?.at < 60_000));
    if (ill.length) (await ask(...ill.map((x) => [`journalctl --user -u ${q(x)} -n 60 --no-pager -o cat`]))).forEach((r, i) => why.set(ill[i], { at: Date.now(), text: lastWords(r.out) }));
    const reason = (x) => (u[x] && (u[x].looping || u[x].active === 'failed' || !['success', undefined, ''].includes(u[x].result)) ? (u[x].looping ? 'Crashes and starts again. ' : '') + (why.get(x)?.text ?? '') : null);
    const groups = list.map((s) => {
      const parts = [
        ...(s.compose ? containers.filter((c) => c.project === s.compose.project).map(({ project, ...c }) => ({ ...c, label: s.labels[c.name] ?? c.name })) : []),
        ...s.units.map((x) => ({ kind: 'unit', name: x.unit, label: x.name, state: unitState(u[x.unit]), mem: u[x.unit]?.mem ?? null, why: reason(x.unit) })),
        ...s.timers.map((x) => { const t = u[x.unit], j = u[x.runs]; return { kind: 'timer', name: x.runs, label: x.name, state: unitState(t), next: t?.next ?? null, last: j?.last ?? t?.last ?? null, running: j?.active === 'activating', failed: !!j && !['success', undefined, ''].includes(j.result), why: reason(x.runs) }; }),
      ].sort((x, y) => x.label.localeCompare(y.label));
      const files = a['backup:' + s.id]?.out.split('\n').filter(Boolean).map((l) => l.split(' ').map(Number)).sort((x, y) => y[0] - x[0]);
      return {
        id: s.id, parts, mem: parts.reduce((sum, p) => sum + (p.mem || 0), 0), state: s.compose && noDocker ? (booting ? 'wait' : 'bad') : groupState(parts), error: s.compose && noDocker && !booting ? `Docker is not answering: ${noDocker.slice(0, 200)}` : null,
        backup: s.backup ? { at: files?.length ? files[0][0] * 1000 : null, bytes: files?.[0]?.[1] ?? null, count: files?.length ?? 0, running: !!s.backup.unit && u[s.backup.unit]?.active === 'activating' } : null,
        active: !s.active ? [] : !a['active:' + s.id].ok ? [`maybe ${s.active.name ?? s.name} (could not check)`] : lines(a['active:' + s.id].out).length ? (s.active.name ? [s.active.name] : lines(a['active:' + s.id].out)) : [],
        waiting: s.waiting ? lines(a['waiting:' + s.id].out) : [],
      };
    });
    const other = [
      ...containers.filter((c) => !projects.has(c.project)).map(({ project, ...c }) => ({ ...c, label: c.name })),
      ...(JSON.parse(a.others.ok ? a.others.out || '[]' : '[]')).filter((x) => !NOISE.test(x.unit) && !own.includes(x.unit)).map((x) => ({ kind: 'unit', name: x.unit, label: x.description || x.unit, state: x.active === 'failed' ? 'bad' : 'on' })),
    ];
    last = { cpu: cpu ?? last?.cpu ?? null, booting, groups, other }; if (!saved) save();
    return last;
  }
  function lastWords(text) {
    const l = text.split('\n').map((x) => x.trim()).filter((x) => x && !/^(Started|Starting|Stopped|Stopping|Scheduled restart|Main process exited|Failed with result|Consumed|.*\.service: )/.test(x));
    return (l.findLast((x) => /error|fail|not found|denied|refused|invalid|expired|cannot|unable/i.test(x)) ?? l.at(-1) ?? '').slice(0, 200);
  }
  let flight = null, at = 0;
  const fresh = (light = false) => (flight ??= look(light).then((v) => { at = Date.now(); return v; }).finally(() => { flight = null; }));
  const doing = (g) => [...g.active, ...g.parts.filter((p) => p.running).map((p) => p.label), ...(g.backup?.running ? [`backup: ${byId.get(g.id)?.name}`] : [])];

  // ---------- for the page ----------
  // up: Linux runs; switching: it is on its way up or down
  async function view(up, switching) {
    let o = last, live = false, error = null;
    if (up && !switching) try { o = Date.now() - at < 3000 && last ? last : await fresh(); live = true; } catch (e) { if (e.message === 'Linux is off') up = false; else error = e.message; }
    const seen = new Map((o?.groups ?? []).map((g) => [g.id, g]));
    return {
      live, error, cpu: live ? o.cpu : null, other: live ? o.other : [], active: live ? [...new Set(o.groups.flatMap(doing))] : [],
      groups: list.map((s) => {
        const g = seen.get(s.id) ?? { state: 'off', parts: [], mem: 0, backup: null }, st = live ? g.state : up || switching?.action === 'on' ? (g.state === 'off' ? 'off' : 'wait') : 'off';
        return {
          id: s.id, name: s.name, icon: s.icon, what: s.what, whenOff: s.whenOff, confirm: s.confirm, restartOnly: s.restartOnly, canRestart: !!(s.compose || s.units.length), links: s.links, logins: s.logins.map(({ id, name, url, token, fields }) => ({ id, name, url, token, secret: fields.length > 0 })),
          state: st, mem: live ? g.mem : 0, parts: live ? g.parts : g.parts.map(({ kind, name, label }) => ({ kind, name, label, state: st })),
          backup: s.backup ? { at: g.backup?.at ?? null, bytes: g.backup?.bytes ?? null, count: g.backup?.count ?? 0, old: s.backup.staleHours, run: !!s.backup.unit, busy: busy.get(s.id + '/backup') ?? null, error: errors.get(s.id + '/backup') ?? null } : null,
          busy: busy.get(s.id) ?? null, error: errors.get(s.id) ?? (live ? g.error : null) ?? null,
        };
      }),
    };
  }
  // What turning Linux off would cut short. Whatever could not be checked counts as running.
  async function running(ids) { // ids: only these services would stop
    if (ids ? ids.some((id) => busy.has(id) || busy.has(id + '/backup')) : busy.size) return ['an action in Linux'];
    try { return [...new Set((await fresh(true)).groups.filter((g) => !ids || ids.includes(g.id)).flatMap(doing))]; } catch { return ['Linux (could not check what is running in it)']; }
  }

  // ---------- actions ----------
  async function change(s, action) {
    const names = s.units.map((x) => x.unit), all = [...names, ...s.timers.map((x) => x.unit)].map(q).join(' '), c = s.compose, dir = c && `cd ${home(c.dir)}`;
    // Whole projects only: containers that share a network break if one of them is cycled alone. Never down/up. "last" is a database: it gets time for a clean stop.
    const stop = c && `set -e; ${dir}; n=$(docker compose config --services); ${c.last ? `n=$(echo "$n" | grep -vx -- ${q(c.last)} || true); ` : ''}[ -z "$n" ] || docker compose stop -t ${c.grace} $n${c.last ? `; docker compose stop -t 90 ${q(c.last)}` : ''}`;
    const start = c && `set -e; ${dir}; docker compose start --wait --wait-timeout 180`;
    // enable and disable, so that "off" survives a restart like a stopped container does
    if (action === 'off') { if (all) await must(`systemctl --user disable --now -- ${all}`, 90); if (c) await must(stop, 240); }
    else if (action === 'on') { if (c) await must(start, 240); if (all) await must(`systemctl --user enable --now -- ${all}`, 90); }
    else { if (c) { await must(stop, 240); await must(start, 240); } if (names.length) await must(`systemctl --user restart -- ${names.map(q).join(' ')}`, 90); }
  }
  async function act(id, action) {
    const s = byId.get(id), key = action === 'backup' ? id + '/backup' : id;
    if (!s || !(action === 'backup' ? s.backup?.unit : action === 'restart' ? s.compose || s.units.length : ['on', 'off'].includes(action) && !s.restartOnly)) return [400, 'No such action'];
    if (busy.has(id) || busy.has(id + '/backup')) return [409, 'Wait, the previous action is still running'];
    busy.set(key, { action, since: Date.now() }); errors.delete(key); // taken before any await, so two clicks cannot both pass
    try {
      if (s.backup?.unit && action !== 'on' && !dry && (await ask([`systemctl --user is-active ${q(s.backup.unit)}`]))[0].out.trim() === 'activating') { busy.delete(key); return [409, 'A backup is running, try again in a minute']; }
    } catch (e) { busy.delete(key); return [409, e.message]; }
    log(`service ${id} ${action}${dry ? ' (dry)' : ''}`);
    (dry ? sleep(1000) : action === 'backup' ? must(`systemctl --user start ${q(s.backup.unit)}`, 600) : change(s, action))
      .then(() => log(`done service ${id} ${action}`), (e) => { log(`failed service ${id} ${action}: ${e.message}`); errors.set(key, e.message.slice(0, 400)); })
      .then(() => { statsAt = at = 0; }).finally(() => busy.delete(key));
    return [202, 'ok'];
  }
  // Read when asked for. Never kept, never logged, and an error says nothing, because it could quote the file.
  async function login(id) {
    const l = logins.get(id); if (!l?.fields.length) return [404, 'No such service'];
    const r = await ask(...l.fields.map((f) => [f.command])).catch(() => []);
    return r.length && r.every((x) => x.ok && x.out.trim()) ? [200, JSON.stringify(r.map((x, i) => [l.fields[i].name, x.out.trim()]))] : [500, 'Could not read the login'];
  }
  async function logs(kind, name) { // only what the page shows
    const all = [...(last?.groups.flatMap((g) => g.parts) ?? []), ...(last?.other ?? [])];
    if (!all.some((p) => p.name === name && (p.kind === 'container') === (kind === 'container'))) return [404, 'No such service'];
    const [r] = await ask([kind === 'container' ? `docker logs --tail 200 --timestamps -- ${q(name)} 2>&1 | sort` : `journalctl --user -u ${q(name)} -n 200 --no-pager -o short-iso`, 10]);
    return [200, r.out || r.err || 'The log is empty'];
  }
  return { view, running, act, login, logs, fresh: () => fresh(true), save, busy: (id) => (id ? busy.has(id) || busy.has(id + '/backup') : busy.size > 0), list };
}

// Decides what is worth a message. Fed with one look a minute.
// told: services already reported as broken, kept on disk so that a restart does not repeat the message.
export const createWatch = (list, told = new Set(), save = () => {}) => {
  let ill = new Map(), asked = new Set(), first = true; const work = new Map(), name = (id) => list.find((s) => s.id === id)?.name ?? id;
  return {
    reset() { work.clear(); first = true; },
    // One message per event: a service must look broken twice in a row; what was active must have run for 2 minutes and stay quiet for two looks.
    step(o, now = Date.now()) {
      const out = [];
      if (o.booting) return out;
      for (const g of o.groups) {
        const bad = g.parts.find((p) => p.state === 'bad') ?? g.parts.find((p) => p.failed && p.state !== 'off');
        if (!bad) { ill.delete(g.id); if (told.delete(g.id)) save([...told]); }
        else { const n = (ill.get(g.id) ?? 0) + 1; ill.set(g.id, n); if (n >= 2 && !told.has(g.id)) { told.add(g.id); save([...told]); out.push([`Stopped working: ${name(g.id)}`, [bad.label, bad.why].filter(Boolean).join('. ')]); } }
        if (list.find((s) => s.id === g.id)?.active?.notify) {
          const w = work.get(g.id);
          if (g.active.length) work.set(g.id, { since: w?.since ?? now, seen: now, quiet: 0, names: [...new Set([...(w?.names ?? []), ...g.active])] });
          else if (w && ++w.quiet >= 2) { if (w.seen - w.since >= 120_000) out.push([`Finished: ${name(g.id)}`, w.names.slice(-3).join(', ')]); work.delete(g.id); }
        }
      }
      const waiting = new Set(o.groups.flatMap((g) => g.waiting.map((x) => `${g.id}\n${x}`)));
      for (const k of waiting) if (!asked.has(k) && !first) { const [id, text] = k.split('\n'); out.push([`Waiting for you: ${name(id)}`, text]); }
      asked = waiting; first = false;
      return out;
    },
  };
};
