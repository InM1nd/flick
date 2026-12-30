// Web push without dependencies: VAPID (RFC 8292) and payload encryption (RFC 8291), so the push service sees only ciphertext.
// Keys and subscribed devices live in push.json next to this file.
import crypto from 'node:crypto';
import { language, translate } from './i18n.mjs';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';

const b64 = (b) => Buffer.from(b).toString('base64url'), un = (s) => Buffer.from(s, 'base64url');
// Only real push services: the address comes from the page, and this PC then posts to it.
const SERVICE = /^(fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/;

export function encrypt(text, { p256dh, auth }, salt = crypto.randomBytes(16), priv = null) {
  const me = crypto.createECDH('prime256v1'); priv ? me.setPrivateKey(priv) : me.generateKeys();
  const mine = me.getPublicKey(), theirs = un(p256dh);
  const kdf = (key, s, info, n) => Buffer.from(crypto.hkdfSync('sha256', key, s, info, n));
  const ikm = kdf(me.computeSecret(theirs), un(auth), Buffer.concat([Buffer.from('WebPush: info\0'), theirs, mine]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', kdf(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), kdf(ikm, salt, 'Content-Encoding: nonce\0', 12));
  const body = Buffer.concat([c.update(text, 'utf8'), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, mine.length]), mine, body]);
}

export function createPush(file, log, dry = false) {
  let st;
  try { st = JSON.parse(readFileSync(file, 'utf8')); } catch (e) {
    if (e.code !== 'ENOENT') log('push.json: ' + e.message);
    st = { key: crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' }), subs: [] };
  }
  const save = () => { writeFileSync(file + '.tmp', JSON.stringify(st)); renameSync(file + '.tmp', file); };
  const key = crypto.createPrivateKey({ key: st.key, format: 'jwk' });
  const pub = b64(Buffer.concat([Buffer.from([4]), un(st.key.x), un(st.key.y)]));
  const bearer = (origin) => {
    const part = (o) => b64(JSON.stringify(o)), head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'mailto:push@example.com' })}`;
    return `vapid t=${head}.${b64(crypto.sign('sha256', Buffer.from(head), { key, dsaEncoding: 'ieee-p1363' }))}, k=${pub}`;
  };
  async function one(s, title, text) {
    const msg = { title: translate(title, s.lang), text: translate(text, s.lang) };
    const r = await fetch(s.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), headers: { Authorization: bearer(new URL(s.endpoint).origin), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '43200', Urgency: 'high' }, body: encrypt(JSON.stringify(msg), s) });
    if (!r.ok) log(`push service: ${r.status} ${(await r.text().catch(() => '')).replace(/\s+/g, ' ').slice(0, 200)}`);
    if (r.status === 404 || r.status === 410) { st.subs = st.subs.filter((x) => x !== s); save(); throw new Error('This device unsubscribed, turn notifications on again'); }
    if (!r.ok) throw new Error(`The notification service answered ${r.status}`);
  }
  return {
    pub, count: () => st.subs.length, has(endpoint, lang) { const s = st.subs.find((x) => x.endpoint === endpoint); if (s && lang && s.lang !== lang) { s.lang = language(lang); save(); } return !!s; },
    async add(sub) {
      const { endpoint, keys: { p256dh, auth } = {} } = sub ?? {};
      let u; try { u = new URL(endpoint); } catch { return false; }
      if (u.protocol !== 'https:' || u.port || !SERVICE.test(u.hostname) || endpoint.length > 1000 || typeof p256dh !== 'string' || typeof auth !== 'string' || un(p256dh).length !== 65 || un(auth).length !== 16) return false;
      const s = { endpoint, p256dh, auth, lang: language(sub.lang) };
      const hello = () => one(s, 'Flick', 'Notifications are on.'); // proves the address works before it is kept
      await hello().catch(() => new Promise((r) => setTimeout(r, 4000)).then(hello)); // the push service may need a moment to learn a new address
      st.subs = [...st.subs.filter((x) => x.endpoint !== endpoint), s].slice(-10); save();
      return true;
    },
    remove(endpoint) { st.subs = st.subs.filter((x) => x.endpoint !== endpoint); save(); },
    async tell(title, text) { // true: at least one device got it
      log(`${dry ? 'dry: ' : ''}notify: ${title}`); if (dry) return true;
      const all = await Promise.allSettled(st.subs.map((s) => one(s, title, text))); for (const r of all) if (r.reason) log('push: ' + r.reason.message);
      return all.some((r) => !r.reason);
    },
  };
}
