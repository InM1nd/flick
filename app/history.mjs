// The last 24 hours for the chart: one value a minute for every line. `at` is the minute of the newest one; null: nothing is known, the PC may have slept.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const DAY = 1440, KEYS = ['temp', 'cpu', 'mem'], minute = (ms) => Math.floor(ms / 60_000);
const good = (h) => Number.isSafeInteger(h?.at) && KEYS.every((k) => Array.isArray(h[k]) && h[k].length === h.mem.length && h[k].length <= DAY && h[k].every((v) => v === null || (Number.isFinite(v) && Math.abs(v) < 1000)));

export function createHistory(file, log) {
  const nothing = () => ({ at: 0, temp: [], cpu: [], mem: [] });
  let h = nothing(), saved = true;
  try { const o = JSON.parse(readFileSync(file, 'utf8')); if (good(o)) h = { at: o.at, temp: o.temp, cpu: o.cpu, mem: o.mem }; else log('history.json: cannot be used'); } catch (e) { if (e.code !== 'ENOENT') log('history.json: ' + e.message); }
  return {
    add(v, now = Date.now()) {
      const m = minute(now), step = h.mem.length ? m - h.at : 1;
      for (const k of KEYS) {
        const a = h[k];
        if (step > 0) a.push(...Array(Math.min(step - 1, DAY)).fill(null)); else a.length = Math.max(0, a.length + step - 1); // the same minute again, or the clock went back: what is there from then on is replaced
        a.push(v[k] ?? null); a.splice(0, a.length - DAY);
      }
      h.at = m; saved = false;
    },
    view: (now = Date.now()) => ({ now: minute(now), ...h }),
    save() { if (saved) return; try { writeFileSync(file + '.tmp', JSON.stringify(h)); renameSync(file + '.tmp', file); saved = true; } catch (e) { log('history.json: ' + e.message); } },
    clear() { if (h.mem.length) { rmSync(file, { force: true }); h = nothing(); saved = true; } },
  };
}
