// Aybo image generation: Cloudflare Workers AI (FLUX.1 schnell), free tier only.
// Chat model is unchanged. Arabic prompts are translated to English by the existing lite model first.
import { liteText } from './brain.js';
import { readJson, writeJson, cairoDayKey } from './feats.js';
import { createPublicKey, verify } from 'node:crypto';
import { b64u, getJwks } from './stats.js';

export const IMG_CAP = 3;        // images per user per day
export const OWNER_CAP = 10;     // owner testing
export const GLOBAL_CAP = 40;    // total per day, keeps us inside the free 10,000 neurons/day
const MODEL = '@cf/black-forest-labs/flux-1-schnell';
const EMODEL = '@cf/black-forest-labs/flux-2-klein-4b';
// Quality mode: Leonardo Phoenix 1.0, explicit opt-in only. ~2,370 neurons per
// 1024x1024 image at 25 steps versus ~58 for FLUX schnell, so it gets its own small
// caps and is refused when the shared daily free budget cannot cover it.
const QMODEL = '@cf/leonardo/phoenix-1.0';
export const Q_USER_CAP = 1, Q_OWNER_CAP = 3, Q_GLOBAL_CAP = 3;
const NEURON_BUDGET = 9000;   // free tier is 10,000 neurons/day; keep ~10% headroom
const N_FLUX = 57.6;          // flux-1-schnell 1024x1024 @ 4 steps
const N_PHOENIX = 2370;       // phoenix-1.0 1024x1024 @ 25 steps
export const EDIT_CAP = 2, EDIT_OWNER_CAP = 6, EDIT_GLOBAL = 30;
const GRAPH = 'https://graph.facebook.com/v24.0/';

const RXS = [
  /^\s*\/(?:image|img|imagine|draw)(?:@\w+)?\s+([\s\S]+)$/i,
  /^\s*(?:ارسم|ارسمي|ارسملي|ارسم لي|صمم|صممي|صممللي|صمم لي|ولد|ولّد|ولدلي|ولّدلي)\s+([\s\S]+)$/i,
  /^\s*(?:اعمل|اعملي|اعمللي|اعمل لي|عايز|عاوز|عايزة|عاوزة|اصنع|أنشئ|انشئ|اطلب|هات)\s+(?:لي\s+|لى\s+)?(?:صورة|صوره|لوجو|شعار|رسمة|رسمه)\s+([\s\S]+)$/i,
  /^\s*(?:generate|create|make|draw)\s+(?:me\s+)?(?:an?\s+)?(?:image|picture|photo|drawing)\s+(?:of\s+)?([\s\S]+)$/i,
];
export function imageIntent(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 1500) return null;
  for (const rx of RXS) { const m = rx.exec(t); if (m && m[1].trim().length >= 2) return m[1].trim().slice(0, 600); }
  return null;
}

// Explicit quality mode. Returns the prompt to send to Phoenix, or null when the message
// is not a quality request. An ordinary "ارسم ..." message never matches, so the default
// FLUX path is unchanged unless the marker is typed.
const QMARK = /^\s*(?:\/quality|\/q|بجودة عالية|بجوده عاليه|بجودة عاليه|بجوده عالية|جودة عالية|جودة عاليه|جوده عاليه|جوده عالية)(?=[\s:،,.\-]|$)[\s:،,.\-]*([\s\S]*)$/i;
export function qualityRequest(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 1500) return null;
  const m = QMARK.exec(t);
  if (!m) return null;
  const rest = m[1].trim();
  if (rest.length < 2) return null;
  return imageIntent(rest) || rest.slice(0, 600);
}

export const IMG_HELP = '- اكتب *ارسم* + وصف الصورة (مثال: ارسم قطة رائد فضاء) وأنا أولّدلك صورة مجانًا، لحد ' + IMG_CAP + ' صور في اليوم.';

async function toEnglish(raw) {
  const out = await liteText('Turn the following image request (it may be Arabic, possibly Egyptian dialect) into one detailed English prompt for a text-to-image model (subject, setting, style, lighting). Max 60 words. If the request asks for nudity, sexual content, gore, hate, violence against people, a real named person, or anything unsafe for a school-age user, output exactly BLOCKED. Output only the prompt, nothing else.\n\nRequest: ' + raw);
  if (out) return out.replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 1500);
  return /^[\x20-\x7E]+$/.test(raw) ? raw : '';
}

async function useQuota(key, cap, commit) {
  const day = cairoDayKey();
  let d = await readJson('wa/imgcount.json', null);
  if (!d || d.day !== day) d = { day, g: 0, u: {} };
  if (d.g >= GLOBAL_CAP) return { err: 'global' };
  if ((d.u[key] || 0) >= cap) return { err: 'user', cap };
  if (commit) { d.g += 1; d.u[key] = (d.u[key] || 0) + 1; await writeJson('wa/imgcount.json', d); }
  return { ok: true, left: cap - (d.u[key] || 0) - (commit ? 0 : 0) };
}

