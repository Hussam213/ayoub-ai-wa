// The bot's own conversation memory, so the app and Telegram are one conversation.
// Only the verified owner can read it, and it is keyed to the same memory the bot writes.
import { loadMem } from '../lib/brain.js';
import { checkAnyToken, getJwks } from '../lib/img.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });

export const MEM_KEY = () => 'tg_' + (process.env.APP_OWNER_TG || '6976413396');

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  let ok = false;
  try {
    const p = checkAnyToken(String(body.token || ''), await getJwks());
    const mail = String((p && p.email) || '').toLowerCase();
    const phone = String((p && (p.phone_number || p.phone)) || '').replace(/\D/g, '');
    ok = mail === 'ayophussam21@gmail.com' || phone === '201032240733';
  } catch (e) {}
  if (!ok) return J({ error: 'forbidden', msg: 'سجّل دخولك الأول.' }, 403);

  try {
    const mem = await loadMem(MEM_KEY());
    const turns = (mem.turns || []).slice(-80).map((t) => ({ role: t.role === 'user' ? 'user' : 'ai', text: String(t.text || '').slice(0, 4000), ts: t.ts || 0 }));
    return J({ ok: true, turns, summary: mem.summary || '' });
  } catch (e) {
    return J({ error: 'failed', msg: 'مش قادر أقرا المحادثة دلوقتي.' }, 502);
  }
}
