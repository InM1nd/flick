import assert from 'node:assert/strict';
import test from 'node:test';
import { atPc } from '../app/access.mjs';
import { APPS, HOST, viaTailscale, world } from './world.mjs';

const PLACES = ['/', '/sw.js', '/i18n.mjs', '/manifest.webmanifest', '/icons/flick.png', '/icons/app/chat', '/fonts/golos-latin.woff2', '/games/10.jpg', '/wake.json', '/api/pc', '/api/windows', '/api/push-key', '/healthz', '/nothing'];
test('who gets in', { concurrency: true }, async (t) => {
  await t.test('the gate stands in front of every address', async (t) => {
    const w = await world(t, { config: { apps: APPS } });
    const stay = { 'another login': viaTailscale('stranger@example.com'), 'no login (a tagged device)': viaTailscale(null), 'a part of the login': viaTailscale('you@example.com.evil'), 'two logins': viaTailscale('you@example.com, stranger@example.com'), 'Funnel': { ...viaTailscale(), 'tailscale-funnel-request': '?1' }, 'Funnel, pretending to be local': { host: `localhost:${w.port}`, 'tailscale-funnel-request': '?1' },
      'pretending to be local': { ...viaTailscale('stranger@example.com', `localhost:${w.port}`) }, 'pretending to be local, allowed login': viaTailscale(undefined, `localhost:${w.port}`), 'only the name': { host: HOST }, 'another name (DNS rebinding)': { host: 'evil.example' }, 'login without Tailscale': { host: 'evil.example', 'tailscale-user-login': 'you@example.com' } };
    for (const [who, headers] of Object.entries(stay)) {
      for (const p of PLACES) assert.equal((await w.get(p, headers)).code, 403, `${who}: ${p}`);
      const h = { 'x-control': '1', ...headers, origin: `http://localhost:${w.port}` };
      assert.equal((await w.post({ id: 'mode', action: 'play' }, h))[0], 403, who); assert.equal((await w.ask('POST', '/api/file', { headers: { 'content-type': 'multipart/form-data; boundary=x', ...h }, body: 'x' })).code, 403, who);
    }
    for (const headers of [undefined, { host: `127.0.0.1:${w.port}` }, viaTailscale(), viaTailscale('You@Example.com')]) for (const p of PLACES) assert.equal((await w.get(p, headers)).code, /games|nothing/.test(p) ? 404 : 200, p);
    assert.deepEqual(await w.post({ id: 'sound', action: 'volume', value: 5 }, viaTailscale()), [200, 'ok'], 'HTTP Shortcuts and the page send the same');
    assert.equal(w.cmds().length, 1, 'nothing else got through');
  });
  await t.test('at the PC: directly, or through Tailscale from its own address', () => {
    const own = () => ['100.64.0.1']; assert.equal(atPc({ host: 'localhost' }, own), true); assert.equal(atPc({ ...viaTailscale(), 'x-forwarded-for': '100.64.0.1' }, own), true);
    for (const x of ['100.64.0.7', '100.64.0.1, 100.64.0.7', '127.0.0.1', '', undefined]) assert.equal(atPc({ ...viaTailscale(), 'x-forwarded-for': x }, own), false, x); assert.equal(atPc({ ...viaTailscale(), 'x-forwarded-for': '127.0.0.1' }), false);
  });
  await t.test('without a list only this PC gets in', async (t) => { const w = await world(t, { config: { allowedLogins: [] } }); assert.equal((await w.get('/', viaTailscale())).code, 403); assert.equal((await w.get('/')).code, 200); });
  await t.test('without an address too', async (t) => { const w = await world(t, { config: { address: '' } }); assert.equal((await w.get('/', viaTailscale())).code, 403); assert.equal((await w.get('/')).code, 200); assert.equal((await w.get('/wake.json')).code, 404); assert.deepEqual((await w.pc()).phone, { wake: false, send: false }); });
  await t.test('another website open on this PC cannot act', async (t) => {
    const w = await world(t), ok = { origin: `http://localhost:${w.port}` }, b = { id: 'sound', action: 'volume', value: 5 };
    for (const h of [{ origin: 'https://evil.example' }, { origin: 'null' }, {}, { ...ok, 'x-control': '0' }, { ...ok, 'content-type': 'text/plain' }]) assert.equal((await w.post(b, h))[0], 403);
    assert.equal((await w.ask('PUT', '/api/action')).code, 405); assert.equal(w.cmds().length, 0); assert.equal((await w.post(b))[0], 200);
  });
  await t.test('private files are never served', async (t) => {
    const w = await world(t, { data: { 'data/secret.txt': 'x' } });
    for (const p of ['/config.json', '/data/push.json', '/data/secret.txt', '/push.json', '/../config.json', '/%2e%2e/config.json', '/icons/../../config.json', '/icons/app/../../config.json', '/fonts/..%2f..%2fconfig.json', '/server.mjs', '/access.mjs', '/icons/app/__proto__', '/games/../../x.jpg']) assert.equal((await w.get(p)).code, 404, p);
  });
  await t.test('a broken config opens nothing', async (t) => {
    const w = await world(t, { raw: '{ "port": PORT, "allowedLogins": ["you@example.com"], "adress": "my-pc.example.ts.net" }' });
    const r = await w.get('/'); assert.equal(r.code, 500); assert.match(r.text, /adress: unknown setting/); assert.match(r.text, /setup\.mjs restart/);
    const far = await w.get('/', viaTailscale()); assert.equal(far.code, 503); assert.doesNotMatch(far.text, /adress/); assert.equal((await w.post({ id: 'pc', action: 'off' }))[0], 500); assert.equal(w.cmds().length, 0); assert.match(w.output(), /adress/);
  });
});
