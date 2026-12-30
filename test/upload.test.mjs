// The receiver against bodies made by Node's own FormData and by a copy of HTTP Shortcuts' format, cut into random pieces
import { receive, safeName, PART } from '../app/upload.mjs'; import fs from 'node:fs'; import os from 'node:os'; import test from 'node:test'; import path from 'node:path'; import assert from 'node:assert/strict'; import { randomBytes } from 'node:crypto';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'flick-up-')), D = 'multipart/form-data; boundary=';
async function* cut(b, max) { for (let i = 0; i < b.length;) { const n = 1 + Math.floor(Math.random() * max); yield b.subarray(i, i + n); i += n; } }
const nasty = (b) => Buffer.concat([Buffer.from('\r\n--'), randomBytes(500), Buffer.from(`\r\n--${b.slice(0, -1)}`), Buffer.from('\r\n\r\n--'), randomBytes(200_000), Buffer.from('\r')]);
test('files arrive whole or not at all', async () => {
for (let k = 0; k < 40; k++) {
  const f = new FormData(), A = nasty('----formdata-undici-0'), n = ['фото "1".jpg', 'пусто.txt', 'x.bin'];
  f.append('note', 'text'); f.append('file', new File([A], n[0])); f.append('file', new File([], n[1])); f.append('file', new File([randomBytes(k)], n[2]));
  const r = new Response(f), b = Buffer.from(await r.arrayBuffer()), d = fs.mkdtempSync(dir + '/a');
  const got = await receive(cut(b, k < 3 ? 1 + k : 70_000), r.headers.get('content-type'), d);
  assert.deepEqual(got, ['фото _1_.jpg', 'пусто.txt', 'x.bin']); assert.ok(fs.readFileSync(path.join(d, got[0])).equals(A)); assert.equal(fs.statSync(path.join(d, got[1])).size, 0); assert.equal(fs.statSync(path.join(d, got[2])).size, k); assert.equal(fs.readdirSync(d).length, 3);
}
const B = '----53014704754052338', app = (name, data) => Buffer.concat([Buffer.from(`\r\n\r\n--${B}\r\nContent-Disposition: form-data; name="file[]"; filename="${name}"\r\nContent-Type: image/jpeg\r\n\r\n`), data, Buffer.from(`\r\n--${B}--\r\n`)]);
const X = nasty(B), d = fs.mkdtempSync(dir + '/b');
for (const want of ['IMG 1.jpg', 'IMG 1 (2).jpg', 'IMG 1 (3).jpg']) { assert.deepEqual(await receive(cut(app('IMG 1.jpg', X), 9000), D + B, d), [want]); assert.ok(fs.readFileSync(path.join(d, want)).equals(X)); }
// cut off in the middle, connection error, wrong type, no file: an error or nothing, and no leftovers
const whole = app('v.mp4', X), e = fs.mkdtempSync(dir + '/c');
for (const n of [0, 1, 40, 150, 5000, whole.length - 5, whole.length - 4]) await assert.rejects(receive(cut(whole.subarray(0, n), 3000), D + B, e), /did not arrive in full/, 'cut at ' + n);
await assert.rejects(receive((async function* () { yield whole.subarray(0, 90_000); throw new Error('aborted'); })(), D + B, e), /aborted/);
await assert.rejects(receive(cut(whole, 100), 'text/plain', e), /did not arrive$/);
await assert.rejects(receive(cut(Buffer.concat([Buffer.from(`--${B}\r\n`), Buffer.alloc(99_999, 65)]), 9000), D + B, e), /did not arrive$/);
const t = new Response((() => { const f = new FormData(); f.append('a', 'b'); return f; })()); assert.deepEqual(await receive(t.body, t.headers.get('content-type'), e), []);
assert.deepEqual(fs.readdirSync(e), []);
for (const [a, b] of [['../../x.txt', 'x.txt'], ['..\\..\\Startup\\a.bat', 'a.bat'], ['C:\\x\\y.txt', 'y.txt'], ['a.txt:hidden', 'a.txt_hidden'], ['CON', '_CON'], ['nul.txt', '_nul.txt'], ['COM1.log', '_COM1.log'], ['..', 'file'], ['', 'file'], ['x.txt. . ', 'x.txt'], ['a\u202egpj.exe', 'agpj.exe'], ['что?*<>|.pdf', 'что_____.pdf'], ['.gitignore', '.gitignore'], ['a%22b%0D%0A.txt', 'a_b__.txt'], ['controller.js', 'controller.js']]) assert.equal(safeName(a), b);
assert.equal(safeName('я'.repeat(300) + '.jpeg').length, 150); assert.ok(safeName('я'.repeat(300) + '.jpeg').endsWith('.jpeg')); assert.ok(PART.test('flick-0123456789ab.part') && !PART.test('flick-video.part'));
fs.rmSync(dir, { recursive: true });
});
