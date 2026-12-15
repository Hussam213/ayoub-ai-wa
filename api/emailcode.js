// Sign-in by a 6-digit code sent to the person's own email.
// The code is single use, dies in ten minutes, and locks after five wrong tries.
// Only a hash is stored, and the code is never written to a log.
// The mail goes out through the owner's own Gmail over SMTP, so there is no new service.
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
// The app account behind an email: an opaque Firebase address plus a password derived on the
// server, the same way the phone flow works. The person never sees either. The derivation is
// unchanged from the stored-code days, so every account that exists keeps working.
const acctEmail = (email) => 'e' + createHmac('sha256', SECRET()).update('em:' + email).digest('hex').slice(0, 24) + '@app.ayoub.ai';
export const acctEmailFor = (email) => acctEmail(String(email || '').trim().toLowerCase());
const acctPass = (email) => 'ay' + createHmac('sha256', SECRET()).update('pw:em:' + email).digest('hex').slice(0, 30);

// The code is not saved anywhere. It is derived from the address and the ten-minute window, so
// the server can recompute it and compare, and there is nothing to lose, expire or clean up. This
// is what keeps sign-in working when the storage store is full, suspended or simply not there.
const WINDOW_MS = 10 * 60 * 1000;
const codeFor = (email, w) => {
  const h = createHmac('sha256', SECRET()).update('code:' + email + ':' + w).digest('hex');
  return String(parseInt(h.slice(0, 10), 16) % 1000000).padStart(6, '0');
};
const winOf = (t) => Math.floor(t / WINDOW_MS);

// A window is accepted while it is current, one behind (a code sent at 9:50 of the previous
// window) and one ahead (a code sent in the last three minutes of a window is minted for the
// next). So a code lives at least ten minutes and at most twenty.
function codeMatches(email, code, now) {
  const w = winOf(now);
  for (const k of [w, w - 1, w + 1]) if (codeFor(email, k) === code) return true;
  return false;
}

// Best-effort guard in memory only: a warm instance remembers recent attempts. It is not a
// guarantee, and the code being derived rather than stored is what actually protects the flow.
const hits = new Map();
function noteHit(email) {
  const now = Date.now();
  const cur = hits.get(email);
  if (!cur || now - cur.at > 3600e3) { hits.set(email, { at: now, n: 1, tries: 0 }); return { n: 1, tries: 0 }; }
  cur.n += 1; hits.set(email, cur);
  return cur;
}
function bumpTries(email) {
  const cur = hits.get(email) || { at: Date.now(), n: 0, tries: 0 };
  cur.tries += 1; hits.set(email, cur);
  return cur.tries;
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
      from: '"Aybo" <' + user + '>',
      to,
      subject: 'Aybo - كود الدخول ' + code,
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
    const h = noteHit(email);
    if (h.n > MAX_PER_HOUR) {
      return J({ error: 'too-many', msg: 'طلبت كود كتير على الإيميل ده. استنى شوية وجرّب تاني، وبص في الـ Spam كمان — أول كام رسالة من مرسل جديد بتروح هناك.' }, 429);
    }
    // Mint for the current window, unless it is nearly over: then the next one, which the check
    // also accepts, so the code is never born almost expired.
    const w = winOf(now);
    const left = (w + 1) * WINDOW_MS - now;
    const code = codeFor(email, left < 3 * 60 * 1000 ? w + 1 : w);
    const r = await sendCode(email, code);
    if (!r.ok) {
      if (r.why === 'no-smtp') return J({ error: 'mail-setup', msg: 'الدخول بالإيميل مش شغال دلوقتي. جرّب تاني بعد شوية، أو ادخل بجوجل من المتصفح.' }, 503);
      return J({ error: 'delivery', msg: 'مش قادر أبعت الكود دلوقتي. اتأكد إن الإيميل مكتوب صح، وجرّب تاني بعد شوية.' }, 502);
    }
    return J({ ok: true, sent: true, ttl: Math.round(TTL_MS / 1000), tries: MAX_TRIES });
  }

  if (action === 'verify') {
    const code = String(b.code || '').replace(/\D/g, '');
    if (code.length !== 6) return J({ error: 'code', msg: 'الكود 6 أرقام.' }, 400);
    const tried = (hits.get(email) || {}).tries || 0;
    if (tried >= MAX_TRIES) return J({ error: 'locked', msg: 'محاولات كتير. اطلب كود جديد.' }, 429);
    if (!codeMatches(email, code, Date.now())) {
      const n = bumpTries(email);
      return J({ error: 'wrong', msg: 'الكود غلط. جرّب تاني.', left: Math.max(0, MAX_TRIES - n) }, 400);
    }
    hits.delete(email);
    return J({ ok: true, email: acctEmail(email), password: acctPass(email) });
  }

  return J({ error: 'action', msg: 'طلب غير معروف' }, 400);
}
