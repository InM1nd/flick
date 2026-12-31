// A stand-in for Windows: win.mjs runs this file instead of powershell.exe, wsl.exe, shutdown.exe, powercfg.exe and tailscale.exe when FLICK_FAKE is set.
// What this "PC" looks like is in state.json, every command that would have changed something goes to cmds.log.
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const dir = process.env.FAKE_DIR, file = path.join(dir, 'state.json'), [exe, ...args] = process.argv.slice(2);
const state = () => JSON.parse(fs.readFileSync(file, 'utf8'));
const note = (what) => fs.appendFileSync(path.join(dir, 'cmds.log'), JSON.stringify(what) + '\n');
async function change(fn) { // several of these run at once
  const lock = file + '.lock';
  for (;;) { try { fs.mkdirSync(lock); break; } catch { await new Promise((r) => setTimeout(r, 10)); } }
  const s = state(); fn(s); fs.writeFileSync(file + '.tmp', JSON.stringify(s)); for (;;) { try { fs.renameSync(file + '.tmp', file); break; } catch { await new Promise((r) => setTimeout(r, 10)); } } // Windows: somebody is reading it
  fs.rmdirSync(lock);
}
const print = (v) => process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v) + '\n');
const fail = (text, code = 1) => { process.stderr.write(text); process.exitCode = code; };
const GB = 1024 ** 3;

const helper = {
  state: (s) => ({ game: s.game ?? 0, vol: s.vol === undefined ? 40 : s.vol, muted: false, media: s.playing ? { app: 'Spotify.exe', title: 'Song', artist: 'Band', playing: true, next: true, prev: true } : null, gpu: s.gpu === undefined ? null : typeof s.gpu === 'object' ? s.gpu : { from: 'amd', temp: 52, load: s.gpu, watts: 41 } }),
  temp: (s) => ({ gpu: s.own === undefined ? null : { from: 'amd', temp: s.own, load: 1, watts: 9 } }), // asked by the history when no page is open
  distros: (s) => ({ names: s.distros ?? [] }),
  attended: (s) => ({ idle: s.idle ?? 0, full: !!s.full }),
  autostart: (s, m) => ({ apps: Object.fromEntries(m.apps.filter((a) => s.auto && a.id in s.auto).map((a) => [a.id, s.auto[a.id]])) }),
  sleep: (s) => { if (s.refuse) throw new Error('Windows refused'); return {}; },
};
const oneshot = {
  open: (s, m) => change((x) => { x.procs = { ...x.procs, [m.procs[0]]: 0.2 }; }).then(() => ({})),
  close: (s, m) => { if (s.stubborn) throw new Error('app did not close'); return change((x) => { for (const p of m.procs) delete x.procs?.[p]; }).then(() => ({})); },
  programs: (s) => ({ programs: s.programs ?? [] }),
  icon: () => { throw new Error('no icon'); },
  facts: (s) => ({ steam: null, drives: ['C'], downloads: null, net: null, ...s.facts }),
  status: (s) => ({ task: s.task ? 'Running' : null, mine: s.task === 'mine', pids: [] }),
  install: () => change((x) => { x.task = 'mine'; }).then(() => ({})), restart: () => ({}),
  remove: () => change((x) => { x.task = null; }).then(() => ({ left: false, running: 0 })),
};
async function answer(known, m) {
  if (!['state', 'temp', 'attended', 'autostart', 'distros', 'programs', 'icon', 'facts', 'status'].includes(m.cmd)) note(m);
  try { return { n: m.n, ok: true, ...(known[m.cmd] ? await known[m.cmd](state(), m) : {}) }; } catch (e) { return { n: m.n, ok: false, error: e.message }; }
}

