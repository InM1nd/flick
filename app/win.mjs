// Starting Windows programs. No shell anywhere, and values go to PowerShell as JSON on stdin, so nothing in config.json can become a command.
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const APP = path.dirname(fileURLToPath(import.meta.url));
const SYS = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\`;
export const PS = `${SYS}WindowsPowerShell\\v1.0\\powershell.exe`, WSL = `${SYS}wsl.exe`, SHUTDOWN = `${SYS}shutdown.exe`, POWERCFG = `${SYS}powercfg.exe`;
export const script = (name) => ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(APP, name)];
// Tests put a stand-in for Windows here, see test/fake.mjs.
const FAKE = process.env.FLICK_FAKE;
export const tool = (exe, args) => (FAKE ? [process.execPath, [FAKE, path.win32.basename(exe), ...args]] : [exe, args]);

export function run(exe, args, timeout, { env = process.env, input } = {}) {
  return new Promise((resolve) => {
    const p = execFile(...tool(exe, args), { timeout, env, cwd: APP, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({ ok: !err, code: err ? err.code : 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? ''), error: err ? (err.killed ? 'timeout' : String(err.message).split('\n')[0]) : null });
    });
    p.stdin?.on('error', () => {}); p.stdin?.end(input);
  });
}
export async function must(exe, args, timeout, more) {
  const r = await run(exe, args, timeout, more);
  if (!r.ok) throw new Error(r.error === 'timeout' ? 'Windows did not answer in time' : (r.stderr.trim() || r.stdout.trim()).split('\n').slice(-3).join('\n') || r.error);
  return r.stdout;
}
// One command for oneshot.ps1, one answer.
export async function once(cmd, data = {}, timeout = 40_000) {
  const r = await run(PS, script('oneshot.ps1'), timeout, { input: JSON.stringify({ cmd, ...data }) + '\n' });
  if (r.error === 'timeout') throw new Error('Windows did not answer in time');
  let a; try { a = JSON.parse(r.stdout.trim().split('\n').at(-1)); } catch { throw new Error((r.stderr.trim() || r.error || 'Windows did not answer').slice(0, 300)); }
  if (!a.ok) throw new Error(a.error);
  return a;
}
export const background = (exe, args) => spawn(...tool(exe, args), { detached: true, stdio: 'ignore', windowsHide: true }).on('error', () => {}).unref();
// The way Windows programs read their command line back (CommandLineToArgvW).
export const commandLine = (args) => args.map((a) => (a !== '' && !/[\s"]/.test(a) ? a : `"${a.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`)).join(' ');
export function splitLine(line) { // and back: the arguments of a Start menu entry
  const out = []; let cur = null, quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '\\') { let n = 1; while (line[i + n] === '\\') n++; if (line[i + n] === '"') { cur = (cur ?? '') + '\\'.repeat(n >> 1); if (n % 2) { cur += '"'; i += n; } else i += n - 1; } else { cur = (cur ?? '') + '\\'.repeat(n); i += n - 1; } }
    else if (c === '"') { quoted = !quoted; cur ??= ''; }
    else if (/[ \t]/.test(c) && !quoted) { if (cur !== null) out.push(cur); cur = null; }
    else cur = (cur ?? '') + c;
  }
  if (cur !== null) out.push(cur);
  return out;
}
