// Binding a Telegram chat to a signed-in app account. This is not a sign-in: the app must
// already have a verified account, and this only says "this chat belongs to that account".
// One chat binds to one account, the token is single use and dies in ten minutes, and the
// app can unbind at any time.
import { put, get, list } from '@vercel/blob';
import { checkAnyToken, getJwks } from '../../lib/img.js';
import { randomBytes } from 'node:crypto';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });
export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

const TTL_MS = 10 * 60 * 1000;
const bindKey = (uid) => 'appchat/' + uid + '.json';
const tokKey = (t) => 'appbind/' + t + '.json';

async function rd(k) {
  try {
    const r = await get(k, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}
async function wr(k, o) {
  await put(k, JSON.stringify(o), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 0 });
  return o;
}

const BOTU = globalThis.__botu2 || (globalThis.__botu2 = { name: '', at: 0 });
async function botUsername() {
  if (BOTU.name && Date.now() - BOTU.at < 3600e3) return BOTU.name;
  const token = process.env.TG_TOKEN;
  if (!token) return '';
  try {
    const r = await fetch('https://api.telegram.org/bot' + token + '/getMe', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j && j.ok && j.result && j.result.username) { BOTU.name = j.result.username; BOTU.at = Date.now(); return BOTU.name; }
  } catch (e) {}
  return '';
}

async function tgSend(chat, text) {
  const token = process.env.TG_TOKEN;
  if (!token) return false;
  try {
    const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: String(chat), text: String(text).slice(0, 4000), disable_web_page_preview: true }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    return !!j.ok;
  } catch (e) { return false; }
}

export async function POST(request) {
  let b = {};
  try { b = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  let p = null;
  try { p = checkAnyToken(String(b.token || ''), await getJwks()); } catch { p = null; }
  if (!p || !p.sub) return J({ error: 'auth', msg: 'سجّل دخولك الأول.' }, 403);
  const uid = String(p.sub);
  const action = String(b.action || 'status');

  try {
    if (action === 'status') {
      const rec = await rd(bindKey(uid));
      return J({ ok: true, bound: !!(rec && rec.chat), chat: rec && rec.chat ? String(rec.chat) : '', at: (rec && rec.at) || 0 });
    }

    if (action === 'start') {
      const cur = await rd(bindKey(uid));
      if (cur && cur.chat) return J({ ok: false, error: 'already', msg: 'الشات مربوط بالفعل. افصله الأول لو عايز تربط غيره.' }, 409);
      const t = randomBytes(16).toString('hex');
      await wr(tokKey(t), { uid, exp: Date.now() + TTL_MS, chat: 0, used: false, at: Date.now() });
      const bot = await botUsername();
      if (!bot) return J({ ok: false, msg: 'مش قادر أوصل للبوت دلوقتي. جرّب تاني.' }, 502);
      return J({ ok: true, url: 'https://t.me/' + bot + '?start=bind_' + t, token: t, ttl: Math.round(TTL_MS / 1000) });
    }

    if (action === 'poll') {
      const t = String(b.bind || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
      if (t.length !== 32) return J({ ok: false, msg: 'اللينك مش صالح.' }, 400);
      const rec = await rd(tokKey(t));
      if (!rec || rec.uid !== uid) return J({ ok: false, msg: 'اللينك مش صالح أو انتهى.' }, 400);
      if (Date.now() > (rec.exp || 0)) return J({ ok: false, msg: 'اللينك انتهى. اطلب واحد جديد.' }, 400);
      if (!rec.chat) return J({ ok: true, bound: false, msg: 'مستني ما تفتح اللينك في تيليجرام وتدوس Start.' });
      if (!rec.used) {
        await wr(bindKey(uid), { chat: rec.chat, at: Date.now() });
        rec.used = true;
        await wr(tokKey(t), rec);
      }
      return J({ ok: true, bound: true, chat: String(rec.chat) });
    }

    if (action === 'unbind') {
      await wr(bindKey(uid), { chat: 0, at: Date.now() });
      return J({ ok: true, bound: false });
    }

    if (action === 'send') {
      const rec = await rd(bindKey(uid));
      if (!rec || !rec.chat) return J({ ok: false, error: 'unbound', msg: 'مفيش شات مربوط بالحساب ده.' }, 403);
      const text = String(b.text || '').trim().slice(0, 4000);
      if (!text) return J({ ok: false, msg: 'اكتب رسالة.' }, 400);
      const sent = await tgSend(rec.chat, text);
      return sent ? J({ ok: true }) : J({ ok: false, msg: 'مش قادر أبعت على تيليجرام دلوقتي.' }, 502);
    }

    return J({ error: 'action', msg: 'طلب غير معروف' }, 400);
  } catch (e) {
    console.error('appbind', action, e && e.message);
    return J({ error: 'failed', msg: 'حصلت مشكلة، جرّب تاني.' }, 502);
  }
}

// Used by the Telegram webhook: bind a chat to the account that asked for the token.
export async function bindChat(token, chat) {
  const t = String(token || '').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(t)) return { ok: false, why: 'bad-token' };
  const rec = await rd(tokKey(t));
  if (!rec) return { ok: false, why: 'expired' };
  if (rec.used) return { ok: false, why: 'used' };
  if (Date.now() > (rec.exp || 0)) return { ok: false, why: 'expired' };
  if (rec.chat && String(rec.chat) !== String(chat)) return { ok: false, why: 'taken' };
  // one chat belongs to one account
  const all = await list({ prefix: 'appchat/', limit: 100 }).catch(() => ({ blobs: [] }));
  for (const bl of all.blobs || []) {
    const r = await rd(bl.pathname);
    if (r && String(r.chat) === String(chat) && bl.pathname !== bindKey(rec.uid)) {
      return { ok: false, why: 'chat-used' };
    }
  }
  rec.chat = chat;
  await wr(tokKey(t), rec);
  return { ok: true };
}
