// Another time for the server, loaded before it with --import: the file "clock" holds what the time was when it was written. Writing it again sets the clock.
import fs from 'node:fs';
import path from 'node:path';

delete process.env.NODE_OPTIONS; // only the server, not the pretend Windows
const Real = Date, file = path.join(process.env.FAKE_DIR, 'clock'); let ahead = 0;
const read = () => { const t = Number(fs.readFileSync(file, 'utf8')); if (t) ahead = t - fs.statSync(file).mtimeMs; /* or it is just being written */ };
read(); setInterval(read, 20).unref();
globalThis.Date = class extends Real { constructor(...a) { a.length ? super(...a) : super(Real.now() + ahead); } static now() { return Real.now() + ahead; } };
