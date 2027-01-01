// The bot's own conversation memory, so the app and Telegram are one conversation.
// Only the verified owner can read it, and it is keyed to the same memory the bot writes.
import { loadMem, saveMem } from '../../lib/brain.js';
import { checkAnyToken, getJwks } from '../../lib/img.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });


async function boundChat(uid) {
  try {
    const { get } = await import('@vercel/blob');
    const r = await get('appchat/' + uid + '.json', { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return '';
    const j = JSON.parse(await new Response(r.stream).text());
    return j && j.chat ? String(j.chat) : '';
  } catch { return ''; }
}

export const MEM_KEY = () => 'tg_' + (process.env.APP_OWNER_TG || '6976413396');

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  let ok = false;
  let memKey = MEM_KEY();
  try {
    const p = checkAnyToken(String(body.token || ''), await getJwks());
    const mail = String((p && p.email) || '').toLowerCase();
    const phone = String((p && (p.phone_number || p.phone)) || '').replace(/\D/g, '');
    ok = mail === 'ayophussam21@gmail.com' || phone === '201032240733';
    if (!ok && mail) {
      try {
        const { acctEmailFor } = await import('./emailcode.js');
        ok = mail === acctEmailFor('ayophussam21@gmail.com');
      } catch (e) {}
    }
    if (!ok && p && p.sub) {
      // A bound account reads the memory of the chat it bound, nothing else.
      const rec = await boundChat(String(p.sub));
      if (rec) { ok = true; memKey = 'tg_' + rec; }
    }
  } catch (e) {}
  if (!ok) return J({ error: 'forbidden', msg: 'سجّل دخولك الأول.' }, 403);

  try {
    const mem = await loadMem(memKey);
    // «امسح اللي أيبو فاكره»: the summary and the turns go, and the next conversation starts from
    // nothing. Said plainly here so the screen never shows a memory it did not actually delete.
    if (body.forget === true) {
      mem.summary = '';
      mem.turns = [];
      await saveMem(memKey, mem);
      return J({ ok: true, forgot: true, turns: [], summary: '' });
    }
    const turns = (mem.turns || []).slice(-80).map((t) => ({ role: t.role === 'user' ? 'user' : 'ai', text: String(t.text || '').slice(0, 4000), ts: t.ts || 0 }));
    return J({ ok: true, turns, summary: mem.summary || '' });
  } catch (e) {
    return J({ error: 'failed', msg: 'مش قادر أقرا المحادثة دلوقتي.' }, 502);
  }
}
