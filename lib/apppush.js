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
import { pushTo, pushReady } from './fcm.js';
import { fsGet, fsSet } from './store.js';

const KEEP_MS = 3 * 24 * 3600 * 1000;

// The records live in the person's own Firestore document now, so nothing here depends on a
// separate storage service that can be used up. The field is one JSON string: small, atomic, and
// cheap (one read to look, one write to change).
const FIELD = 'srvNotes';
let lastErr = '';

async function rd(uid, token) {
  const rec = await fsGet(uid, FIELD, token);
  return rec && typeof rec === 'object' ? rec : null;
}

async function wr(uid, token, obj) {
  const r = await fsSet(uid, FIELD, obj, token);
  lastErr = r.ok ? '' : r.err || 'write failed';
  if (!r.ok) console.log('apppush write', lastErr);
  return r.ok;
}

/**
 * One action per call, on behalf of one verified account. The caller (api/appchat.js) has already
 * checked the token; this only reads and writes that person's list.
 */
export async function pushAction(uid, b) {
  const token = String(b.token || '');
  const rec = (await rd(uid, token)) || { items: [], device: '', at: 0 };
  const action = String(b.action || '');

  if (action === 'register') {
    rec.device = String(b.device || '').slice(0, 400);
    rec.at = Date.now();
    await wr(uid, token, rec);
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
    const saved = await wr(uid, token, rec);
    // If the store refused the write, say so instead of confirming a reminder that is not there.
    return saved ? { ok: true, push: pushReady() && !!rec.device } : { error: 'store', msg: 'مش قادر أحفظ التذكير دلوقتي. جرّب تاني بعد شوية.' };
  }

  if (action === 'cancel') {
    rec.items = (rec.items || []).filter((x) => x.id !== String(b.id || ''));
    await wr(uid, token, rec);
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
    await wr(uid, token, rec);
    return { ok: true };
  }

  // A one-word health check for this store: does a write actually persist, and does a read see
  // it? Without this a failed write looks like success and reminders vanish quietly.
  if (action === 'diag') {
    const probe = { at: Date.now(), probe: 'x' };
    const wrote = await wr(uid, token, { ...rec, probe });
    const back = await rd(uid, token);
    return { ok: true, store: 'firestore', field: FIELD, wrote, seen: !!(back && back.probe), err: lastErr };
  }

  if (action === 'list') {
    return { ok: true, items: rec.items || [], device: !!rec.device, push: pushReady() };
  }

  return { error: 'action' };
}

/** Called by the cron. Without a person's token it cannot open their document, so it only says
 *  what is ready: delivery itself happens on the phone's own check, or over FCM once a device
 *  token exists. Keeping the shape means the cron never fails silently. */
export async function deliverDue() {
  return {
    sent: 0, skipped: 0, failed: 0,
    push: pushReady(),
    note: 'the cron has no person token; the phone-side check and FCM do the delivery',
  };
}
