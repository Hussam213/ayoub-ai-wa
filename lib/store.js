// Small server-side store that lives in the person's own Firestore document.
//
// Vercel's Blob store is a free-tier service that can be used up; when it is, everything that
// depended on it stops. Firestore is already the app's database (the chat itself lives there), so
// the server keeps its small records in the same place, under the same rules, using the signed-in
// person's own ID token: no service-account key, no new account, no card.
//
// Only two paths are writable with a user token, so everything small goes in one string field on
// the chat document, and messages go in the messages subcollection the app already uses.

const PROJ = process.env.FB_PROJECT || 'ayoub-ai-chat';
const docUrl = (uid) =>
  'https://firestore.googleapis.com/v1/projects/' + PROJ + '/databases/(default)/documents/users/' +
  encodeURIComponent(uid) + '/chats/app';

export async function fsGet(uid, field, token) {
  if (!uid || !token) return null;
  try {
    const r = await fetch(docUrl(uid) + '?mask.fieldPaths=' + encodeURIComponent(field), {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(12000),
    });
    if (r.status !== 200) return null;
    const j = await r.json();
    const v = j && j.fields && j.fields[field] && j.fields[field].stringValue;
    return v ? JSON.parse(v) : null;
  } catch (e) {
    console.log('store read', String((e && e.message) || e).slice(0, 120));
    return null;
  }
}

/**
 * The browser seconds spent on one day. Kept as a number field on the same document, so Firestore
 * itself does the increment: two tasks finishing at once cannot overwrite each other, because there
 * is no read-modify-write anywhere in this path.
 */
const dayField = (day) => 'browserSeconds_' + String(day || '').replace(/[^0-9-]/g, '');

export async function browserSecondsGet(uid, day, token) {
  if (!uid || !token) return null;   // unknown, not zero: a failed read must never stop a task
  try {
    const r = await fetch(docUrl(uid) + '?mask.fieldPaths=' + encodeURIComponent(dayField(day)), {
      headers: { authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(8000),
    });
    if (r.status !== 200) return null;
    const j = await r.json();
    const f = j && j.fields && j.fields[dayField(day)];
    if (!f) return 0;
    const n = f.integerValue != null ? Number(f.integerValue)
      : (f.doubleValue != null ? Number(f.doubleValue) : 0);
    return Number.isFinite(n) ? n : null;
  } catch (e) {
    console.log('budget read', String((e && e.message) || e).slice(0, 120));
    return null;
  }
}

/** Adds what a task actually cost. Best effort: a failed count never fails a task. */
export async function browserSecondsAdd(uid, day, seconds, token) {
  const add = Math.max(1, Math.round(Number(seconds) || 0));
  if (!uid || !token || !(add > 0)) return false;
  try {
    const name = 'projects/' + PROJ + '/databases/(default)/documents/users/'
      + encodeURIComponent(uid) + '/chats/app';
    const r = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJ
      + '/databases/(default)/documents:commit', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({
        writes: [{
          transform: {
            document: name,
            fieldTransforms: [{ fieldPath: dayField(day), increment: { integerValue: String(add) } }],
          },
        }],
      }),
      signal: AbortSignal.timeout(8000),
    });
    return r.status === 200;
  } catch (e) {
    console.log('budget write', String((e && e.message) || e).slice(0, 120));
    return false;
  }
}

export async function fsSet(uid, field, obj, token) {
  if (!uid || !token) return { ok: false, err: 'no token' };
  try {
    const r = await fetch(docUrl(uid) + '?updateMask.fieldPaths=' + encodeURIComponent(field), {
      method: 'PATCH',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ fields: { [field]: { stringValue: JSON.stringify(obj) } } }),
      signal: AbortSignal.timeout(12000),
    });
    if (r.status === 200) return { ok: true };
    return { ok: false, err: 'HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120) };
  } catch (e) {
    return { ok: false, err: String((e && e.message) || e).slice(0, 120) };
  }
}
