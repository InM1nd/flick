// What fills the memory of Linux (WSL): programs, containers and the file cache. Works with or without a "services" list in config.json, and with or without Docker.
// Like services.mjs it runs through inLinux(), which refuses when Linux is off, so looking never starts it.
import { answers, batch, q } from './services.mjs';

const KB = 1024;
// The memory of every process, booked to the container or the systemd service it belongs to, or to its own name. Shared pages are left out, so the sum is never too high.
export function book(status, cgroup) {
  const procs = new Map(), out = new Map();
  for (const l of status.split('\n')) { const m = /^\/proc\/(\d+)\/status:(Name|RssAnon):\s*(.*)$/.exec(l); if (m) procs.set(m[1], { ...procs.get(m[1]), [m[2]]: m[3] }); }
  for (const l of cgroup.split('\n')) { const m = /^\/proc\/(\d+)\/cgroup:(.*)$/.exec(l), p = m && procs.get(m[1]); if (p) p.where = `${p.where ?? ''}${m[2]}\n`; }
  for (const { Name = '?', RssAnon, where = '' } of procs.values()) {
    const mem = (parseInt(RssAnon) || 0) * KB; if (!mem) continue; // the kernel's own threads
    const box = /docker[-/]([0-9a-f]{12})[0-9a-f]{52}/.exec(where)?.[1], user = /\/user@\d+\.service\/(?:.*\/)?([^/\n]+\.service)(?:\/|\n|$)/.exec(where)?.[1], sys = /\/system\.slice\/(?:.*\/)?([^/\n]+\.service)(?:\/|\n|$)/.exec(where)?.[1];
    const [kind, name] = box ? ['container', box] : user ? ['unit', user] : sys ? ['system', sys] : ['app', Name.replace(/[- ]?MainThread$/, '') || Name], k = kind + ':' + name;
    out.set(k, { kind, name, mem: (out.get(k)?.mem ?? 0) + mem });
  }
  return [...out.values()];
}
export function meminfo(text) {
  const m = Object.fromEntries([...text.matchAll(/^(\w+):\s+(\d+) kB/gm)].map((x) => [x[1], x[2] * KB])), cache = Math.max(0, (m.Cached ?? 0) + (m.Buffers ?? 0) + (m.SReclaimable ?? 0) - (m.Shmem ?? 0));
  return { total: m.MemTotal ?? 0, cache, loose: Math.max(0, cache - (m.Mapped ?? 0)), /* the rest of the cache is in use by running programs and cannot be dropped */ used: Math.max(0, (m.MemTotal ?? 0) - (m.MemFree ?? 0) - cache) };
}
const LOOK = [["grep -E '^(MemTotal|MemFree|Cached|Buffers|SReclaimable|Shmem|Mapped):' /proc/meminfo"], ["grep -sE '^(Name|RssAnon):' /proc/[0-9]*/status"], ["grep -s '' /proc/[0-9]*/cgroup"], // -s: processes come and go
  ["docker ps --format '{{.ID}}\t{{.Names}}\t{{.Label \"com.docker.compose.project\"}}'"], ["docker ps -q | xargs -r docker inspect -f '{{.Id}} {{.HostConfig.NetworkMode}}'"]];
const SMALL = 30 * KB * KB;

