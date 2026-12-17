// A public window into what the server actually sees for a URL: final address, title, the length
// of the visible text, the actionable elements with their handles, and the exact error when it
// fails. It proxies to the Worker's probe route with the bot key, which never leaves the server.
const VAULT_BASE = process.env.VAULT_URL || 'https://ayoub-ai-web.ayoub-ai-1979231978.workers.dev';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'POST only' });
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
