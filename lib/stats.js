// Usage stats (no message content): per-user profile name, masked id, first/last seen, counts; per-day totals.
import { createPublicKey, verify } from 'node:crypto';

const ADMIN = 'ayophussam21@gmail.com';
const PROJECT = 'ayoub-ai-chat';
const PATH = 'stats/index.json';
const S = globalThis.__stats || (globalThis.__stats = { data: null });

export function dayKey(ts) {
  return new Date(ts).toLocaleDateString('en-CA', { timeZone: 'Africa/Cairo' });
}

export function mask(phone, uid) {
  const p = String(phone || '').replace(/\D/g, '');
  if (p.length >= 8) return '+' + p.slice(0, 3) + '•'.repeat(Math.max(3, p.length - 6)) + p.slice(-3);
  const u = String(uid || phone || '');
  if (u.length > 6) return u.slice(0, 3) + '•'.repeat(Math.min(8, u.length - 5)) + u.slice(-2);
  return '•••';
}

export async function loadStats(force = true) {
  if (S.data && !force) return S.data;
  let d = { v: 1, users: {}, days: {} };
  try {
    const { get } = await import('@vercel/blob');
    const r = await get(PATH, { access: 'private', useCache: false });
    if (r && r.statusCode === 200) {
      const j = JSON.parse(await new Response(r.stream).text());
      if (j && j.users && j.days) d = j;
    }
  } catch (e) { console.log('stats load', String(e.message || e).slice(0, 120)); }
  if (d.users) S.data = d;
  return d;
}

export async function recordUse(key, name, phone, uid, ts, extra) {
  try {
    const d = await loadStats();
    const day = dayKey(ts);
    const isNew = !d.users[key];
    const u = d.users[key] || (d.users[key] = { f: ts, c: 0 });
    if (name) u.n = String(name).slice(0, 60);
    u.m = mask(phone, uid);
    if (extra && extra.t !== undefined) u.t = String(extra.t).slice(0, 40);
    if (extra && extra.g) u.g = String(extra.g).slice(0, 60);
    const pd = String(phone || '').replace(/\D/g, '');
    if (pd.length >= 7) u.p = pd;
    u.l = ts;
    u.c = (u.c || 0) + 1;
    const dd = d.days[day] || (d.days[day] = { m: 0, u: 0, k: [] });
    dd.m += 1;
    if (isNew) dd.u += 1;
    if (!dd.k.includes(key) && dd.k.length < 5000) dd.k.push(key);
    const keys = Object.keys(d.days).sort();
    while (keys.length > 120) delete d.days[keys.shift()];
    const { put } = await import('@vercel/blob');
    await put(PATH, JSON.stringify(d), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 });
  } catch (e) { console.log('stats save', String(e.message || e).slice(0, 160)); }
}

export function b64u(s) { return Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }

export function checkToken(token, jwks, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let h, p;
  try { h = JSON.parse(b64u(parts[0]).toString()); p = JSON.parse(b64u(parts[1]).toString()); } catch { return null; }
  if (h.alg !== 'RS256') return null;
  const jwk = (jwks.keys || []).find(k => k.kid === h.kid);
  if (!jwk) return null;
  let ok = false;
  try { ok = verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), createPublicKey({ key: jwk, format: 'jwk' }), b64u(parts[2])); } catch { return null; }
  if (!ok) return null;
  const t = Math.floor(now / 1000);
  if (p.iss !== 'https://securetoken.google.com/' + PROJECT || p.aud !== PROJECT) return null;
  if (!p.sub || !(p.exp > t) || !(p.iat <= t + 60)) return null;
  if (String(p.email || '').toLowerCase() !== ADMIN || p.email_verified !== true) return null;
  if (p.firebase?.sign_in_provider !== 'google.com') return null;
  return p;
}

let jwksCache = { at: 0, v: null };
export async function getJwks() {
  if (jwksCache.v && Date.now() - jwksCache.at < 3600000) return jwksCache.v;
  const r = await fetch('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com', { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new Error('jwks ' + r.status);
  jwksCache = { at: Date.now(), v: await r.json() };
  return jwksCache.v;
}
