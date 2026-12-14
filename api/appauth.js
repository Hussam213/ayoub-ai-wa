// AYOUB Ai app sign-in: a 6-digit code delivered through the Telegram bot, exchanged for a
// stable Firebase identity. No SMS, so nothing here touches a paid plan.
//
// POST /api/appauth {action:'start',  phone}          -> sends the code to the owner's Telegram chat
// POST /api/appauth {action:'verify', phone, code}    -> {email, password} for Firebase email sign-in
//
// The password is derived on the server from the phone number and a secret, so the same phone
// always maps to the same Firebase account on any device, and nothing is stored in the clear.
import { createHmac, randomInt, randomBytes, timingSafeEqual } from 'node:crypto';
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

const keyOfLink = (t) => 'applink/' + t + '.json';

async function readLink(token) {
  try {
    const r = await get(keyOfLink(token), { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}

const BOTU = globalThis.__botu || (globalThis.__botu = { name: '', at: 0 });
async function botUsername() {
  if (BOTU.name && Date.now() - BOTU.at < 3600e3) return BOTU.name;
  const token = process.env.TG_TOKEN;
  if (!token) return '';
  try {
    const r = await fetch('https://api.telegram.org/bot' + token + '/getMe', { signal: AbortSignal.timeout(8000) });
    const j = await r.json();
    if (j && j.ok && j.result && j.result.username) { BOTU.name = j.result.username; BOTU.at = Date.now(); return BOTU.name; }
  } catch (e) {}
  return '';
}

async function sendTelegramTo(chat, text) {
  const token = process.env.TG_TOKEN;
  if (!token) return { ok: false, why: 'no-token' };
  const r = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: String(chat), text, disable_web_page_preview: true }),
  });
  const j = await r.json().catch(() => ({}));
  return { ok: !!j.ok, why: j.ok ? '' : (j.description || 'send failed') };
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
  const needsPhone = action === 'start' || action === 'verify' || action === 'linkstart';
  if (needsPhone && !phone) return J({ error: 'phone', msg: 'الرقم مش مفهوم. اكتبه كده: 01012345678 أو +201012345678' }, 400);
  // Telegram sign-in is retired. Only the owner's own chat can still receive a code, and the
  // app no longer offers that path; it stays here so his existing session flow keeps working.
  if (action === 'start' && phone !== OWNER_PHONE()) {
    return J({ error: 'retired', msg: 'الدخول بقى بالإيميل أو بجوجل.' }, 410);
  }

  if (action === 'linkstart' || action === 'linkpoll') {
    // Telegram is no longer a sign-in route. The binding feature has its own endpoint.
    return J({ error: 'retired', msg: 'الدخول بقى بالإيميل أو بجوجل. تيليجرام بقى للربط بس من الإعدادات.' }, 410);
  }

  if (action === 'linkstart') {
    const token = randomBytes(16).toString('hex');
    const rec = { phone, exp: Date.now() + TTL_MS, chat: 0, used: false, at: Date.now() };
    await put(keyOfLink(token), JSON.stringify(rec), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 0 });
    const bot = await botUsername();
    if (!bot) return J({ error: 'bot', msg: 'مش قادر أوصل للبوت دلوقتي. جرّب تاني.' }, 502);
    return J({ ok: true, url: 'https://t.me/' + bot + '?start=link_' + token, token, ttl: Math.round(TTL_MS / 1000) });
  }

  if (action === 'linkpoll') {
    const token = String(body.token || '').replace(/[^a-f0-9]/gi, '').toLowerCase();
    if (token.length !== 32) return J({ error: 'token', msg: 'اللينك مش صالح. اطلب واحد جديد.' }, 400);
    const rec = await readLink(token);
    if (!rec) return J({ error: 'expired', msg: 'اللينك انتهى. اطلب واحد جديد من التطبيق.' }, 400);
    if (rec.used) return J({ error: 'used', msg: 'اللينك ده استخدم قبل كده. اطلب واحد جديد.' }, 400);
    if (Date.now() > rec.exp) return J({ error: 'expired', msg: 'اللينك انتهى. اطلب واحد جديد من التطبيق.' }, 400);
    if (!rec.chat) return J({ ok: true, bound: false, msg: 'مستني ما تفتح اللينك في تيليجرام وتدوس Start.' });
    // The chat that tapped the link gets the code, and only that chat.
    const prev = await readRec(rec.phone);
    const nowMs = Date.now();
    const windowStart = prev && prev.windowStart && nowMs - prev.windowStart < 3600e3 ? prev.windowStart : nowMs;
    const sentInWindow = prev && prev.windowStart === windowStart ? (prev.sent || 0) : 0;
    if (sentInWindow >= 6) return J({ error: 'too-many', msg: 'طلبت كود كتير على الرقم ده. جرّب بعد ساعة.' }, 429);
    const code = String(randomInt(100000, 1000000));
    const rec2 = { h: codeHash(rec.phone, code), exp: nowMs + TTL_MS, tries: 0, windowStart, sent: sentInWindow + 1 };
    await writeRec(rec.phone, rec2);
    const sent = await sendTelegramTo(rec.chat, 'كود دخول AYOUB Ai: ' + code + '\nصالح 10 دقايق. لو مش انت اللي طلبه، اتجاهله.');
    if (!sent.ok) {
      await writeRec(rec.phone, { ...rec2, h: '', exp: 0 });
      return J({ error: 'delivery', msg: 'مش قادر أبعت الكود على تيليجرام دلوقتي. جرّب تاني.' }, 502);
    }
    rec.used = true;
    await put(keyOfLink(token), JSON.stringify(rec), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 0 });
    return J({ ok: true, bound: true, phone: rec.phone, sent: 'telegram', ttl: Math.round(TTL_MS / 1000) });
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