// returns { b64, en } or { err: 'arabic user-facing message' }
// Keyless image making: Pollinations answers a plain GET with the picture itself, so the app needs
// no account and no token anywhere. Its free tier allows one picture every 45 seconds per network,
// which is why a refusal is retried once after the wait it asks for.
/** FLUX.1 schnell on the account's own token: clean, no watermark, and the only picture he gets. */
async function flux(prompt) {
  if (!process.env.CF_API_TOKEN || !process.env.CF_ACCOUNT_ID) {
    console.error('image', 'no CF token');
    return { err: 'توليد الصور مش متفعّل دلوقتي.' };
  }
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + process.env.CF_ACCOUNT_ID + '/ai/run/' + MODEL;
  try {
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.CF_API_TOKEN },
      // flux-1-schnell takes the prompt only; width/height/steps are refused as unevaluated properties.
      body: JSON.stringify({ prompt: String(prompt).slice(0, 900) }),
      signal: AbortSignal.timeout(60000),
    });
    const ct = String(r.headers.get('content-type') || '');
    if (r.ok && (ct.startsWith('image/') || ct.startsWith('application/octet-stream'))) {
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 5000) { console.error('flux', 'tiny', buf.length); return { err: 'الصورة ماطلعتش. جرّب وصف تاني.' }; }
      return { b64: buf.toString('base64'), type: ct };
    }
    const t = await r.text();
    if (!r.ok) {
      console.error('flux', r.status, t.slice(0, 200));
      if (r.status === 429 || r.status === 403 || r.status === 408) return { err: 'خدمة الصور عليها زحمة دلوقتي، جرّب بعد دقيقة 🎨', status: r.status, why: t.slice(0, 200) };
      return { err: 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.', status: r.status, why: t.slice(0, 200) };
    }
    try {
      const j = JSON.parse(t), res = j.result;
      const b64 = typeof res === 'string' ? res : (res && typeof res.image === 'string' ? res.image : (typeof j.image === 'string' ? j.image : null));
      if (b64) return { b64 };
    } catch (e) { }
    console.error('flux noimg', t.slice(0, 200));
    return { err: 'الصورة ماطلعتش. جرّب وصف تاني.' };
  } catch (e) {
    console.error('flux', String(e.message || e).slice(0, 160));
    return { err: 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.', why: String(e.message || e).slice(0, 200) };
  }
}

