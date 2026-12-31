// Every text the page or the server shows exists in every language, and i18n.mjs holds nothing that is no longer used.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LANGUAGES, TEXTS, translate } from '../app/i18n.mjs';

const read = (f) => readFileSync(new URL('../app/' + f, import.meta.url), 'utf8');
// Texts are written as t`… ${x}` and may be nested, so the source is walked, not matched.
export function templates(src, tag) {
  const found = [];
  (function walk(from, to) {
    for (let i = from; i < to; i++) {
      if (src[i] !== '`') continue;
      const mine = tag(src, i); let key = '', n = 0, j = i + 1;
      for (; src[j] !== '`'; j++) {
        if (src[j] === '\\') { key += src[++j]; continue; }
        if (src[j] !== '$' || src[j + 1] !== '{') { key += src[j]; continue; }
        const start = j + 2; let deep = 1, k = start;
        for (; deep; k++) { if (src[k] === '`') k = skip(k); else if (src[k] === '{') deep++; else if (src[k] === '}') deep--; }
        walk(start, k - 1); key += `{${n++}}`; j = k - 1;
      }
      if (mine) found.push(key);
      i = j;
    }
  })(0, src.length);
  function skip(i) { for (let j = i + 1; ; j++) { if (src[j] === '\\') j++; else if (src[j] === '`') return j; else if (src[j] === '$' && src[j + 1] === '{') { let deep = 1; for (j += 2; deep; j++) { if (src[j] === '`') j = skip(j); else if (src[j] === '{') deep++; else if (src[j] === '}') deep--; } j--; } } }
  return found;
}
const page = read('index.html'), script = page.slice(page.indexOf('<script type="module">')), str = `(?:'([^'\\n]+)'|"([^"\\n]+)")`;
const used = new Set([
  ...templates(script, (s, i) => /(^|[^\w$])t$/.test(s.slice(Math.max(0, i - 2), i))),
  ...[...script.matchAll(new RegExp(`[^\\w$]t\\(${str}\\)`, 'g'))].map((m) => m[1] ?? m[2]),
  ...[...page.matchAll(/data-(?:aria|hint)="([^"]+)"/g)].map((m) => m[1]),
  ...[...page.matchAll(/<(\w+)[^>]* data-t(?: hidden)?>([^<]+)</g)].map((m) => m[2]),
]);
used.delete('… {0}'); // the example in a comment
assert.ok(used.size > 150, 'the scanner works');
const missing = [...used].filter((k) => /[a-z]{2}/i.test(k.replace(/\{\d\}/g, '')) && !Object.hasOwn(TEXTS, k));

// What the server says: answers, errors, reasons to wait, notifications. Tried out as they arrive, with the values inside.
const server = ['server.mjs', 'pc.mjs', 'push.mjs', 'upload.mjs', 'win.mjs', 'config.mjs', 'services.mjs', 'inside.mjs', 'history.mjs'].map(read).join('\n');
const answers = [...server.matchAll(/return \[(?:4\d\d), (?:\/\*.*?\*\/ )?(?:'([^']+)'|"([^"]+)")\]/g), ...server.matchAll(/(?:say|stop|Error)\((?:'([^']+)'|"([^"]+)")(?:, me)?\)/g), ...server.matchAll(/HERE_ONLY = \[403, '([^']+)'/g)].map((m) => m[1] ?? m[2]).filter((x) => !['idle', 'too large'].includes(x)); // those two never leave the server
assert.ok(answers.length > 25, 'the scanner works');
const busy = ['a file from the phone', 'maybe a game (could not check)', 'Windows (could not check)', 'someone is at the PC', 'a full-screen app', 'music or video', 'the graphics card is busy'];
const linux = ['an action in Linux', 'Linux (could not check what is running in it)', 'Linux is off', 'Linux gave no reason', 'Linux did not answer', 'The log is empty', 'No such service', 'Could not read the login', 'Logins are shown only at the Tailscale address of Flick', 'A backup is running, try again in a minute'];
const sent = [...answers, ...busy, ...linux, ...['go to sleep', 'turn off', 'restart'].map((d) => `The PC did not ${d}. An open app may have blocked it.`), ...['goes to sleep', 'turns off', 'restarts'].map((d) => `The PC ${d} in a minute`), 'Everything is done.', 'Space is running low.', 'It is almost full. Free up some space soon.', 'You can cancel in Flick.', 'Notifications are on.', 'a Steam game', 'Something is still switching', 'reason unknown',
  'WebView2 (windows inside apps)', 'Windows Defender', 'Windows services', 'File Explorer', 'Desktop (dwm)', 'Windows Search', 'Search indexer', 'Task Manager'];
const inside = [`Running now: ${busy.join(', ')}. Tap again to continue anyway.`, `Running now: ${busy.join(', ')}`, 'Mode “Play” starts in a minute', 'Mode “Work” did not start', 'Linux did not turn off: reason unknown', 'Linux did not start: timeout', 'The PC did not go to sleep: Windows did not answer', 'game Star Hopper', 'Virtual machine (vmmem)', 'Saved on the PC: Off', 'Files saved on the PC: 3', 'The notification service answered 500', 'config.json has a mistake, fix it first: x', 'Docker is not answering: timeout', 'maybe Off (could not check)', 'backup: Off', 'Crashes and starts again. x', 'Stopped working: Off', 'Finished: Off', 'Waiting for you: Off', 'Drive D: 103 GB left'];
for (const lang of Object.keys(LANGUAGES).filter((l) => l !== 'en')) for (const s of [...sent, ...inside]) if (translate(s, lang) === s || /[a-z]{4}/i.test(translate(s, lang).replace(/Linux|Docker|Windows|Steam|Flick|WebView2|Tailscale|vmmem|Star Hopper|config\.json|timeout|http(s)?|Off/g, ''))) missing.push(`${lang}: ${s} -> ${translate(s, lang)}`);
assert.equal(translate('Saved on the PC: Off', 'uk'), 'Файл збережено на ПК: Off', 'a file name is not a text'); assert.equal(translate('something at 5', 'ru'), 'something at 5'); assert.equal(translate('Off', 'de'), 'Off');

const all = page + server, unused = Object.keys(TEXTS).filter((k) => !used.has(k) && !sent.includes(k) && !all.includes(`'${k}'`) && !all.includes(`"${k}"`) && !inside.some((s) => new RegExp('^' + k.replace(/[()]/g, '\\$&').replace(/\{\d\}/g, '.*') + '$').test(s)));
const holes = (s) => (s.match(/\{\d\}/g) ?? []).sort().join(), uneven = Object.entries(TEXTS).filter(([k, v]) => v.length !== Object.keys(LANGUAGES).length - 1 || v.some((x) => !x || holes(x) !== holes(k))).map(([k]) => k);
const mixed = Object.entries(TEXTS).filter(([, [ru, uk]]) => /[іїєґ]/i.test(ru) || /[ыэъё]/i.test(uk)).map(([k]) => k);
assert.deepEqual({ missing, unused, uneven, mixed }, { missing: [], unused: [], uneven: [], mixed: [] });
console.log(Object.keys(TEXTS).length, 'texts in', Object.keys(LANGUAGES).length, 'languages');
