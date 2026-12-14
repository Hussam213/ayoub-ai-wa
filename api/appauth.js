// AYOUB Ai app sign-in: a 6-digit code delivered through the Telegram bot, exchanged for a
// stable Firebase identity. No SMS, so nothing here touches a paid plan.
//
// POST /api/appauth {action:'start',  phone}          -> sends the code to the owner's Telegram chat
// POST /api/appauth {action:'verify', phone, code}    -> {email, password} for Firebase email sign-in
//
// The password is derived on the server from the phone number and a secret, so the same phone
// always maps to the same Firebase account on any device, and nothing is stored in the clear.
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { put, get } from '@vercel/blob';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

const SECRET = () => process.env.APP_AUTH_SECRET || process.env.TG_TOKEN || 'ayoub-ai-local';
const OWNER_CHAT = () => process.env.APP_OWNER_TG || '6976413396';
// Until the bot can deliver a code to any chat that has started it, only the owner's number
// can sign in. Anything else would send a stranger's code to the owner's Telegram and then
// hand out a session for a number the caller does not control.
const OWNER_PHONE = () => process.env.APP_OWNER_PHONE || '+201032240733';
const TTL_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;

function norm(raw) {
  let p = String(raw || '').replace(/[^\d+]/g, '');
  if (p.startsWith('00')) p = '+' + p.slice(2);
  if (!p.startsWith('+')) {
    if (p.startsWith('0') && p.length === 11) p = '+20' + p.slice(1);      // 01012345678
    else if (p.length === 10 && p.startsWith('1')) p = '+20' + p;          // 1012345678
    else p = '+' + p;
  }
  return /^\+\d{8,15}$/.test(p) ? p : '';
}

const keyOf = (phone) => 'appauth/' + phone.replace(/\D/g, '') + '.json';
const codeHash = (phone, code) => createHmac('sha256', SECRET()).update(phone + ':' + code).digest('hex');
const passwordFor = (phone) => 'ay' + createHmac('sha256', SECRET()).update('pw:' + phone).digest('hex').slice(0, 30);
const emailFor = (phone) => 'p' + phone.replace(/\D/g, '') + '@app.ayoub.ai';

async function readRec(phone) {
  try {
    const r = await get(keyOf(phone), { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}

async function writeRec(phone, rec) {
  await put(keyOf(phone), JSON.stringify(rec), {
    access: 'private', allowOverwrite: true, addRandomSuffix: false,
    contentType: 'application/json', cacheControlMaxAge: 0,
  });
}

async function sendTelegram(text) {
  const token = process.env.TG_TOKEN;
  if (!token) return { ok: false, why: 'no-token' };
  const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: OWNER_CHAT(), text, disable_web_page_preview: true }),
  });
  const j = await r.json().catch(() => ({}));
  return { ok: !!j.ok, why: j.ok ? '' : (j.description || 'send failed') };
}

export async function POST(request) {
  let body = {};
  try { body = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  const action = String(body.action || '');
  const phone = norm(body.phone);
  if (!phone) return J({ error: 'phone', msg: 'الرقم مش مفهوم. اكتبه كده: 01012345678 أو +201012345678' }, 400);
  if (phone !== OWNER_PHONE()) {
    return J({ error: 'not-owner', msg: 'الدخول بالكود لسه للحساب صاحبه بس. لو ده رقمك وانت مش صاحب الحساب، محتاج البوت يبعتلك الكود الأول — قولي وأنا أظبطها.' }, 403);
  }

  if (action === 'start') {
    const prev = await readRec(phone);
    const nowMs = Date.now();
    const windowStart = prev && prev.windowStart && nowMs - prev.windowStart < 3600e3 ? prev.windowStart : nowMs;
    const sentInWindow = prev && prev.windowStart === windowStart ? (prev.sent || 0) : 0;
    if (sentInWindow >= 6) {
      return J({ error: 'too-many', msg: 'طلبت كود كتير على الرقم ده. جرّب بعد ساعة.' }, 429);
    }
    const code = String(randomInt(100000, 1000000));
    const rec = { h: codeHash(phone, code), exp: nowMs + TTL_MS, tries: 0, windowStart, sent: sentInWindow + 1 };
    await writeRec(phone, rec);
    const sent = await sendTelegram('كود دخول AYOUB Ai: ' + code + '\nصالح 10 دقايق. لو مش انت اللي طلبه، اتجاهله.');
    if (!sent.ok) {
      await writeRec(phone, { ...rec, h: '', exp: 0 });
      return J({ error: 'delivery', msg: 'مش قادر أبعت الكود على تيليجرام دلوقتي. جرّب تاني بعد شوية.' }, 502);
    }
    return J({ ok: true, sent: 'telegram', phone, ttl: Math.round(TTL_MS / 1000) });
  }

  if (action === 'verify') {
    const code = String(body.code || '').replace(/\D/g, '');
    const rec = await readRec(phone);
    if (!rec || !rec.h || !rec.exp) return J({ error: 'no-code', msg: 'مفيش كود شغال للرقم ده. اطلب كود جديد.' }, 400);
    if (Date.now() > rec.exp) return J({ error: 'expired', msg: 'الكود انتهت مدته. اطلب كود جديد.' }, 400);
    if ((rec.tries || 0) >= MAX_TRIES) return J({ error: 'too-many', msg: 'محاولات كتير غلط. اطلب كود جديد.' }, 429);
    const a = Buffer.from(codeHash(phone, code));
    const b = Buffer.from(rec.h);
    const same = a.length === b.length && timingSafeEqual(a, b);
    if (!same) {
      await writeRec(phone, { ...rec, tries: (rec.tries || 0) + 1 });
      return J({ error: 'wrong', msg: 'الكود غلط. جرّب تاني.', left: MAX_TRIES - (rec.tries || 0) - 1 }, 400);
    }
    await writeRec(phone, { ...rec, h: '', exp: 0, tries: 0 });
    return J({ ok: true, email: emailFor(phone), password: passwordFor(phone) });
  }

  return J({ error: 'action', msg: 'طلب غير معروف' }, 400);
}
