// Sign-in by a 6-digit code sent to the person's own email.
// The code is single use, dies in ten minutes, and locks after five wrong tries.
// Only a hash is stored, and the code is never written to a log.
// The mail goes out through the owner's own Gmail over SMTP, so there is no new service.
import { put, get } from '@vercel/blob';
import { createHash, createHmac, randomInt } from 'node:crypto';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });
export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

const TTL_MS = 10 * 60 * 1000;
const MAX_TRIES = 5;
const MAX_PER_HOUR = 10;
const SECRET = () => process.env.APP_AUTH_SECRET || process.env.TG_TOKEN || 'ayoub-ai-local';

const normEmail = (e) => String(e || '').trim().toLowerCase();
const okEmail = (e) => /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i.test(e);
const recKey = (email) => 'emailcode/' + createHash('sha256').update(email).digest('hex').slice(0, 32) + '.json';
const codeHash = (email, code) => createHash('sha256').update(email + ':' + code + ':' + SECRET()).digest('hex');

// The app account behind an email: an opaque Firebase address plus a password derived on the
// server, the same way the phone flow works. The person never sees either.
const acctEmail = (email) => 'e' + createHmac('sha256', SECRET()).update('em:' + email).digest('hex').slice(0, 24) + '@app.ayoub.ai';
export const acctEmailFor = (email) => acctEmail(String(email || '').trim().toLowerCase());
const acctPass = (email) => 'ay' + createHmac('sha256', SECRET()).update('pw:em:' + email).digest('hex').slice(0, 30);

async function rd(key) {
  try {
    const r = await get(key, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}
async function wr(key, obj) {
  await put(key, JSON.stringify(obj), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 0 });
  return obj;
}

async function sendCode(to, code) {
  const user = String(process.env.SMTP_USER || '').trim();
  // Google shows an app password as four groups of four; SMTP wants it without the spaces.
  const pass = String(process.env.SMTP_PASS || '').replace(/\s+/g, '');
  if (!user || !pass) return { ok: false, why: 'no-smtp' };
  try {
    const mod = await import('nodemailer');
    const nodemailer = mod.default || mod;
    const port = Number(process.env.SMTP_PORT || 465);
    const tx = nodemailer.createTransport({ host: process.env.SMTP_HOST || 'smtp.gmail.com', port, secure: port === 465, auth: { user, pass } });
    // Plain text only, no links, code in the subject as well as the body: a brand-new sender
    // with no domain gets sorted into spam on its HTML and its links, not on its words.
    await tx.sendMail({
      from: '"AYOUB Ai" <' + user + '>',
      to,
      subject: 'AYOUB Ai - كود الدخول ' + code,
      text: 'كود الدخول ' + code + '\n\nصالح 10 دقايق، ولمرة واحدة.\nلو مش انت اللي طلبت الكود، اتجاهله.',
    });
    return { ok: true };
  } catch (e) {
    console.error('emailcode send', String((e && e.message) || e).slice(0, 160));
    return { ok: false, why: 'send-failed' };
  }
}

export async function POST(request) {
  let b = {};
  try { b = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  const action = String(b.action || '');
  const email = normEmail(b.email);
  if (!okEmail(email)) return J({ error: 'email', msg: 'اكتب إيميل صح.' }, 400);

  if (action === 'start') {
    const now = Date.now();
    const prev = await rd(recKey(email));
    const winStart = prev && prev.winStart && now - prev.winStart < 3600e3 ? prev.winStart : now;
    const sent = prev && prev.winStart === winStart ? (prev.sent || 0) : 0;
    if (sent >= MAX_PER_HOUR) {
      const mins = Math.max(1, Math.ceil((winStart + 3600e3 - now) / 60000));
      return J({ error: 'too-many', msg: 'طلبت كود كتير على الإيميل ده. استنى ' + mins + ' دقيقة وجرّب تاني، وبص في الـ Spam كمان — أول كام رسالة من مرسل جديد بتروح هناك.' }, 429);
    }
    // Pressing the button again within a minute must not send a second mail and must not
    // invalidate the code that is already out: the person keeps one mail and one valid code.
    if (prev && prev.h && prev.exp > now && prev.lastAt && now - prev.lastAt < 60000) {
      return J({ ok: true, sent: true, reused: true, ttl: Math.round((prev.exp - now) / 1000), tries: MAX_TRIES });
    }
    const code = String(randomInt(100000, 1000000));
    const rec = { h: codeHash(email, code), exp: now + TTL_MS, tries: 0, winStart, sent: sent + 1, lastAt: now };
    await wr(recKey(email), rec);
    const r = await sendCode(email, code);
    if (!r.ok) {
      await wr(recKey(email), { ...rec, h: '', exp: 0 });
      // Person-facing words only: nobody outside can act on a server setting.
      if (r.why === 'no-smtp') return J({ error: 'mail-setup', msg: 'الدخول بالإيميل مش شغال دلوقتي. جرّب تاني بعد شوية، أو ادخل بجوجل من المتصفح.' }, 503);
      return J({ error: 'delivery', msg: 'مش قادر أبعت الكود دلوقتي. اتأكد إن الإيميل مكتوب صح، وجرّب تاني بعد شوية.' }, 502);
    }
    return J({ ok: true, sent: true, ttl: Math.round(TTL_MS / 1000), tries: MAX_TRIES });
  }

  if (action === 'verify') {
    const code = String(b.code || '').replace(/\D/g, '');
    if (code.length !== 6) return J({ error: 'code', msg: 'الكود 6 أرقام.' }, 400);
    const rec = await rd(recKey(email));
    if (!rec || !rec.h || !rec.exp) return J({ error: 'no-code', msg: 'مفيش كود شغال للإيميل ده. اطلب كود جديد.' }, 400);
    if (Date.now() > rec.exp) return J({ error: 'expired', msg: 'الكود انتهى. اطلب كود جديد.' }, 400);
    if ((rec.tries || 0) >= MAX_TRIES) return J({ error: 'locked', msg: 'محاولات كتير. اطلب كود جديد.' }, 429);
    if (codeHash(email, code) !== rec.h) {
      await wr(recKey(email), { ...rec, tries: (rec.tries || 0) + 1 });
      return J({ error: 'wrong', msg: 'الكود غلط. جرّب تاني.', left: MAX_TRIES - (rec.tries || 0) - 1 }, 400);
    }
    await wr(recKey(email), { ...rec, h: '', exp: 0, tries: 0 });
    return J({ ok: true, email: acctEmail(email), password: acctPass(email) });
  }

  return J({ error: 'action', msg: 'طلب غير معروف' }, 400);
}
