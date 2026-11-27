// Ayoub Ai Telegram webhook - same brain (memory, images, links, stats) as the WhatsApp bot. Free serverless function.
import { loadMem, saveMem, compact, ask, liteText } from '../lib/brain.js';
import { recordUse } from '../lib/stats.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { LOGO_B64 } from '../lib/logo.js';

const TG_NOTE = '\n\nتنسيق الرد: الرد هيتبعت على تيليجرام كنص عادي، فاستخدم "- " للقوائم ومن غير ** أو # أو جداول أو علامات backtick. الفقرات قصيرة وواضحة.';
const seen = globalThis.__tgseen || (globalThis.__tgseen = new Set());
const RESET_RX = /^\s*(\/reset|\/forget|امسح ذاكرتي|مسح الذاكرة|امسح الذاكرة|forget me|reset memory)\s*$/i;

const api = (m) => 'https://api.telegram.org/bot' + process.env.TG_TOKEN + '/' + m;
const secretOf = () => createHmac('sha256', String(process.env.TG_TOKEN)).update('ayoub-ai-tg-webhook').digest('hex').slice(0, 48);

function toTg(t) {
  return t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/^\s*\* /gm, '- ').replace(/^#{1,6}\s*/gm, '').replace(/```/g, '').trim();
}

async function call(method, payload) {
  const r = await fetch(api(method), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
  const t = await r.text();
  if (!r.ok) console.error('tg', method, r.status, t.slice(0, 200));
  return t;
}

async function send(chat, text, replyTo) {
  for (let i = 0; i < text.length; i += 3900) await call('sendMessage', Object.assign({ chat_id: chat, text: text.slice(i, i + 3900), disable_web_page_preview: true }, replyTo && i === 0 ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}));
}

const ME = globalThis.__tgme || (globalThis.__tgme = { v: null });
async function getMe() {
  if (ME.v) return ME.v;
  try { const r = await fetch(api('getMe'), { signal: AbortSignal.timeout(6000) }); const j = await r.json(); if (j.result) ME.v = j.result; } catch (e) { /* ignore */ }
  return ME.v || { id: 0, username: 'Ai_Ayoub_bot' };
}

