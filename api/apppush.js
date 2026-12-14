// App reminders and assistant notes that have to reach the phone even when the app is closed.
//
// Two delivery paths, in this order:
//   1. A push through Firebase Cloud Messaging, if a device token is registered and the service
//      account key is set (see lib/fcm.js). This is the only path that reaches a closed app.
//   2. Catch-up: every item stays in the person's list marked "sent" for three days, and the app
//      asks for what it missed the moment it opens. So nothing is ever lost when push is off, the
//      phone is offline, or Android killed the app.
//
// The phone's own alarm is a third path for reminders he asked for with a time: it fires with no
// server at all. This endpoint is for what the assistant wants to say on its own.
import { put, get } from '@vercel/blob';
import { checkAnyToken, getJwks } from '../lib/img.js';
import { pushTo, pushReady } from '../lib/fcm.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });
export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

const KEEP_MS = 3 * 24 * 3600 * 1000;

async function rd(key) {
  try {
    const r = await get(key, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}

async function wr(key, obj) {
  try {
    await put(key, JSON.stringify(obj), {
      access: 'private', allowOverwrite: true, addRandomSuffix: false,
      contentType: 'application/json', cacheControlMaxAge: 0,
    });
    return true;
  } catch (e) { console.log('apppush write', String((e && e.message) || e).slice(0, 120)); return false; }
}

const keyFor = (uid) => 'app/push/' + String(uid).replace(/[^A-Za-z0-9_-]/g, '') + '.json';

export async function POST(request) {
  let b = {};
  try { b = await request.json(); } catch { return J({ error: 'bad request' }, 400); }

  let p = null;
  try {
    const tok = typeof b.token === 'string' ? b.token : '';
    p = tok ? checkAnyToken(tok, await getJwks()) : null;
  } catch (e) { p = null; }
  if (!p || !p.sub) return J({ error: 'auth', msg: 'الجلسة انتهت. سجّل دخول تاني.' }, 401);

  const uid = String(p.sub);
  const rec = (await rd(keyFor(uid))) || { items: [], device: '', at: 0 };
  const action = String(b.action || '');

  if (action === 'register') {
    rec.device = String(b.device || '').slice(0, 400);
    rec.at = Date.now();
    await wr(keyFor(uid), rec);
    return J({ ok: true, push: pushReady() && !!rec.device });
  }

  if (action === 'add') {
    const at = Number(b.at || 0);
    const text = String(b.text || '').trim().slice(0, 800);
    if (!text) return J({ error: 'text' }, 400);
    const id = String(b.id || 'n' + at);
    rec.items = (rec.items || []).filter((x) => x.id !== id);
    rec.items.push({ id, at: at || Date.now(), text, every: b.every ? 1 : 0, sent: false, made: Date.now() });
    rec.items = rec.items.filter((x) => Date.now() - (x.made || 0) < KEEP_MS).slice(-100);
    await wr(keyFor(uid), rec);
    return J({ ok: true, push: pushReady() && !!rec.device });
  }

  if (action === 'cancel') {
    rec.items = (rec.items || []).filter((x) => x.id !== String(b.id || ''));
    await wr(keyFor(uid), rec);
    return J({ ok: true });
  }

  if (action === 'due') {
    // What the app missed while it was closed: due, not yet delivered to the screen.
    const now = Date.now();
    const due = (rec.items || []).filter((x) => x.at <= now && !x.seen);
    return J({ ok: true, items: due.map((x) => ({ id: x.id, at: x.at, text: x.text, every: x.every })), push: pushReady() && !!rec.device });
  }

  if (action === 'seen') {
    const ids = new Set(Array.isArray(b.ids) ? b.ids.map(String) : []);
    rec.items = (rec.items || []).map((x) => (ids.has(x.id) ? { ...x, seen: true } : x));
    await wr(keyFor(uid), rec);
    return J({ ok: true });
  }

  if (action === 'list') {
    return J({ ok: true, items: rec.items || [], device: !!rec.device, push: pushReady() });
  }

  return J({ error: 'action' }, 400);
}

/** Called by the cron: sends every item that is due and not yet pushed. */
export async function deliverDue() {
  const out = { sent: 0, skipped: 0, failed: 0, push: pushReady() };
  const now = Date.now();
  // The owner's list is the only one that exists today; the loop keeps the shape honest.
  const uids = ['xZZqLBGE7wZs6L1tEl7I284wNmW2'];
  for (const uid of uids) {
    const rec = await rd(keyFor(uid));
    if (!rec || !Array.isArray(rec.items)) continue;
    let changed = false;
    for (const it of rec.items) {
      if (it.at > now) continue;
      if (it.pushed) continue;
      if (!rec.device) { out.skipped++; continue; }
      const r = await pushTo(rec.device, 'تذكير من Aybo', it.text, { id: it.id });
      if (r.ok) { it.pushed = true; out.sent++; changed = true; }
      else { out.failed++; }
    }
    if (changed) await wr(keyFor(uid), rec);
  }
  return out;
}
