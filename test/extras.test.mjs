// The last 24 hours and the notice about a full drive.
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { createHistory } from '../app/history.mjs';
import { spaceLevel } from '../app/pc.mjs';
import { sleep, tempDir, viaTailscale, world } from './world.mjs';

const MIN = 60_000, T = 30_000_000 * MIN;
function shelf(t, text) { // a history on disk and what it logs
  const dir = tempDir(), file = path.join(dir, 'history.json'), said = []; t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  if (text !== undefined) fs.writeFileSync(file, text);
  return { file, said, open: () => createHistory(file, (m) => said.push(m)) };
}
const one = (n) => ({ temp: n, cpu: n, mem: n });

test('history: 24 hours, gaps, the clock', (t) => {
  const h = shelf(t).open(), v = (now) => h.view(now); assert.deepEqual(v(T), { now: T / MIN, at: 0, temp: [], cpu: [], mem: [] });
  h.add({ temp: null, cpu: 3, mem: 40 }, T); h.add({ temp: 50, cpu: null, mem: 41 }, T + 59_000); assert.deepEqual(v(T + MIN), { now: T / MIN + 1, at: T / MIN, temp: [50], cpu: [null], mem: [41] }, 'one value a minute');
  h.add(one(5), T + 4 * MIN); assert.deepEqual(v(T).temp, [50, null, null, null, 5], 'a gap, not a zero');
  h.add(one(6), T + 2 * MIN); assert.deepEqual([v(T).at, v(T).temp], [T / MIN + 2, [50, null, 6]], 'the clock went back a little'); h.add(one(7), T - 1e6 * MIN); assert.deepEqual([v(T).at, v(T).mem], [T / MIN - 1e6, [7]], 'and a lot');
  for (let i = 1; i <= 1500; i++) h.add(one(i % 100), T + i * MIN); for (const k of ['temp', 'cpu', 'mem']) assert.equal(v(T)[k].length, 1440); assert.equal(v(T).temp[0], 61); assert.equal(v(T).temp.at(-1), 0);
  h.add(one(9), T + 9e6 * MIN); assert.equal(v(T).mem.length, 1440); assert.deepEqual(v(T).mem.filter((x) => x !== null), [9], 'nothing older than a day is left');
});
test('history: the file', (t) => {
  const s = shelf(t), a = s.open(); a.save(); assert.ok(!fs.existsSync(s.file), 'nothing to save'); a.add(one(5), T); a.add(one(6), T + 3 * MIN); a.save(); assert.ok(!fs.existsSync(s.file + '.tmp'));
  const b = s.open(); assert.deepEqual(b.view(T), a.view(T)); b.add(one(7), T + 5 * MIN); assert.deepEqual(b.view(T).temp, [5, null, null, 6, null, 7], 'goes on after a restart'); b.clear(); b.clear(); assert.ok(!fs.existsSync(s.file)); assert.deepEqual(b.view(T).mem, []); assert.deepEqual(s.said, []);
  for (const x of ['', '{ broken', 'null', '[]', '{"at":1}', '{"at":1,"temp":[1],"cpu":[1],"mem":[1,2]}', '{"at":1,"temp":["<b>"],"cpu":[1],"mem":[1]}', '{"at":1.5,"temp":[],"cpu":[],"mem":[]}', JSON.stringify({ at: 9, temp: Array(1441).fill(1), cpu: Array(1441).fill(1), mem: Array(1441).fill(1) })]) { const q = shelf(t, x), h = q.open(); assert.equal(q.said.length, 1, x); h.add(one(1), T); assert.deepEqual(h.view(T).temp, [1]); h.save(); assert.equal(q.said.length, 1); }
  const no = createHistory(path.join(s.file, 'no', 'such', 'folder.json'), (m) => s.said.push(m)); no.add(one(1), T); no.save(); assert.ok(s.said.length > 0, 'a disk that cannot be written to is no crash');
});
test('space: once for each level, again only after clearly more', () => {
  let was = 0; const go = (...l) => l.map((free) => (was = spaceLevel({ free, total: 100 }, was)));
  assert.deepEqual(go(50, 12, 11.9, 12.1, 11, 14.9, 11), [0, 0, 1, 1, 1, 1, 1]); assert.deepEqual(go(15, 11, 4.9, 5.1, 6.9, 4), [0, 1, 2, 2, 2, 2]); assert.deepEqual(go(7, 4, 13, 16, 3), [1, 2, 1, 0, 2]);
});

// Drives that are not there, put in front of the real statfs: { C: free percent } in state.json. Written for the log only (dry run), so no push service is asked.
const drives = `data:text/javascript,${encodeURIComponent("import f from 'node:fs/promises';import{readFileSync}from'node:fs';import{syncBuiltinESMExports}from'node:module';const r=f.statfs;f.statfs=async(p)=>{const m=/^([A-Z]):\\\\$/.exec(p);if(!m)return r(p);const n=JSON.parse(readFileSync(process.env.FAKE_DIR+'/state.json','utf8')).drives?.[m[1]];if(n==null)throw new Error('none');return{blocks:1000,bavail:n*10,bsize:1024**3}};syncBuiltinESMExports()")}`;
const jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' }), subs = [{ endpoint: 'https://fcm.googleapis.com/x', lang: 'ru' }], nobody = { 'data/push.json': { key: jwk, subs: [] } };
const space = { dry: true, env: { NODE_OPTIONS: `--import=${drives}` }, config: { disks: ['C', 'D'] }, data: { 'data/push.json': { key: jwk, subs } } }, known = (w) => JSON.parse(fs.readFileSync(path.join(w.dir, 'data/space.json'), 'utf8')), told = (w) => [...w.log().matchAll(/notify: (.+)/g)].map((m) => m[1]);
const past = Math.floor(Date.now() / MIN) - 30, old = { at: past, temp: [40, 41], cpu: [1, 2], mem: [30, 31] };