export async function generateImage(key, raw, owner) {
  const cap = owner ? OWNER_CAP : IMG_CAP;
  const q = await useQuota(key, cap, false);
  if (q.err === 'global') return { err: 'خدمة الصور المجانية وصلت للحد النهاردة. جرّب بكرة 🎨' };
  if (q.err === 'user') return { err: 'وصلت للحد اليومي (' + cap + ' صور). جرّب بكرة 🎨' };
  const en = await toEnglish(raw);
  if (!en) return { err: 'معرفتش أفهم وصف الصورة. جرّب توصفها بشكل تاني.' };
  if (/^BLOCKED\b/i.test(en)) return { err: 'مقدرش أرسم الطلب ده. جرّب وصف تاني 🙂' };
  try {
    const g = await flux(en);
    if (g.err) return { err: g.err, status: g.status, why: g.why };
    await useQuota(key, cap, true);
    return { b64: g.b64, en };
  } catch (e) { console.error('image', String(e.message || e).slice(0, 160)); return { err: 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.', why: 'gen: ' + String(e.message || e).slice(0, 160) }; }
}

// Leonardo Phoenix 1.0, quality mode. Explicit opt-in only, own caps, and a neuron budget
// guard so a quality image can never push the account past the free daily allowance.
// returns { b64, en } or { err: 'arabic user-facing message' }
export async function generateQuality(key, raw, owner) {
  if (!process.env.CF_API_TOKEN || !process.env.CF_ACCOUNT_ID) return { err: 'توليد الصور مش متفعّل دلوقتي.' };
  const cap = owner ? Q_OWNER_CAP : Q_USER_CAP;
  const day = cairoDayKey();
  let d = await readJson('wa/imgcount.json', null);
  if (!d || d.day !== day) d = { day, g: 0, u: {} };
  const qg = d.qg || 0, qu = d.qu || {};
  if (qg >= Q_GLOBAL_CAP) return { err: 'وضع الجودة العالية وصل للحد النهاردة. جرّب الوضع العادي أو استنى بكرة 🎨' };
  if ((qu[key] || 0) >= cap) return { err: 'وضع الجودة العالية: ' + cap + ' صورة في اليوم. جرّب الوضع العادي 🎨' };
  if ((d.g || 0) * N_FLUX + (qg + 1) * N_PHOENIX > NEURON_BUDGET) return { err: 'ميزانية الصور المجانية قربت تخلص النهاردة. جرّب الوضع العادي 🎨' };
  const en = await toEnglish(raw);
  if (!en) return { err: 'معرفتش أفهم وصف الصورة. جرّب توصفها بشكل تاني.' };
  if (/^BLOCKED\b/i.test(en)) return { err: 'مقدرش أرسم الطلب ده. جرّب وصف تاني 🙂' };
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + process.env.CF_ACCOUNT_ID + '/ai/run/' + QMODEL, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.CF_API_TOKEN },
      body: JSON.stringify({ prompt: en, width: 1024, height: 1024, num_steps: 25, guidance: 2 }),
      signal: AbortSignal.timeout(60000),
    });
    const ct = String(r.headers.get('content-type') || '');
    let b64 = null, t = '';
    if (r.ok && (ct.startsWith('image/') || ct.startsWith('application/octet-stream'))) {
      b64 = Buffer.from(await r.arrayBuffer()).toString('base64');
    } else {
      t = await r.text();
      if (!r.ok) { console.error('cf quality', r.status, t.slice(0, 200)); return { err: r.status === 429 || r.status === 403 ? 'خدمة الصور المجانية وصلت للحد النهاردة. جرّب بكرة 🎨' : 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.' }; }
      try {
        const j = JSON.parse(t), res = j.result;
        if (typeof res === 'string') b64 = res;
        else if (res && typeof res.image === 'string') b64 = res.image;
        else if (typeof j.image === 'string') b64 = j.image;
      } catch { }
    }
    if (!b64) { console.error('cf quality noimg', t.slice(0, 200)); return { err: 'الصورة ماطلعتش. جرّب وصف تاني.' }; }
    d.qg = qg + 1; d.qu = qu; d.qu[key] = (d.qu[key] || 0) + 1;
    await writeJson('wa/imgcount.json', d);
    return { b64, en };
  } catch (e) { console.error('cf quality', String(e.message || e).slice(0, 160)); return { err: 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.' }; }
}


const ERX = /^\s*(?:\/edit(?:@\w+)?\s+|(?:عدل|عدّل|عدلي|غير|غيّر|غيري|شيل|امسح|ضيف|ضيفي|حط|خلي|خلّي|حوّل|حول|لوّن|لون|حسّن|حسن|edit|change|remove|add|make|turn|replace)\b)\s*([\s\S]*)$/i;
export function editIntent(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 800) return null;
  const m = ERX.exec(t);
  if (!m) return null;
  return t.replace(/^\/edit(?:@\w+)?\s+/i, '').slice(0, 600);
}
export const EDIT_HELP = '- ابعت صورة وفي الكابشن اكتب *عدّل* + اللي عايزه (مثال: عدّل خلّي الخلفية غروب)، لحد ' + EDIT_CAP + ' تعديلات في اليوم.';

async function useEditQuota(key, cap, commit) {
  const day = cairoDayKey();
  let d = await readJson('wa/editcount.json', null);
  if (!d || d.day !== day) d = { day, g: 0, u: {} };
  if (d.g >= EDIT_GLOBAL) return { err: 'global' };
  if ((d.u[key] || 0) >= cap) return { err: 'user', cap };
  if (commit) { d.g += 1; d.u[key] = (d.u[key] || 0) + 1; await writeJson('wa/editcount.json', d); }
  return { ok: true };
}

// Photo edit with FLUX.2 klein 4B. b64 = input image (jpeg/png). returns { b64 } or { err }
export async function editImage(key, raw, b64in, mime, owner) {
  if (!process.env.CF_API_TOKEN || !process.env.CF_ACCOUNT_ID) return { err: 'تعديل الصور مش متفعّل دلوقتي.' };
  const cap = owner ? EDIT_OWNER_CAP : EDIT_CAP;
  const q = await useEditQuota(key, cap, false);
  if (q.err === 'global') return { err: 'خدمة تعديل الصور المجانية وصلت للحد النهاردة. جرّب بكرة 🎨' };
  if (q.err === 'user') return { err: 'وصلت للحد اليومي لتعديل الصور (' + cap + '). جرّب بكرة 🎨' };
  const out = await liteText('Turn the following photo-edit request (Arabic, possibly Egyptian dialect, or English) into one short clear English instruction for an image-editing model, describing only the change to make to the given photo. Max 40 words. If the request asks for nudity, undressing, sexual content, gore, hate, violence, humiliating, mocking or defaming a person, making the person look like a named real person or celebrity, a named public figure, fake IDs or documents, or anything unsafe for a school-age user, output exactly BLOCKED. Output only the instruction.\n\nRequest: ' + raw);
  const en = out ? out.replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 800) : (/^[\x20-\x7E]+$/.test(raw) ? raw : '');
  if (!en) return { err: 'معرفتش أفهم طلب التعديل. جرّب توصفه بشكل تاني.' };
  if (/^BLOCKED\b/i.test(en)) return { err: 'مقدرش أعمل التعديل ده. جرّب طلب تاني 🙂' };
  const url = 'https://api.cloudflare.com/client/v4/accounts/' + process.env.CF_ACCOUNT_ID + '/ai/run/' + EMODEL;
  const buf = Buffer.from(b64in, 'base64');
  let last = '';
  for (const field of ['input_image_0', 'image']) {
    try {
      const fd = new FormData();
      fd.append('prompt', en); fd.append('width', '768'); fd.append('height', '768');
      fd.append(field, new Blob([buf], { type: mime || 'image/jpeg' }), 'in.jpg');
      const r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + process.env.CF_API_TOKEN }, body: fd, signal: AbortSignal.timeout(50000) });
      const t = await r.text();
      if (!r.ok) { last = r.status + ' ' + t.slice(0, 300); console.error('cf edit', field, last); if (r.status === 429 || r.status === 403) break; continue; }
      const j = JSON.parse(t);
      const b64 = (j.result && j.result.image) || j.image;
      if (!b64) { last = 'noimg ' + t.slice(0, 200); console.error('cf edit', field, last); continue; }
      console.log('cf edit ok field=' + field);
      await useEditQuota(key, cap, true);
      return { b64, en };
    } catch (e) { last = String(e.message || e).slice(0, 160); console.error('cf edit', field, last); }
  }
  return { err: /^(429|403)/.test(last) ? 'خدمة تعديل الصور المجانية وصلت للحد النهاردة. جرّب بكرة 🎨' : 'حصل خطأ في تعديل الصورة. جرّب تاني بعد شوية.' };
}

