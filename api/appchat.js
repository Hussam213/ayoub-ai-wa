// AYOUB Ai app chat: one assistant for bot, site and app.
// The app posts its recent turns here and gets the bot's own brain back (same GEMINI_KEY,
// same system prompt as the Telegram bot), so the web app never needs a key of its own.
import { ask } from '../lib/brain.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  const raw = Array.isArray(body.messages) ? body.messages : [];
  const history = raw
    .filter((m) => m && typeof m.text === 'string' && m.text.trim())
    .slice(-24)
    .map((m) => ({ role: m.role === 'user' ? 'user' : 'ai', text: String(m.text).slice(0, 8000) }));
  if (!history.length) return J({ error: 'empty', msg: 'مفيش رسالة.' }, 400);

  const img = typeof body.image === 'string' && body.image.length < 4000000
    ? { mime: body.imageMime || 'image/jpeg', data: body.image.replace(/^data:[^,]*,/, '') }
    : null;

  try {
    const text = await ask(history, img, '', '');
    return J({ ok: true, text });
  } catch (e) {
    return J({ error: 'model', msg: 'المساعد مش بيرد دلوقتي. جرّب تاني بعد شوية.', detail: String(e.message || e).slice(0, 120) }, 502);
  }
}
