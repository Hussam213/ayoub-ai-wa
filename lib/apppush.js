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
import { pushTo, pushReady } from './fcm.js';

const KEEP_MS = 3 * 24 * 3600 * 1000;

async function rd(key) {
  try {
    const r = await get(key, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}

let lastErr = '';
async function wr(key, obj) {
  try {
    await put(key, JSON.stringify(obj), {
      access: 'private', allowOverwrite: true, addRandomSuffix: false,
      contentType: 'application/json', cacheControlMaxAge: 0,
    });
    return true;
  } catch (e) {
    lastErr = String((e && e.message) || e).slice(0, 200);
    console.log('apppush write', lastErr);
    return false;
  }
}

const keyFor = (uid) => 'app/push/' + String(uid).replace(/[^A-Za-z0-9_-]/g, '') + '.json';

/**
 * One action per call, on behalf of one verified account. The caller (api/appchat.js) has already
 * checked the token; this only reads and writes that person's list.
 */
export async function pushAction(uid, b) {
  const rec = (await rd(keyFor(uid))) || { items: [], device: '', at: 0 };
  const action = String(b.action || '');

  if (action === 'register') {
    rec.device = String(b.device || '').slice(0, 400);
    rec.at = Date.now();
    await wr(keyFor(uid), rec);
    return { ok: true, push: pushReady() && !!rec.device };
  }

  if (action === 'add') {
    const at = Number(b.at || 0);
    const text = String(b.text || '').trim().slice(0, 800);
    if (!text) return { error: 'text' };
    const id = String(b.id || 'n' + at);
    rec.items = (rec.items || []).filter((x) => x.id !== id);
    rec.items.push({ id, at: at || Date.now(), text, every: b.every ? 1 : 0, sent: false, made: Date.now() });
    rec.items = rec.items.filter((x) => Date.now() - (x.made || 0) < KEEP_MS).slice(-100);
    const saved = await wr(keyFor(uid), rec);
    // If the store refused the write, say so instead of confirming a reminder that is not there.
    return saved ? { ok: true, push: pushReady() && !!rec.device } : { error: 'store', msg: 'مش قادر أحفظ التذكير دلوقتي. جرّب تاني بعد شوية.' };
  }

  if (action === 'cancel') {
    rec.items = (rec.items || []).filter((x) => x.id !== String(b.id || ''));
    await wr(keyFor(uid), rec);
    return { ok: true };
  }

  if (action === 'due') {
    const now = Date.now();
    const due = (rec.items || []).filter((x) => x.at <= now && !x.seen);
    return { ok: true, items: due.map((x) => ({ id: x.id, at: x.at, text: x.text, every: x.every })), push: pushReady() && !!rec.device };
  }

  if (action === 'seen') {
    const ids = new Set(Array.isArray(b.ids) ? b.ids.map(String) : []);
    rec.items = (rec.items || []).map((x) => (ids.has(x.id) ? { ...x, seen: true } : x));
    await wr(keyFor(uid), rec);
    return { ok: true };
  }

  // A one-word health check for this store: does a write actually persist, and does a read see
  // it? Without this a failed write looks like success and reminders vanish quietly.
  if (action === 'diag') {
    const probe = { at: Date.now(), probe: 'x' };
    const wrote = await wr(keyFor(uid), { ...rec, probe });
    const back = await rd(keyFor(uid));
    return { ok: true, key: keyFor(uid), wrote, seen: !!(back && back.probe), err: lastErr };
  }

  if (action === 'list') {
    return { ok: true, items: rec.items || [], device: !!rec.device, push: pushReady() };
  }

  return { error: 'action' };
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
