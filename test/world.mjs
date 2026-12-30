// Starts the real server against the pretend Windows from fake.mjs, in its own temporary folder and on its own free port.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
export const FAKE = path.join(ROOT, 'test', 'fake.mjs');
export const freePort = () => new Promise((ok) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });
// A folder with a space and Cyrillic letters: a Windows user name may have both.
export const tempDir = () => { const d = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'flick-')), 'Мой ПК'); fs.mkdirSync(path.join(d, 'files'), { recursive: true }); return d; };
export const HOST = 'my-pc.example.ts.net', LOGIN = 'you@example.com';
// What `tailscale serve` adds to every request that comes from another device.
export const viaTailscale = (login = LOGIN, host = HOST) => ({ host, 'x-forwarded-host': host, 'x-forwarded-proto': 'https', 'x-forwarded-for': '100.64.0.7', ...(login ? { 'tailscale-user-login': login } : {}), origin: `https://${HOST}` });

export const EXE = 'C:\\Programs\\App\\app.exe';
export const APPS = [
  { id: 'chat', name: 'Chat', processes: ['chat'], exe: EXE, args: ['--quiet mode', 'a"b'], autostart: { run: 'Chat' } },
  { id: 'store', name: 'Game Store', processes: ['store', 'storehelper'], exe: EXE, keepDuringGame: true, confirm: true },
];
export async function world(t, { config = {}, state = {}, data = {}, env = {}, dry = false, wait = true, raw } = {}) {
  const dir = tempDir(), port = await freePort(), at = (f) => path.join(dir, f);
  let now = {}; const set = (s) => { now = { ...(fs.existsSync(at('state.json')) ? JSON.parse(fs.readFileSync(at('state.json'), 'utf8')) : now), ...s }; fs.writeFileSync(at('state.json'), JSON.stringify(now)); };
  set({ idle: 999, ...state }); fs.writeFileSync(at('cmds.log'), ''); fs.mkdirSync(at('data'));
  for (const [f, v] of Object.entries(data)) fs.writeFileSync(path.join(dir, f), typeof v === 'string' ? v : JSON.stringify(v));
  fs.writeFileSync(at('config.json'), raw?.replace('PORT', port) ?? JSON.stringify({ port, address: HOST, allowedLogins: [LOGIN], filesDir: at('files'), ...config }));
  const output = []; let child;
  const start = () => { child = spawn(process.execPath, ['--no-warnings', path.join(ROOT, 'app', 'server.mjs')], { env: { ...process.env, FLICK_HOME: dir, FLICK_FAKE: FAKE, FAKE_DIR: dir, FLICK_FAST: '1', PULT_DRY: dry ? '1' : '', FLICK_DRY: '', ...env }, stdio: ['ignore', 'pipe', 'pipe'] }); child.stdout.on('data', (c) => output.push(c)); child.stderr.on('data', (c) => output.push(c)); };
  const ask = (method, url, { headers = {}, body, send } = {}) => new Promise((ok, no) => {
    const r = request({ port, host: '127.0.0.1', method, path: url, headers: { host: `localhost:${port}`, ...headers } }, (s) => { const b = []; s.on('data', (c) => b.push(c)).on('end', () => ok({ code: s.statusCode, text: Buffer.concat(b).toString(), headers: s.headers })); });
    r.on('error', no); send ? send(r) : r.end(body);
  });
  const post = async (b, headers = { origin: `http://localhost:${port}` }) => { const r = await ask('POST', '/api/action', { headers: { 'content-type': 'application/json', 'x-control': '1', ...headers }, body: JSON.stringify(b) }); return [r.code, r.text]; };
  const w = {
    dir, port, set, ask, post, config: () => JSON.parse(fs.readFileSync(at('config.json'), 'utf8')), get: (url, headers) => ask('GET', url, { headers }), pc: async () => JSON.parse((await ask('GET', '/api/pc')).text), windows: async () => JSON.parse((await ask('GET', '/api/windows')).text),
    cmds: () => fs.readFileSync(at('cmds.log'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)), count: (cmd) => w.cmds().filter((c) => c.cmd === cmd).length,
    log: () => { try { return fs.readFileSync(at('data/flick.log'), 'utf8'); } catch { return ''; } }, output: () => Buffer.concat(output).toString(),
    async until(cond, ms = 10_000) { for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) if (await cond()) return; throw new Error(`waited ${ms} ms for ${cond}\n${w.log()}\n${JSON.stringify(w.cmds())}`); },
  };
  start();
  t.after(async () => { if (child.exitCode === null) { const gone = new Promise((r) => child.once('exit', r)); child.kill(); await gone; } await sleep(100); fs.rmSync(path.dirname(dir), { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  if (wait) await w.until(() => w.get('/healthz').then(() => true, () => false));
  return w;
}
