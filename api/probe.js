// A public window into what the server actually sees for a URL: final address, title, the length
// of the visible text, the actionable elements with their handles, and the exact error when it
// fails. It proxies to the Worker's probe route with the bot key, which never leaves the server.
import { checkAnyToken, getJwks } from '../lib/img.js';

const VAULT_BASE = process.env.VAULT_URL || 'https://ayoub-ai-web.ayoub-ai-1979231978.workers.dev';

// The owner's own account, and nobody else: this route makes our server open any page, so a
// stranger with the URL must not be able to drive it.
function isOwner(payload) {
  return !!(payload && String(payload.email || '').toLowerCase() === 'ayophussam21@gmail.com' && payload.email_verified === true);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  let payload = null;
  try { payload = token ? checkAnyToken(token, await getJwks()) : null; } catch (e) { payload = null; }
  if (!isOwner(payload)) return res.status(403).json({ ok: false, error: 'forbidden' });
  // Same pause as the rest of remote account use: this route asks the Worker to open a page, and
  // whether that page is opened inside the owner's saved profile is not something this repository
  // can see. Off until the Worker's own boundary is verified.
  if (process.env.VAULT_REMOTE_ACCOUNT !== '1') {
    return res.status(200).json({ ok: false, error: 'فتح الصفحات على السيرفر متوقف دلوقتي.' });
  }
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return res.status(200).json({ ok: false, error: 'the server has no key configured' });
  let body = req.body;
  try { if (typeof body === 'string') body = JSON.parse(body); } catch (e) { body = {}; }
  const url = String((body && body.url) || '').trim();
  if (!/^https?:\/\/[^\s]+$/i.test(url)) return res.status(200).json({ ok: false, error: 'اكتب رابط كامل يبدأ بـ https://' });
  const started = Date.now();
  try {
    const r = await fetch(VAULT_BASE + '/probe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-key': key },
      signal: AbortSignal.timeout(60000),
      body: JSON.stringify({ url, steps: [] }),
    });
    const j = await r.json().catch(() => null);
    if (!j) return res.status(200).json({ ok: false, error: 'the browser gave no answer', ms: Date.now() - started });
    return res.status(200).json({ ...j, ms: Date.now() - started, asked: url });
  } catch (e) {
    return res.status(200).json({ ok: false, error: String((e && e.message) || e).slice(0, 200), ms: Date.now() - started, asked: url });
  }
}