test('extras', { concurrency: 12 }, async (t) => {
  const it = (name, options, fn) => t.test(name, async (t) => fn(await world(t, options)));
  const read = async (w, h) => JSON.parse((await w.get('/api/history', h)).text), file = (w) => path.join(w.dir, 'data/history.json'), some = (w, fn) => w.until(async () => fn(await read(w)));
  await Promise.all([
    it('history: goes on after a start, with a gap; kept on disk; its own request', { data: { 'data/history.json': old }, state: { own: 63 } }, async (w) => {
      await some(w, (h) => h.temp.at(-1) === 63); const h = await read(w, viaTailscale()); assert.deepEqual(h.temp.slice(0, 3), [40, 41, null]); assert.ok(h.now - h.at <= 1); assert.equal(h.temp.length, h.at - past + 2); assert.ok(h.mem.at(-1) > 0 && h.mem.at(-1) <= 100); assert.equal(typeof h.cpu.at(-1), 'number');
      await w.until(() => JSON.parse(fs.readFileSync(file(w), 'utf8')).temp.at(-1) === 63); assert.equal((await w.pc()).history, undefined);
      for (const x of [viaTailscale('stranger@example.com'), viaTailscale(''), viaTailscale(undefined, 'evil.example'), { host: 'evil.example' }]) assert.equal((await w.get('/api/history', x)).code, 403);
      assert.deepEqual(w.cmds(), []);
    }),
    it('history: takes the answer an open page got', { state: { own: 50, gpu: { from: 'amd', temp: 71, load: 5, watts: 9 } } }, async (w) => { await some(w, (h) => h.temp.at(-1) === 50); await w.until(async () => { await w.pc(); return (await read(w)).temp.at(-1) === 71; }); await some(w, (h) => h.temp.at(-1) === 50); }),
    it('history: a card without a temperature is not asked again', {}, async (w) => { await some(w, (h) => h.mem.length); await w.pc(); /* the helper answers in order, so the question before this one is answered too */ assert.equal((await read(w)).temp.at(-1), null); w.set({ own: 60 }); await sleep(2500); const h = await read(w); assert.equal(h.temp.at(-1), null); assert.ok(h.mem.at(-1) > 0); }),
    it('history: a temperature that was lost comes back', { state: { own: 60 } }, async (w) => { await some(w, (h) => h.temp.at(-1) === 60); w.set({ own: undefined }); await some(w, (h) => h.temp.at(-1) === null); w.set({ own: 61 }); await some(w, (h) => h.temp.at(-1) === 61); }),
    it('history: switched off', { data: { 'data/history.json': old }, state: { own: 63 } }, async (w) => {
      await some(w, (h) => h.temp.at(-1) === 63); assert.equal((await w.post({ id: 'extras', action: 'history', value: false }))[0], 200); assert.equal((await w.get('/api/history')).code, 404); await w.until(() => !fs.existsSync(file(w))); await sleep(900); assert.ok(!fs.existsSync(file(w)));
      await w.post({ id: 'extras', action: 'history', value: true }); await some(w, (h) => h.mem.length === 1 || h.mem.length === 2);
    }),
    it('history: a broken file', { data: { 'data/history.json': '{ broken' } }, async (w) => { assert.match(w.log(), /history\.json/); await some(w, (h) => h.mem.length); await w.until(() => JSON.parse(fs.readFileSync(file(w), 'utf8').replace('{ broken', 'null'))?.mem.length); }),
    it('space: once for each level', { ...space, state: { drives: { C: 40, D: 10 } } }, async (w) => {
      await w.until(() => told(w).length); await sleep(900); assert.deepEqual(told(w), ['Drive D: 100 GB left']); assert.deepEqual((await w.pc()).disks.map((d) => [d.name, d.few]), [['C', false], ['D', true]]);
      w.set({ drives: { C: 40, D: 4 } }); await w.until(() => told(w).length > 1); w.set({ drives: { D: 13 } }); await sleep(700); w.set({ drives: { C: 40, D: 10 } }); await sleep(700); assert.deepEqual(told(w).slice(1), ['Drive D: 40 GB left']);
      w.set({ drives: { C: 40, D: 30 } }); await w.until(() => known(w).D === 0); w.set({ drives: { C: 40, D: 10 } }); await w.until(() => told(w).length > 2); await w.until(() => known(w).D === 1); assert.deepEqual(known(w), { D: 1 });
    }),
    it('space: remembered over a restart, a broken memory is no crash', { ...space, data: { ...space.data, 'data/space.json': { C: 1, D: 'x' } }, state: { drives: { C: 10, D: 10 } } }, async (w) => { await w.until(() => told(w).length); await sleep(900); assert.deepEqual(told(w), ['Drive D: 100 GB left']); }),
    it('space: nobody to tell yet', { ...space, data: nobody, state: { drives: { C: 10 } } }, async (w) => { await sleep(1200); assert.deepEqual(told(w), []); assert.ok(!fs.existsSync(path.join(w.dir, 'data/space.json')), 'so it is told as soon as there is somebody'); }),
    it('space: switched off', { ...space, data: { ...space.data, 'data/extras.json': { space: false } }, state: { drives: { C: 10 } } }, async (w) => { await sleep(1200); assert.deepEqual(told(w), []); await w.post({ id: 'extras', action: 'space', value: true }); await w.until(() => told(w).length); }),
  ]);
});