async function isAdmin(chat, uid) {
  try {
    const r = await fetch(api('getChatMember') + '?chat_id=' + chat + '&user_id=' + uid, { signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    return ['creator', 'administrator'].includes(j.result?.status);
  } catch (e) { return false; }
}

const GROUP_NOTE = '\n\nأنت دلوقتي في جروب تيليجرام فيه أكتر من شخص. كل رسالة بتبدأ باسم صاحبها بين أقواس مربعة، رد على الشخص اللي سألك باسمه لو مناسب وخلّي ردك مختصر ومفيد. ماتكتبش الأقواس في ردك.';

async function getPhoto(fileId) {
  const r = await fetch(api('getFile') + '?file_id=' + encodeURIComponent(fileId), { signal: AbortSignal.timeout(8000) });
  const j = await r.json();
  const p = j.result?.file_path;
  if (!p) throw new Error('no file path');
  const d = await fetch('https://api.telegram.org/file/bot' + process.env.TG_TOKEN + '/' + p, { signal: AbortSignal.timeout(12000) });
  if (!d.ok) throw new Error('dl ' + d.status);
  const buf = Buffer.from(await d.arrayBuffer());
  if (buf.length > 12 * 1024 * 1024) throw new Error('too big');
  const mime = /\.png$/i.test(p) ? 'image/png' : /\.webp$/i.test(p) ? 'image/webp' : 'image/jpeg';
  return { mime, data: buf.toString('base64') };
}

export async function GET(request) {
  const u = new URL(request.url);
  if (!process.env.TG_TOKEN) return new Response('Telegram bot is not configured yet', { status: 200 });
  if (u.searchParams.get('setup') === 'profile') {
    const site = 'https://hussam213.github.io/ayoub-ai/';
    const out = {};
    out.name = await call('setMyName', { name: 'Ayoub Ai' });
    out.about = await call('setMyShortDescription', { short_description: 'مساعدك الذكي المجاني من HUSSAM AYOUB - ' + site });
    out.desc = await call('setMyDescription', { description: 'Ayoub Ai مساعد ذكاء اصطناعي مجاني من تطوير HUSSAM AYOUB. اسألني في أي حاجة، أو ابعتلي صورة أو رابط وأنا أشرحه.\n\nالموقع: ' + site });
    try {
      const fd = new FormData();
      fd.append('photo', JSON.stringify({ type: 'static', photo: 'attach://logo' }));
      fd.append('logo', new Blob([Buffer.from(LOGO_B64, 'base64')], { type: 'image/jpeg' }), 'logo.jpg');
      const r = await fetch(api('setMyProfilePhoto'), { method: 'POST', body: fd, signal: AbortSignal.timeout(15000) });
      out.photo = (await r.text()).slice(0, 300);
    } catch (e) { out.photo = 'err ' + String(e.message || e).slice(0, 100); }
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (u.searchParams.get('setup') === 'info') {
    const me = JSON.parse(await call('getMe', {}) || '{}').result || {};
    const wi = JSON.parse(await call('getWebhookInfo', {}) || '{}').result || {};
    return new Response(JSON.stringify({ username: me.username, name: me.first_name, webhook: wi.url, pending: wi.pending_update_count, last_error: wi.last_error_message || null }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (u.searchParams.get('setup') === '1') {
    // idempotent: points Telegram at this endpoint with a secret derived from the token
    const out = await call('setWebhook', { url: 'https://' + (request.headers.get('host') || 'ayoub-ai-wa.vercel.app') + '/api/telegram', secret_token: secretOf(), allowed_updates: ['message'], drop_pending_updates: true });
    return new Response(out, { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('Ayoub Ai Telegram webhook is running', { status: 200 });
}

export async function POST(request) {
  if (!process.env.TG_TOKEN) return new Response('not configured', { status: 503 });
  const got = Buffer.from(String(request.headers.get('x-telegram-bot-api-secret-token') || ''));
  const want = Buffer.from(secretOf());
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response('forbidden', { status: 403 });
  let up;
  try { up = await request.json(); } catch { return new Response('ok', { status: 200 }); }
  try {
    const m = up.message;
    const ctype = m?.chat?.type;
    if (!m || !['private', 'group', 'supergroup'].includes(ctype) || m.from?.is_bot) return new Response('ok', { status: 200 });
    if (seen.has(up.update_id)) return new Response('ok', { status: 200 });
    seen.add(up.update_id); if (seen.size > 500) seen.delete(seen.values().next().value);
    const chat = m.chat.id;
    const grp = ctype !== 'private';
    const me = grp ? await getMe() : null;
    let text = m.text || m.caption || '';
    let replyTo = 0;
    if (grp) {
      // only answer when addressed: @mention, reply to the bot, or a command
      const uname = String(me.username || '').toLowerCase();
      const ents = m.entities || m.caption_entities || [];
      const mentioned = text.toLowerCase().includes('@' + uname);
      const repliedToBot = !!(m.reply_to_message?.from && (m.reply_to_message.from.id === me.id));
      const cmd = /^\/(ask|ai|ayoub|help|start|forget|reset)(@(\w+))?(\s|$)/i.exec(text);
      const cmdForOther = cmd && cmd[3] && cmd[3].toLowerCase() !== uname;
      if (cmdForOther || !(mentioned || repliedToBot || cmd)) return new Response('ok', { status: 200 });
      text = text.replace(new RegExp('@' + uname, 'ig'), '').replace(/^\/(ask|ai|ayoub)(@\w+)?\s*/i, '').trim();
      replyTo = m.message_id;
    }
    const key = grp ? 'tgg_' + chat : 'tg_' + m.from.id;
    const name = [m.from.first_name, m.from.last_name].filter(Boolean).join(' ');
    const uname2 = m.from.username || '';
    const stat = () => recordUse('tg_' + m.from.id, name, '', 'tg:' + m.from.id, Date.now(), { t: uname2, g: grp ? String(m.chat.title || '') : '' });
    console.log('tg msg', ctype, m.photo ? 'photo' : text ? 'text' : 'other');
    call('sendChatAction', { chat_id: chat, action: 'typing' });
    const raw0 = m.text || m.caption || '';
    if (/^\/start\b/i.test(raw0) || (grp && /^\/help\b/i.test(raw0))) {
      await send(chat, 'أهلًا! أنا Ayoub Ai، مساعد ذكاء اصطناعي مجاني من تطوير HUSSAM AYOUB. ' + (grp ? 'في الجروب انده عليا بـ @' + me.username + ' أو اعمل ريبلاي على رسالتي أو اكتب /ask وسؤالك. ' : 'اسألني في أي حاجة أو ابعتلي صورة أو رابط. ') + 'لو عايزني أنسى محادثاتنا القديمة اكتب "امسح ذاكرتي".', replyTo);
      await stat(); return new Response('ok', { status: 200 });
    }
    const rp = m.reply_to_message;
    const photoMsg = m.photo ? m : (grp && rp?.photo ? rp : null);
    if (text || photoMsg) {
      const mem = await loadMem(key);
      const h = mem.turns;
      if (RESET_RX.test(raw0.replace(new RegExp('@' + String(me?.username || 'x'), 'ig'), '').trim()) || /^\/(forget|reset)\b/i.test(raw0)) {
        if (grp && !(await isAdmin(chat, m.from.id))) { await send(chat, 'مسح ذاكرة الجروب لأدمن الجروب بس.', replyTo); return new Response('ok', { status: 200 }); }
        mem.turns.length = 0; mem.summary = '';
        await saveMem(key, mem);
        await send(chat, 'تمام، مسحت ذاكرتي عن محادثاتنا القديمة. نبدأ من جديد.', replyTo);
        await stat(); return new Response('ok', { status: 200 });
      }
      let img = null, userText = text || 'اشرحلي الصورة دي وقولي إيه اللي فيها.';
      if (grp && rp && (rp.text || rp.caption) && !m.photo) userText += '\n[رسالة مردود عليها: ' + String(rp.text || rp.caption).slice(0, 1500) + ']';
      if (photoMsg) {
        try { img = await getPhoto(photoMsg.photo[photoMsg.photo.length - 1].file_id); } catch (e) { console.error('tg image', String(e.message || e)); }
        if (!img) { await send(chat, 'معرفتش أحمّل الصورة. ابعتها تاني أو اكتبلي سؤالك.', replyTo); await stat(); return new Response('ok', { status: 200 }); }
      }
      const tag = grp ? '[' + (name || uname2 || 'عضو') + ']: ' : '';
      h.push({ role: 'user', text: tag + userText + (img ? ' [المستخدم بعت صورة]' : '') });
      let reply, failed = false;
      try { reply = toTg(await ask(h, img, mem.summary, TG_NOTE + (grp ? GROUP_NOTE : ''))); }
      catch { reply = 'حصل ضغط على الخدمة دلوقتي. جرّب تاني بعد شوية.'; h.pop(); failed = true; }
      await send(chat, reply, replyTo);
      if (!failed) {
        h.push({ role: 'model', text: reply });
        if (img) {
          const d = await liteText('وصّف الصورة دي بالتفصيل في 2 إلى 3 جمل بالعربي (الأشخاص، الأشياء، أي نص مكتوب بنصه، الألوان، السياق). بدون مقدمات.', [{ inline_data: { mime_type: img.mime, data: img.data } }]);
          const ui = h.length - 2;
          if (d && ui >= 0 && h[ui].role === 'user') h[ui].text = tag + userText + ' [المستخدم بعت صورة، وصفها: ' + d.slice(0, 600) + ']';
        }
        await compact(mem);
        await saveMem(key, mem);
      }
    } else {
      await send(chat, 'أنا Ayoub Ai. بفهم الرسائل النصية والصور بس، ابعتلي سؤالك كتابة أو صورة.', replyTo);
    }
    await stat();
  } catch (e) { console.error(e); }
  return new Response('ok', { status: 200 });
}
