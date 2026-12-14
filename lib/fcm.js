// Firebase Cloud Messaging, server side, on the free tier.
//
// The key this needs is a Firebase service account: Project settings -> Service accounts ->
// Generate new private key. It is a JSON file with a private key in it. It goes into a Vercel
// environment variable (FCM_SA, the whole JSON base64-encoded), never into the repo, and it is
// used for one thing only: signing the short-lived OAuth token that lets this server post a
// message to the person's own device.
//
// Without it, nothing here runs and nothing else breaks: the app still gets everything the next
// time it opens (see the catch-up path), and reminders scheduled on the phone still fire.
import { createSign } from 'node:crypto';

let cached = { token: '', exp: 0 };

function serviceAccount() {
  const raw = process.env.FCM_SA || '';
  if (!raw) return null;
  try {
    const json = raw.trim().startsWith('{') ? raw : Buffer.from(raw, 'base64').toString('utf8');
    const sa = JSON.parse(json);
    if (!sa.client_email || !sa.private_key || !sa.project_id) return null;
    return sa;
  } catch (e) {
    return null;
  }
}

export function pushReady() { return !!serviceAccount(); }

async function accessToken() {
  const sa = serviceAccount();
  if (!sa) return '';
  if (cached.token && cached.exp > Date.now() + 60000) return cached.token;
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
  const claim = Buffer.from(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  })).toString('base64url');
  const signingInput = header + '.' + claim;
  let signature = '';
  try {
    const signer = createSign('RSA-SHA256');
    signer.update(signingInput);
    signature = signer.sign(sa.private_key).toString('base64url');
  } catch (e) {
    console.log('fcm sign', String((e && e.message) || e).slice(0, 140));
    return '';
  }
  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion: signingInput + '.' + signature,
  });
  try {
    const r = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: AbortSignal.timeout(12000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok || !j || !j.access_token) {
      console.log('fcm token', r.status, String((j && j.error_description) || '').slice(0, 140));
      return '';
    }
    cached = { token: j.access_token, exp: Date.now() + (Number(j.expires_in || 3600) * 1000) };
    return cached.token;
  } catch (e) {
    console.log('fcm token err', String((e && e.message) || e).slice(0, 140));
    return '';
  }
}

/** Sends one notification to one device token. Returns what actually happened. */
export async function pushTo(deviceToken, title, body, data) {
  const sa = serviceAccount();
  if (!sa || !deviceToken) return { ok: false, why: sa ? 'no-token' : 'no-key' };
  const at = await accessToken();
  if (!at) return { ok: false, why: 'no-auth' };
  try {
    const r = await fetch('https://fcm.googleapis.com/v1/projects/' + sa.project_id + '/messages:send', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + at },
      body: JSON.stringify({
        message: {
          token: deviceToken,
          notification: { title: title || 'Aybo', body: String(body || '').slice(0, 400) },
          data: Object.fromEntries(Object.entries(data || {}).map(([k, v]) => [k, String(v)])),
          android: { priority: 'high', notification: { channel_id: 'reminders', sound: 'default' } },
        },
      }),
      signal: AbortSignal.timeout(12000),
    });
    const j = await r.json().catch(() => null);
    if (!r.ok) return { ok: false, why: 'fcm-' + r.status, detail: String((j && j.error && j.error.message) || '').slice(0, 160) };
    return { ok: true, id: (j && j.name) || '' };
  } catch (e) {
    return { ok: false, why: 'net', detail: String((e && e.message) || e).slice(0, 160) };
  }
}
