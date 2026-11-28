// Ayoub Ai image generation: Cloudflare Workers AI (FLUX.1 schnell), free tier only.
// Chat model is unchanged. Arabic prompts are translated to English by the existing lite model first.
import { liteText } from './brain.js';
import { readJson, writeJson, cairoDayKey } from './feats.js';
import { createPublicKey, verify } from 'node:crypto';
import { b64u, getJwks } from './stats.js';

export const IMG_CAP = 3;        // images per user per day
export const OWNER_CAP = 10;     // owner testing
export const GLOBAL_CAP = 40;    // total per day, keeps us inside the free 10,000 neurons/day
const MODEL = '@cf/black-forest-labs/flux-1-schnell';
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
export async function generateImage(key, raw, owner) {
  if (!process.env.CF_API_TOKEN || !process.env.CF_ACCOUNT_ID) return { err: 'توليد الصور مش متفعّل دلوقتي.' };
  const cap = owner ? OWNER_CAP : IMG_CAP;
  const q = await useQuota(key, cap, false);
  if (q.err === 'global') return { err: 'خدمة الصور المجانية وصلت للحد النهاردة. جرّب بكرة 🎨' };
  if (q.err === 'user') return { err: 'وصلت للحد اليومي (' + cap + ' صور). جرّب بكرة 🎨' };
  const en = await toEnglish(raw);
  if (!en) return { err: 'معرفتش أفهم وصف الصورة. جرّب توصفها بشكل تاني.' };
  if (/^BLOCKED\b/i.test(en)) return { err: 'مقدرش أرسم الطلب ده. جرّب وصف تاني 🙂' };
  try {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + process.env.CF_ACCOUNT_ID + '/ai/run/' + MODEL, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.CF_API_TOKEN },
      body: JSON.stringify({ prompt: en, steps: 4 }), signal: AbortSignal.timeout(45000),
    });
    const t = await r.text();
    if (!r.ok) { console.error('cf image', r.status, t.slice(0, 200)); return { err: r.status === 429 || r.status === 403 ? 'خدمة الصور المجانية وصلت للحد النهاردة. جرّب بكرة 🎨' : 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.' }; }
    const j = JSON.parse(t);
    const b64 = (j.result && j.result.image) || j.image;
    if (!b64) return { err: 'الصورة ماطلعتش. جرّب وصف تاني.' };
    await useQuota(key, cap, true);
    return { b64, en };
  } catch (e) { console.error('cf image', String(e.message || e).slice(0, 160)); return { err: 'حصل خطأ في توليد الصورة. جرّب تاني بعد شوية.' }; }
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