const hex = (n) => Buffer.from(n).toString('hex').padEnd(64, '0').slice(-64).replace(/^.{12}/, (x) => [...n].reduce((h, ch) => (h * 31 + ch.charCodeAt()) >>> 0, 7).toString(16).padStart(12, 'a'));
const processes = (s) => [
  ['systemd', 14, '/init.scope'], ['dockerd', 90, '/system.slice/docker.service'], ['kthreadd', 0, '/'],
  ...Object.entries(s.containers ?? {}).filter(([, p]) => !p.off).map(([n, p]) => ['main', p.mem ?? 100, `/system.slice/docker-${hex(n)}.scope`]),
  ...Object.entries(s.units ?? {}).filter(([, p]) => p.mem).map(([n, p]) => ['node-MainThread', Math.round(p.mem / 1024 ** 2), `/user.slice/user-1000.slice/user@1000.service/app.slice/${n}`]),
  ...Object.entries(s.inside ?? {}).map(([n, mem]) => [n, mem, '/user.slice/user-1000.slice/session-c2.scope']),
];
const meminfo = (s) => { const kb = 1024, used = processes(s).reduce((x, p) => x + p[1], 0) + 500, cache = s.cache ?? 1500; return `MemTotal: ${16000 * kb} kB\nMemFree: ${(16000 - used - cache) * kb} kB\nBuffers: 0 kB\nCached: ${(cache + 80) * kb} kB\nShmem: ${80 * kb} kB\nSReclaimable: 0 kB\nMapped: ${200 * kb} kB\n`; };
// Linux as seen by services.mjs: one script on stdin with lines "r <number> <seconds> '<command>' &". What it would answer is in state.json: units, containers and any other command by its text.
async function inside(s) {
  let script = ''; for await (const c of process.stdin) script += c;
  const b = (x) => Buffer.from(x ?? '').toString('base64'), rows = [];
  if (!s.linux) note({ started: 'Linux was off and this call would have started it' });
  for (const [, , , quoted] of script.matchAll(/^r (\d+) (\d+) '((?:[^']|'\\'')*)' &$/gm)) {
    const c = quoted.replaceAll("'\\''", "'"), u = s.units ?? {}; let out = '', code = 0, err = '';
    if (Object.hasOwn(s.answers ?? {}, c)) { const a = s.answers[c]; if (a === null) { code = 1; err = 'broken'; } else out = a; }
    else if (c.startsWith('systemctl --user show')) out = Object.entries(u).filter(([n]) => c.includes(`'${n}'`)).map(([n, p]) => `Id=${n}\nActiveState=${p.active ?? 'active'}\nSubState=running\nNRestarts=${p.restarts ?? 0}\nResult=${p.result ?? 'success'}\nMemoryCurrent=${p.mem ?? '[not set]'}\nExecMainStartTimestamp=@${Math.round((p.since ?? Date.now()) / 1000)}\nNextElapseUSecRealtime=${p.next ? '@' + Math.round(p.next / 1000) : ''}`).join('\n\n');
    else if (c.startsWith('systemctl --user list-units')) out = JSON.stringify(Object.entries(u).filter(([n, p]) => p.other).map(([n, p]) => ({ unit: n, active: p.active ?? 'active', description: p.other })));
    // what fills its memory, see inside.mjs: s.inside names what runs outside of containers and services, s.cache is the file cache, both in MB
    else if (c.startsWith('docker ps --format')) out = Object.entries(s.containers ?? {}).filter(([, p]) => !p.off).map(([n, p]) => `${hex(n).slice(0, 12)}\t${n}\t${p.project ?? ''}`).join('\n');
    else if (c.startsWith('docker ps -q')) out = Object.entries(s.containers ?? {}).map(([n, p]) => `${hex(n)} ${p.net ? 'container:' + hex(p.net) : 'bridge'}`).join('\n');
    else if (/^grep .*(status|cgroup)$/.test(c)) out = processes(s).map(([name, mem, where], i) => (c.endsWith('status') ? `/proc/${i + 1}/status:Name:\t${name}\n/proc/${i + 1}/status:RssAnon:\t${mem * 1024} kB` : `/proc/${i + 1}/cgroup:0::${where}`)).join('\n');
    else if (c.endsWith('/proc/meminfo')) {
      out = meminfo(s);
      if (c.includes('drop_caches')) { note({ linux: c, root: args.includes('root') }); await change((x) => { x.cache = 100; }); out += '---\n' + meminfo({ ...s, cache: 100 }); }
    }
    else if (c.startsWith('docker ps')) { if (s.docker === false) { code = 1; err = 'Cannot connect to the Docker daemon'; } else out = Object.entries(s.containers ?? {}).map(([n, p]) => JSON.stringify({ Names: n, State: p.off ? 'exited' : 'running', Status: p.status ?? 'Up 2 hours', Labels: p.project ? `x=y,com.docker.compose.project=${p.project},z=1` : '' })).join('\n'); }
    else if (c.startsWith('docker stats')) out = Object.entries(s.containers ?? {}).filter(([, p]) => !p.off).map(([n, p]) => JSON.stringify({ Name: n, MemUsage: `${p.mem ?? 100}MiB / 8GiB` })).join('\n');
    else if (c.startsWith('cat /proc/uptime')) out = `${s.uptime ?? 9000}.5 1\ncpu ${Date.now() % 1e7} 0 0 ${(Date.now() % 1e7) * 9} 0 0 0`;
    else if (c.startsWith('find ')) out = (s.backups ?? []).map((x) => x.join(' ')).join('\n');
    else if (c.startsWith('journalctl') || c.startsWith('docker logs')) out = s.journal ?? 'Started x\nError: no disk\n';
    else if (c.startsWith('systemctl --user is-active')) out = 'inactive';
    else {
      note({ linux: c }); if (s.stuckLinux) { code = 1; err = 'it said no'; }
      else await change((x) => {
        for (const n of Object.keys(x.units ?? {})) if (c.includes(`'${n}'`) && /disable|enable/.test(c)) x.units[n].active = c.includes('disable') ? 'inactive' : 'active';
        for (const p of Object.values(x.containers ?? {})) if (/docker compose st(art|op)/.test(c)) p.off = c.includes('docker compose stop');
      });
    }
    rows.push(`${code} ${b(out)} ${b(err)}`);
  }
  print(rows.join('\n') + '\n');
}

