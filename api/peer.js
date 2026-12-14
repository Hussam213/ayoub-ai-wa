// Trusted Network: consent between two AYOUB Ai accounts.
// Rules the server enforces, not the app:
//  - nothing is shared until the other side accepts a request;
//  - a phone number never leaves the server (identity is a random public id);
//  - an invite code can only create a pending request, never a connection;
//  - revoked or expired codes fail closed;
//  - relaying a message requires an accepted connection record.
import { put, get, list } from '@vercel/blob';
import { checkAnyToken, getJwks } from '../lib/img.js';
import { createHash, randomBytes } from 'node:crypto';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });
export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

const AB = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function rnd(n) {
  const b = randomBytes(n); let s = '';
  for (let i = 0; i < n; i++) s += AB[b[i] % AB.length];
  return s;
}
const newId = () => rnd(5) + '-' + rnd(5);
const newCode = () => rnd(4) + '-' + rnd(4) + '-' + rnd(4);
const normCode = (c) => String(c || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const h = (s) => createHash('sha256').update(String(s)).digest('hex').slice(0, 40);
const pairKey = (a, b) => [a, b].sort().join('_');
const now = () => Date.now();

async function rd(key) {
  try {
    const r = await get(key, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}
async function wr(key, obj) {
  await put(key, JSON.stringify(obj), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 0 });
  return obj;
}
async function ls(prefix, limit) {
  try { const r = await list({ prefix, limit: limit || 100 }); return r.blobs || []; } catch { return []; }
}
async function each(prefix, fn, limit) {
  const out = [];
  for (const b of await ls(prefix, limit)) { const v = await rd(b.pathname); if (v) out.push(await fn(v)); }
  return out;
}

// rate limit: max `max` per window for a key
async function limited(kind, id, max, windowMs) {
  const k = 'peer/rl/' + kind + '/' + h(id) + '.json';
  const r = await rd(k);
  const t = now();
  if (!r || t - r.ts > windowMs) { await wr(k, { n: 1, ts: t }); return false; }
  if (r.n >= max) return true;
  await wr(k, { n: r.n + 1, ts: r.ts });
  return false;
}

async function whoami(uid) {
  const k = 'peer/uid/' + uid + '.json';
  let r = await rd(k);
  if (!r) {
    const id = newId();
    r = { id, uid, name: 'مستخدم AYOUB Ai', at: now() };
    await wr(k, r);
    await wr('peer/id/' + id + '.json', { id, uid, name: r.name, at: r.at });
  }
  return r;
}
async function byId(id) { return rd('peer/id/' + id + '.json'); }
async function connState(a, b) {
  const c = await rd('peer/conn/' + pairKey(a, b) + '.json');
  return c ? c.state : 'none';
}
async function setState(me, other, otherName, state, dir) {
  await wr('peer/myconn/' + me + '/' + other + '.json', { other, name: otherName || '', state, dir: dir || 'out', at: now() });
}

export async function POST(request) {
  let b = {};
  try { b = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  let p = null;
  try { p = checkAnyToken(String(b.token || ''), await getJwks()); } catch { p = null; }
  if (!p || !p.sub) return J({ ok: false, error: 'auth', msg: 'سجّل دخولك الأول.' }, 403);
  const uid = String(p.sub);
  const action = String(b.action || 'me');

  try {
    const me = await whoami(uid);

    if (action === 'me') {
      // Remember which public id belongs to the owner, so the assistant endpoint can tell
      // an invited account from a stranger.
      const mail = String(p.email || '').toLowerCase();
      const phone = String(p.phone_number || p.phone || '').replace(/\D/g, '');
      if (mail === 'ayophussam21@gmail.com' || phone === '201032240733') {
        const cur = await rd('peer/owner.json');
        if (!cur || cur.id !== me.id) await wr('peer/owner.json', { id: me.id, at: now() });
      }
      const conns = await each('peer/myconn/' + me.id + '/', (v) => v);
      return J({ ok: true, id: me.id, name: me.name, pending: conns.filter((c) => c.state === 'pending' && c.dir === 'in').length, accepted: conns.filter((c) => c.state === 'accepted').length });
    }

    if (action === 'rename') {
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name) return J({ ok: false, msg: 'اكتب اسم.' }, 400);
      me.name = name;
      await wr('peer/uid/' + uid + '.json', me);
      await wr('peer/id/' + me.id + '.json', { id: me.id, uid, name, at: me.at });
      return J({ ok: true, name });
    }

    if (action === 'invite') {
      const mine = await each('peer/invown/' + me.id + '/', (v) => v);
      const live = mine.filter((i) => !i.revoked && i.exp > now());
      if (live.length >= 10) return J({ ok: false, msg: 'عندك 10 دعوات شغالة. الغي واحدة الأول.' }, 429);
      const code = newCode();
      const rec = { owner: me.id, uid, at: now(), exp: now() + 7 * 86400000, revoked: false, uses: 0, max: 1 };
      await wr('peer/inv/' + h(normCode(code)) + '.json', rec);
      await wr('peer/invown/' + me.id + '/' + h(normCode(code)) + '.json', Object.assign({ code }, rec));
      return J({ ok: true, code, exp: rec.exp, uses: 0, max: rec.max });
    }

    if (action === 'invites') {
      const mine = await each('peer/invown/' + me.id + '/', (v) => ({ code: v.code, exp: v.exp, revoked: !!v.revoked, uses: v.uses || 0, max: v.max || 1 }));
      mine.sort((a, b2) => b2.exp - a.exp);
      return J({ ok: true, invites: mine });
    }

    if (action === 'revoke') {
      const key = b.code ? h(normCode(b.code)) : String(b.key || '');
      const own = await rd('peer/invown/' + me.id + '/' + key + '.json');
      if (!own) return J({ ok: false, msg: 'الدعوة مش موجودة.' }, 404);
      own.revoked = true;
      await wr('peer/invown/' + me.id + '/' + key + '.json', own);
      const inv = await rd('peer/inv/' + key + '.json');
      if (inv) { inv.revoked = true; await wr('peer/inv/' + key + '.json', inv); }
      return J({ ok: true });
    }

    if (action === 'redeem') {
      if (await limited('redeem', uid, 30, 3600000)) return J({ ok: false, msg: 'محاولات كتير. جرّب بعد شوية.' }, 429);
      const code = normCode(b.code);
      const bad = J({ ok: false, msg: 'الكود مش صالح أو انتهى.' }, 200);
      if (code.length < 8) return bad;
      const inv = await rd('peer/inv/' + h(code) + '.json');
      if (!inv || inv.revoked || !(inv.exp > now()) || (inv.uses || 0) >= (inv.max || 1)) return bad;
      if (inv.owner === me.id) return J({ ok: false, msg: 'ده كودك انت.' }, 200);
      const owner = await byId(inv.owner);
      if (!owner) return bad;
      const st = await connState(me.id, owner.id);
      if (st === 'accepted') return J({ ok: true, state: 'accepted', name: owner.name, msg: 'انتوا متصلين بالفعل.' });
      if (st === 'pending') return J({ ok: true, state: 'pending', name: owner.name, msg: 'الطلب موجود بالفعل، مستني موافقته.' });
      await wr('peer/conn/' + pairKey(me.id, owner.id) + '.json', { a: me.id, b: owner.id, state: 'pending', requestedBy: me.id, at: now(), acceptedAt: 0 });
      await setState(me.id, owner.id, owner.name, 'pending', 'out');
      await setState(owner.id, me.id, me.name, 'pending', 'in');
      inv.uses = (inv.uses || 0) + 1;
      await wr('peer/inv/' + h(code) + '.json', inv);
      const own = await rd('peer/invown/' + inv.owner + '/' + h(code) + '.json');
      if (own) { own.uses = inv.uses; await wr('peer/invown/' + inv.owner + '/' + h(code) + '.json', own); }
      return J({ ok: true, state: 'pending', name: owner.name, msg: 'اتبعت طلب اتصال. مش هيتوصل حاجة قبل ما يقبل.' });
    }

    if (action === 'requests' || action === 'connections') {
      const all = await each('peer/myconn/' + me.id + '/', (v) => v);
      const want = action === 'requests' ? (c) => c.state === 'pending' && c.dir === 'in' : (c) => c.state === 'accepted';
      return J({ ok: true, list: all.filter(want).sort((x, y) => (y.at || 0) - (x.at || 0)).map((c) => ({ id: c.other, name: c.name || 'مستخدم AYOUB Ai', at: c.at })) });
    }

    if (action === 'accept' || action === 'decline' || action === 'remove') {
      const other = String(b.id || '');
      if (!/^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(other)) return J({ ok: false, msg: 'طلب غلط.' }, 400);
      const key = 'peer/conn/' + pairKey(me.id, other) + '.json';
      const c = await rd(key);
      if (!c) return J({ ok: false, msg: 'مفيش طلب بالرقم ده.' }, 404);
      const otherRec = await byId(other);
      const otherName = (otherRec && otherRec.name) || '';
      const mineRec = await rd('peer/myconn/' + me.id + '/' + other + '.json');
      if (action === 'accept') {
        if (c.state !== 'pending') return J({ ok: false, msg: 'الطلب مش معلّق.' }, 409);
        if (c.requestedBy === me.id) return J({ ok: false, msg: 'الطلب مش من عنده.' }, 403);
        c.state = 'accepted'; c.acceptedAt = now(); c.acceptedBy = me.id;
        await wr(key, c);
        await setState(me.id, other, (mineRec && mineRec.name) || otherName, 'accepted', 'in');
        await setState(other, me.id, me.name, 'accepted', 'out');
        return J({ ok: true, state: 'accepted' });
      }
      c.state = action === 'decline' ? 'declined' : 'removed';
      c.closedAt = now(); c.closedBy = me.id;
      await wr(key, c);
      await setState(me.id, other, (mineRec && mineRec.name) || otherName, c.state, (mineRec && mineRec.dir) || 'in');
      await setState(other, me.id, me.name, c.state, (mineRec && mineRec.dir) === 'in' ? 'out' : 'in');
      return J({ ok: true, state: c.state });
    }

    if (action === 'send') {
      const other = String(b.to || '');
      const text = String(b.text || '').trim().slice(0, 2000);
      if (!text) return J({ ok: false, msg: 'اكتب رسالة.' }, 400);
      const st = await connState(me.id, other);
      if (st !== 'accepted') return J({ ok: false, error: 'no_consent', msg: 'مفيش اتصال مقبول مع الشخص ده.' }, 403);
      if (await limited('send', uid, 120, 3600000)) return J({ ok: false, msg: 'بعثت كتير. استنى شوية.' }, 429);
      const id = now() + '-' + rnd(4);
      await wr('peer/inbox/' + other + '/' + id + '.json', { from: me.id, name: me.name, text, at: now() });
      return J({ ok: true, id, at: now() });
    }

    if (action === 'inbox') {
      const since = Number(b.since || 0);
      const blobs = await ls('peer/inbox/' + me.id + '/', 100);
      const rows = [];
      for (const bl of blobs.slice(-60)) { const v = await rd(bl.pathname); if (v && v.at > since) rows.push(v); }
      rows.sort((x, y) => x.at - y.at);
      return J({ ok: true, msgs: rows.slice(-50) });
    }

    return J({ ok: false, msg: 'action مش معروف.' }, 400);
  } catch (e) {
    console.error('peer', action, e && e.message);
    return J({ ok: false, msg: 'حصلت مشكلة، جرّب تاني.' }, 502);
  }
}