// working(serviceId): what a restart would cut short
export function createInside({ list, inLinux, log, dry, working }) {
  const ask = async (cmds, s = 10, root) => answers(await inLinux(batch(cmds.map(([c]) => [c, s])), s * 1000 + 15_000, root), cmds.length), busy = new Set();
  async function look() {
    const [mi, st, cg, ps, net] = (await ask(LOOK)).map((r) => r.out), m = meminfo(mi); if (!m.total) throw new Error('Linux did not answer');
    const shared = new Set([...net.matchAll(/ container:([0-9a-f]{12})/g)].map((x) => x[1])); // the network of others hangs on these: restarted alone, they cut it off
    const boxes = new Map(ps.split('\n').filter(Boolean).map((l) => { const [id, name, project] = l.split('\t'); return [id, { name, project: project || null, alone: !shared.has(id) }]; }));
    const groups = new Map(), into = (id, head, p) => { const g = groups.get(id) ?? { id, ...head, mem: 0, parts: [] }; g.mem += p.mem; g.parts.push(p); groups.set(id, g); };
    const rest = { id: 'rest', name: null, icon: 'linux', mem: 0, parts: [] };
    for (const p of book(st, cg)) {
      const c = p.kind === 'container' ? boxes.get(p.name) : null;
      const s = list.find((x) => (c ? x.compose && c.project === x.compose.project : p.kind === 'unit' && [...x.units.map((u) => u.unit), ...x.timers.map((t) => t.runs), x.backup?.unit].includes(p.name)));
      const part = c ? { kind: p.kind, name: c.name, label: s?.labels[c.name] ?? c.name, mem: p.mem, restart: c.alone, busy: busy.has(c.name) } : { kind: p.kind, name: p.name, label: s?.units.find((u) => u.unit === p.name)?.name ?? p.name.replace(/\.service$/, ''), mem: p.mem };
      if (s) into('svc:' + s.id, { name: s.name, icon: s.icon }, part);
      else if (c?.project) into('project:' + c.project, { name: c.project, icon: 'box' }, part);
      else if (p.kind === 'system' || (p.mem < SMALL && !c)) rest.parts.push(part);
      else into(p.kind + ':' + part.name, { name: part.label, icon: c ? 'box' : 'code' }, part);
    }
    const all = [...groups.values()]; rest.mem = Math.max(0, m.used - all.reduce((s, g) => s + g.mem, 0)); // with the kernel and whatever is shared
    const heavy = (a, b) => b.mem - a.mem; for (const g of [...all, rest]) g.parts.sort(heavy); rest.parts = rest.parts.slice(0, 12);
    return { ...m, list: [...all.sort(heavy), rest] };
  }
  // Only the copies of files that Linux keeps in case they are read again. Nothing is closed and nothing is lost; Windows gets most of it back within a minute, small pieces stay with the virtual machine.
  async function free() {
    log(`linux: file cache dropped${dry ? ' (dry)' : ''}`); if (dry) return [200, '0'];
    const [d] = await ask([['set -e; cat /proc/meminfo; sync; echo 3 > /proc/sys/vm/drop_caches; echo ---; cat /proc/meminfo']], 60, true);
    if (!d.ok) throw new Error(d.timeout ? 'Linux did not answer in time' : d.err.slice(0, 200) || 'Linux gave no reason');
    const [before, after] = d.out.split('---').map((x) => meminfo(x).cache);
    return [200, String(Math.max(0, before - after))];
  }
  async function restart(name, force) { // a container that runs right now, by its own name
    const g = (await look()).list.find((g) => g.parts.some((x) => x.kind === 'container' && x.name === name)), p = g?.parts.find((x) => x.name === name);
    if (!p) return [404, 'No such service'];
    if (!p.restart) return [409, 'Other containers use its network. Restart the whole service instead.'];
    const cut = force !== true && g.id.startsWith('svc:') ? await working(g.id.slice(4)) : [];
    if (cut.length) return [409, `Running now: ${cut.join(', ')}. Tap again to continue anyway.`];
    if (busy.has(name)) return [409, 'Wait, the previous action is still running'];
    busy.add(name); log(`container ${name} restart${dry ? ' (dry)' : ''}`);
    try { if (!dry) { const [r] = await ask([[`docker restart -t 60 ${q(name)}`]], 120); if (!r.ok) throw new Error(r.timeout ? 'Linux did not answer in time' : r.err.slice(0, 300) || 'Linux gave no reason'); } } finally { busy.delete(name); }
    return [200, 'ok'];
  }
  return { look, free, restart, busy: () => busy.size > 0 };
}
