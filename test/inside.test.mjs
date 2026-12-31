// What fills the memory of a pretend Linux, dropping its file cache and restarting one container.
import assert from 'node:assert/strict';
import test from 'node:test';
import { book, meminfo } from '../app/inside.mjs';
import { world } from './world.mjs';

const MB = 1024 ** 2;
const services = [{ id: 'media', name: 'Media', icon: 'film', compose: { dir: '~/media', project: 'media' }, labels: { 'media-web-1': 'Player' }, active: { command: 'who-watches', name: 'a film on the TV' } }, { id: 'jobs', name: 'Jobs', units: [{ unit: 'hub.service', name: 'Hub' }] }];
const state = { linux: true, distros: ['Ubuntu'], cache: 3000, inside: { claude: 700, sh: 2 }, units: { 'hub.service': { mem: 50 * MB } }, answers: { 'who-watches': '' },
  containers: { 'media-web-1': { project: 'media', mem: 200, net: 'media-vpn-1' }, 'media-vpn-1': { project: 'media', mem: 40 }, 'shop-web-1': { project: 'shop', mem: 1200 }, lonely: { mem: 60 } } };

test('inside Linux', { concurrency: 5 }, async (t) => {
  const it = (name, options, fn) => t.test(name, async (t) => { const w = await world(t, options); await w.until(async () => (await w.pc()).linux); return fn(w, async () => JSON.parse((await w.get('/api/linux')).text)); });
  await Promise.all([
    it('what the page gets', { config: { services }, state }, async (w, look) => {
      const v = await look(), by = Object.fromEntries(v.list.map((g) => [g.id, g])), mb = (n) => Math.round(n / MB);
      assert.deepEqual([v.total, v.cache, v.loose].map(mb), [16000, 3000, 2800]); assert.deepEqual(v.list.map((g) => g.id), ['project:shop', 'app:claude', 'svc:media', 'container:lonely', 'svc:jobs', 'rest']);
      assert.equal(mb(v.list.reduce((s, g) => s + g.mem, 0)), mb(v.used), 'the list adds up'); assert.deepEqual([by['svc:media'].name, mb(by['svc:media'].mem)], ['Media', 240]);
      assert.deepEqual(by['svc:media'].parts.map((p) => [p.label, p.restart]), [['Player', true], ['media-vpn-1', false]]); assert.deepEqual(by['svc:jobs'].parts.map((p) => p.label), ['Hub']); assert.ok(by.rest.parts.some((p) => p.label === 'docker'));
    }),
    it('the file cache', { config: { services }, state }, async (w, look) => {
      const [code, freed] = await w.post({ id: 'linuxmem', action: 'free' }); assert.deepEqual([code, Math.round(freed / MB)], [200, 2900]); assert.equal(Math.round((await look()).cache / MB), 100);
      const did = w.cmds().filter((c) => c.linux); assert.equal(did.length, 1); assert.match(did[0].linux, /drop_caches/); assert.equal(did[0].root, true);
    }),
    it('one container', { config: { services }, state }, async (w) => {
      const restart = (name, more) => w.post({ id: 'linuxmem', action: 'restart', name, ...more }), did = () => w.cmds().filter((c) => c.linux).map((c) => c.linux);
      assert.deepEqual(await restart('shop-web-1'), [200, 'ok']); assert.deepEqual(did(), ["docker restart -t 60 'shop-web-1'"]);
      assert.match((await restart('media-vpn-1'))[1], /use its network/); for (const n of ['nope', "x'; reboot", 'hub.service', '__proto__']) assert.equal((await restart(n))[0], 404); assert.equal((await restart(5))[0], 400);
      w.set({ answers: { 'who-watches': 'x' } }); assert.match((await restart('media-web-1'))[1], /^Running now: a film on the TV/); assert.equal(did().length, 1); assert.equal((await restart('media-web-1', { force: true }))[0], 200);
      w.set({ stuckLinux: true }); assert.deepEqual(await restart('lonely'), [500, 'it said no']); assert.equal((await w.post({ id: 'linuxmem', action: 'rm' }))[0], 400);
    }),
    it('never starts Linux', { config: { services }, state: { ...state, linux: false } }, async (w) => {
      assert.equal((await w.get('/api/linux')).code, 409); assert.notEqual((await w.post({ id: 'linuxmem', action: 'free' }))[0], 200); assert.notEqual((await w.post({ id: 'linuxmem', action: 'restart', name: 'lonely' }))[0], 200); assert.deepEqual(w.cmds(), []);
    }),
    it('without services and in a dry run', { dry: true, state }, async (w, look) => {
      assert.ok((await look()).list.some((g) => g.id === 'project:media')); assert.equal((await w.post({ id: 'linuxmem', action: 'free' }))[0], 200); assert.equal((await w.post({ id: 'linuxmem', action: 'restart', name: 'lonely' }))[0], 200); assert.deepEqual(w.cmds(), []);
    }),
  ]);
});

test('no Linux, no trace', async (t) => { const w = await world(t, { state: {} }); assert.equal((await w.get('/api/linux')).code, 404); assert.equal((await w.post({ id: 'linuxmem', action: 'free' }))[0], 404); });

test('small parts', () => {
  const id = 'ab12'.repeat(16), l = (pid, name, kb, where) => [`/proc/${pid}/status:Name:\t${name}\n/proc/${pid}/status:RssAnon:\t   ${kb} kB`, `/proc/${pid}/cgroup:${where}`];
  const all = [l(1, 'postgres', 10, `0::/system.slice/docker-${id}.scope`), l(2, 'postgres', 5, `12:pids:/docker/${id}`), l(3, 'node-MainThread', 7, '0::/user.slice/user-1000.slice/session-1.scope'), l(4, 'x', 3, '0::/user.slice/user-1000.slice/user@1000.service/app.slice/a.service/deep'), l(5, 'kworker', 0, '0::/')];
  assert.deepEqual(book(all.map((x) => x[0]).join('\n'), all.map((x) => x[1]).join('\n')), [{ kind: 'container', name: 'ab12ab12ab12', mem: 15360 }, { kind: 'app', name: 'node', mem: 7168 }, { kind: 'unit', name: 'a.service', mem: 3072 }]);
  assert.deepEqual(book('', ''), []); assert.deepEqual(meminfo(''), { total: 0, cache: 0, loose: 0, used: 0 });
});
