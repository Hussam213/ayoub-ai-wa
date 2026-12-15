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
