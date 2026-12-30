// Files sent from the phone: multipart/form-data goes straight to the disk, so the size does not matter.
// The page and the Android app HTTP Shortcuts both send this format.
import { randomBytes } from 'node:crypto';
import { open, rename, rm } from 'node:fs/promises';
import path from 'node:path';

// The name comes from outside: it must stay a plain file name in our folder that Windows accepts.
export function safeName(raw) {
  let s = raw.replace(/%0D|%0A|%22/gi, '_').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[<>:"|?*]/g, '_').trim().replace(/[. ]+$/, '');
  if (/^(con|prn|aux|nul|conin\$|conout\$|com[\d¹²³]|lpt[\d¹²³])\s*(\.|$)/i.test(s)) s = '_' + s;
  const ext = path.win32.extname(s).slice(0, 20);
  return (s.length > 150 ? s.slice(0, 150 - ext.length) + ext : s) || 'file';
}
// Never replaces a file that is already there: takes the free name first, then moves the finished file onto it.
async function place(tmp, dir, name) {
  const ext = path.win32.extname(name), base = name.slice(0, name.length - ext.length);
  for (let n = 1; ; n++) {
    const file = n === 1 ? name : `${base} (${n})${ext}`, to = path.join(dir, file);
    try { await (await open(to, 'wx')).close(); } catch (e) { if (e.code === 'EEXIST' && n < 10_000) continue; throw e; }
    for (let t = 0; ; t++) { // an antivirus may hold a new file for a moment
      try { await rename(tmp, to); break; } catch (e) { if (t < 10 && ['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) { await new Promise((r) => setTimeout(r, 300)); continue; } await rm(to, { force: true }); throw e; }
    }
    return file;
  }
}
export const PART = /^flick-[0-9a-f]{12}\.part$/;
// Returns the names of the saved files. A file that did not arrive whole is removed.
export async function receive(stream, type, dir) {
  const b = /^multipart\/form-data\s*;.*?boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type ?? ''), saved = [];
  if (!b) throw new Error('The file did not arrive');
  const mark = Buffer.from(`\r\n--${b[1] ?? b[2]}`);
  let buf = Buffer.from('\r\n'), state = 'skip', out = null; // out: { fh, tmp, name }
  const write = async (d) => { for (let o = 0; out && o < d.length;) o += (await out.fh.write(d, o)).bytesWritten; };
  try {
    for await (const chunk of stream) {
      if (state === 'end') continue;
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (state === 'head') {
          const i = buf.indexOf('\r\n\r\n');
          if (i < 0) { if (buf.length > 16_384) throw new Error('The file did not arrive'); break; }
          const name = /^content-disposition:.*?;\s*filename="([^"\r\n]*)"/im.exec(buf.toString('utf8', 0, i))?.[1];
          buf = buf.subarray(i + 4); state = 'data';
          if (name) { const tmp = path.join(dir, `flick-${randomBytes(6).toString('hex')}.part`); out = { fh: await open(tmp, 'wx'), tmp, name: safeName(name) }; }
        }
        const i = buf.indexOf(mark), end = i < 0 ? Math.max(0, buf.length - mark.length) : i;
        if (i >= 0 && buf.length < i + mark.length + 2) break;
        if (state === 'data' && end > 0) await write(buf.subarray(0, end));
        if (i < 0) { buf = buf.subarray(end); break; }
        if (out) { const o = out; await o.fh.close(); out = null; try { saved.push(await place(o.tmp, dir, o.name)); } catch (e) { await rm(o.tmp, { force: true }); throw e; } }
        const next = buf.toString('latin1', i + mark.length, i + mark.length + 2);
        buf = buf.subarray(i + mark.length + 2); state = next === '--' ? 'end' : 'head';
        if (state === 'end') break;
        if (next !== '\r\n') throw new Error('The file did not arrive');
      }
    }
    if (state !== 'end') throw new Error('The file did not arrive in full');
    return saved;
  } finally { if (out) { await out.fh.close().catch(() => {}); await rm(out.tmp, { force: true }); } }
}