export async function waSendImage(to, uid, pid, b64, caption) {
  const H = { Authorization: 'Bearer ' + process.env.WA_TOKEN };
  const fd = new FormData();
  fd.append('messaging_product', 'whatsapp'); fd.append('type', 'image/jpeg');
  fd.append('file', new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' }), 'ayoub-ai.jpg');
  const up = await fetch(GRAPH + pid + '/media', { method: 'POST', headers: H, body: fd, signal: AbortSignal.timeout(20000) });
  const uj = await up.json().catch(() => ({}));
  if (!up.ok || !uj.id) { console.error('wa media upload', up.status, JSON.stringify(uj).slice(0, 200)); return false; }
  const r = await fetch(GRAPH + pid + '/messages', {
    method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, H),
    body: JSON.stringify(Object.assign({ messaging_product: 'whatsapp', type: 'image', image: { id: uj.id, caption: String(caption || '').slice(0, 900) } }, uid ? { recipient: uid } : { to })),
  });
  if (!r.ok) console.error('wa image send', r.status, (await r.text()).slice(0, 200));
  return r.ok;
}

export async function tgSendPhoto(token, chat, b64, caption, replyTo) {
  const fd = new FormData();
  fd.append('chat_id', String(chat));
  fd.append('photo', new Blob([Buffer.from(b64, 'base64')], { type: 'image/jpeg' }), 'ayoub-ai.jpg');
  if (caption) fd.append('caption', String(caption).slice(0, 900));
  if (replyTo) fd.append('reply_parameters', JSON.stringify({ message_id: replyTo, allow_sending_without_reply: true }));
  const r = await fetch('https://api.telegram.org/bot' + token + '/sendPhoto', { method: 'POST', body: fd, signal: AbortSignal.timeout(20000) });
  if (!r.ok) console.error('tg sendPhoto', r.status, (await r.text()).slice(0, 200));
  return r.ok;
}

// Firebase ID token check for any signed-in site user (project ayoub-ai-chat)
export function checkAnyToken(token, jwks, now = Date.now()) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) return null;
  let h, p;
  try { h = JSON.parse(b64u(parts[0]).toString()); p = JSON.parse(b64u(parts[1]).toString()); } catch { return null; }
  if (h.alg !== 'RS256') return null;
  const jwk = (jwks.keys || []).find(k => k.kid === h.kid);
  if (!jwk) return null;
  try { if (!verify('RSA-SHA256', Buffer.from(parts[0] + '.' + parts[1]), createPublicKey({ key: jwk, format: 'jwk' }), b64u(parts[2]))) return null; } catch { return null; }
  const t = Math.floor(now / 1000);
  if (p.iss !== 'https://securetoken.google.com/ayoub-ai-chat' || p.aud !== 'ayoub-ai-chat') return null;
  if (!p.sub || !(p.exp > t) || !(p.iat <= t + 60)) return null;
  return p;
}
export { getJwks };