const programs = {
  'powershell.exe': async () => {
    const f = args.includes('-File') ? path.basename(args[args.indexOf('-File') + 1]) : null;
    if (!f) { // the memory question
      const s = state(), procs = { explorer: 0.2, chrome: 1.4, ...s.procs, ...(s.linux ? { vmmemWSL: 3 } : {}) };
      return print({ total: 16 * GB, free: s.free === undefined ? 9 * GB : s.free * GB, np: 0.4 * GB, pp: 0.3 * GB, priv: Object.fromEntries(Object.entries(procs).map(([n, g]) => [n, Math.round(g * GB)])), procs: Object.entries(procs).map(([n, g]) => ({ n, m: Math.round(g * GB) })) });
    }
    for await (const l of createInterface({ input: process.stdin })) print(await answer(f === 'helper.ps1' ? helper : oneshot, JSON.parse(l)));
  },
  'wsl.exe': async () => {
    const s = state();
    if (args.includes('--running')) { const on = [...(s.linux ? ['Ubuntu'] : []), ...(s.others ?? [])]; return on.length ? print(on.join('\r\n') + '\r\n') : fail('There are no running distributions.'); }
    if (args.includes('--list')) return s.distros ? print(s.distros.join('\r\n') + '\r\n') : fail('WSL is not installed.');
    if (args.at(-1) === 'exec /bin/sh -s') return inside(s);
    note({ wsl: args });
    if (args.at(-1).includes('systemctl poweroff') || args[0] === '--terminate') { if (!s.stuck) await change((x) => { x.linux = false; }); } else if (args.at(-1) === '/bin/true') await change((x) => { x.linux = true; });
  },
  'shutdown.exe': () => note({ shutdown: args }),
  'powercfg.exe': async () => { // in the language of this Windows, like the real one
    const s = state();
    if (args[0] === '/getactivescheme') return print('GUID схемы питания: 381b4222-f694-41f0-9685-ff5bb260df2e  (Сбалансированная)\n');
    if (args[0] === '/qh') return print(`    Возможный минимум настройки: 0x00000000\n    Текущий индекс настройки питания от сети: 0x${(s.sleepAc ?? 120).toString(16).padStart(8, '0')}\n    Текущий индекс настройки питания от батарей: 0x00000078\n`);
    note({ powercfg: args }); if (args[0] === '/setacvalueindex') await change((x) => { x.sleepAc = Number(args[4]); });
  },
  'tailscale.exe': async () => {
    const s = state();
    if (!s.tailscale) return fail('not found');
    if (args[0] === 'status') return print({ BackendState: 'Running', CertDomains: ['my-pc.example.ts.net'], Self: { DNSName: 'my-pc.example.ts.net.', UserID: 1 }, User: { 1: { LoginName: 'you@example.com' } } });
    if (args[1] === 'status') { const all = Object.entries(s.serve ?? {}); return print({ TCP: Object.fromEntries(all.map(([p]) => [p, { HTTPS: true }])), Web: Object.fromEntries(all.map(([p, t]) => [`my-pc.example.ts.net:${p}`, { Handlers: { '/': { Proxy: t } } }])), ...(s.funnel ? { AllowFunnel: { [`my-pc.example.ts.net:${s.funnel}`]: true } } : {}) }); }
    note({ tailscale: args });
    const port = /--https=(\d+)/.exec(args.join(' '))[1];
    await change((x) => { x.serve = { ...x.serve }; if (args.at(-1) === 'off') delete x.serve[port]; else x.serve[port] = args.at(-1); });
  },
};
await programs[exe]();
