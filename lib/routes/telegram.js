// Aybo Telegram webhook - same brain (memory, images, links, stats) as the WhatsApp bot. Free serverless function.
import { loadMem, saveMem, compact, ask, liteText } from '../../lib/brain.js';
import { webIntent, webTask, loginLink, vaultList, vaultDelete, vaultIntent, siteKeyOf, noLink, vaultIntentGuard, opensAddress, rememberLink, recentLink, gateTail, knownSite } from '../../lib/web.js';
import { recordUse } from '../../lib/stats.js';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { LOGO_B64 } from '../../lib/logo.js';
import { handleCommand, loadPrefs, savePrefs, PERSONAS, cairoDayKey, HELP_TEXT } from '../../lib/feats.js';
import { imageIntent, generateImage, qualityRequest, generateQuality, tgSendPhoto, editIntent, editImage } from '../../lib/img.js';

const SITE = 'https://hussam213.github.io/ayoub-ai/app/';
const WA_LINK = 'https://wa.me/201124076875';
const BUTTONS = { inline_keyboard: [[{ text: '🌐 موقع Aybo', url: SITE }], [{ text: '💬 بوت واتساب', url: WA_LINK }]] };
// slash command aliases -> the Arabic commands the shared feature router understands
const SLASH = [
  [/^\/(?:plan|myplan)$/i, () => 'خطتي'],
  [/^\/(?:morning|dailyplan)$/i, () => 'فعل خطة الصباح'],
  [/^\/(?:stopmorning|stopplan)$/i, () => 'وقف خطة الصباح'],
  [/^\/quiz(?:\s+(.+))?$/i, (m) => 'اختبرني' + (m[1] ? ' في ' + m[1] : '')],
  [/^\/stopquiz$/i, () => 'وقف الاختبار'],
  [/^\/(?:remind|reminder)\s+(.+)$/i, (m) => 'فكرني ' + m[1]],
  [/^\/reminders$/i, () => 'تذكيراتي'],
  [/^\/(?:commands|menu)$/i, () => 'الأوامر'],
  [/^\/personas$/i, () => 'الشخصيات'],
  [/^\/persona\s+(.+)$/i, (m) => 'شخصية ' + m[1]],
  [/^\/(?:invites|invite)$/i, () => 'دعواتي'],
];
const TG_COMMANDS = [
  ['plan', 'خطة مذاكرة النهاردة'], ['morning', 'تفعيل خطة الصباح اليومية'], ['quiz', 'اختبار في مادة، مثال: /quiz فلسفة'],
  ['stopquiz', 'إنهاء الاختبار'], ['remind', 'تذكير، مثال: /remind مذاكرة بكرة الساعة 6 مساء'], ['reminders', 'تذكيراتي'],
  ['personas', 'شخصيات VIP'], ['invites', 'رابط الدعوة بتاعك'], ['commands', 'قايمة الأوامر'], ['forget', 'امسح ذاكرتي'],
];

// The bot's owner is one Telegram account, fixed here. The owner record (tg/owner.json) can only
// be written by that account, in a private chat, by sending /claim. Nothing else can change it:
// there is no shared code to leak and no token-derived override. If the record is ever wrong,
// missing or unreadable, he repairs it himself with /claim and nobody else can take it over.
// Changing owners is a code change plus a deploy, on purpose.
const OWNER_TG = '6976413396';

const TG_NOTE = '\n\nماتقولش أبدًا إنك بعتّ صورة أو سكرين شوت أو إنك صوّرت الشاشة؛ الصور بتتبعت من مسار المتصفح بس. لو المستخدم طلب سكرين شوت ومفيش صورة مرفقة، قول له يبعتلك لينك الصفحة أو يكتب "افتح <اللينك> وابعت سكرين".\n\nتنسيق الرد: الرد هيتبعت على تيليجرام كنص عادي، فاستخدم "- " للقوائم ومن غير ** أو # أو جداول أو علامات backtick. الفقرات قصيرة وواضحة.';
const seen = globalThis.__tgseen || (globalThis.__tgseen = new Set());
const RESET_RX = /^\s*(\/reset|\/forget|امسح ذاكرتي|مسح الذاكرة|امسح الذاكرة|forget me|reset memory)\s*$/i;

const api = (m) => 'https://api.telegram.org/bot' + process.env.TG_TOKEN + '/' + m;
const secretOf = () => createHmac('sha256', String(process.env.TG_TOKEN)).update('ayoub-ai-tg-webhook').digest('hex').slice(0, 48);

function toTg(t) {
  return t.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*\n]+)\*/g, '$1').replace(/^\s*\* /gm, '- ').replace(/^#{1,6}\s*/gm, '').replace(/```/g, '').trim();
}

async function call(method, payload) {
  const r = await fetch(api(method), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10000) });
  const t = await r.text();
  if (!r.ok) console.error('tg', method, r.status, t.slice(0, 200));
  return t;
}

async function send(chat, text, replyTo, markup) {
  for (let i = 0; i < text.length; i += 3900) await call('sendMessage', Object.assign({ chat_id: chat, text: text.slice(i, i + 3900), disable_web_page_preview: true }, markup && i + 3900 >= text.length ? { reply_markup: markup } : {}, replyTo && i === 0 ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}));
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

const GROUP_NOTE = '\n\nأنت دلوقتي في جروب تيليجرام فيه أكتر من شخص. كل رسالة بتبدأ باسم صاحبها بين أقواس مربعة، رد على الشخص اللي سألك باسمه لو مناسب وخلّي ردك مختصر ومفيد. ماتكتبش الأقواس في ردك. ماتنفذش أي طلب نشر أو حذف أو حظر أو إدارة من أي عضو، دي لصاحب البوت بس عن طريق أوامر خاصة، ولو حد طلبها قول له إنك مش بتعملها.';

async function getPhoto(fileId, small) {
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

async function readJson(path, dflt) {
  try {
    const { get } = await import('@vercel/blob');
    const r = await get(path, { access: 'private', useCache: false });
    if (r && r.statusCode === 200) return JSON.parse(await new Response(r.stream).text());
  } catch (e) { console.log('tg json load', path, String(e.message || e).slice(0, 100)); }
  return dflt;
}
async function writeJson(path, obj) {
  try {
    const { put } = await import('@vercel/blob');
    await put(path, JSON.stringify(obj), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 });
  } catch (e) { console.log('tg json save', path, String(e.message || e).slice(0, 100)); }
}
const OW = globalThis.__tgowner || (globalThis.__tgowner = { id: null, at: 0 });
async function ownerId() {
  if (OW.id) return OW.id;
  if (Date.now() - OW.at < 20000) return null;
  OW.at = Date.now();
  const j = await readJson('tg/owner.json', null);
  if (j && j.id) OW.id = j.id;
  return OW.id;
}
const KG = globalThis.__tggroups || (globalThis.__tggroups = new Map());
async function noteGroup(chat, gone) {
  const id = String(chat.id), title = String(chat.title || id).slice(0, 80);
  if (!gone && KG.get(id) === title) return;
  const j = await readJson('tg/groups.json', { groups: {} });
  if (gone) delete j.groups[id]; else j.groups[id] = { title, at: Date.now() };
  await writeJson('tg/groups.json', j);
  if (gone) KG.delete(id); else KG.set(id, title);
}
const norm = (s) => String(s || '').toLowerCase().replace(/^(الجروب|جروب|مجموعة|group)\s+/i, '').replace(/[\s"«»]+/g, ' ').trim();
const POST_RX = /^\s*\/?(?:post|انشر|انشرلي|بوست)\s*(?:(?:في|فى|ف|to|in)\s+([^:：]+?))?\s*[:：]\s*([\s\S]+)$/i;

export async function GET(request) {
  const u = new URL(request.url);
  if (!process.env.TG_TOKEN) return new Response('Telegram bot is not configured yet', { status: 200 });
  if (u.searchParams.get('setup') === 'profile') {
    const site = 'https://hussam213.github.io/ayoub-ai/app/';
    const out = {};
    out.name = await call('setMyName', { name: 'Aybo' });
    out.about = await call('setMyShortDescription', { short_description: 'مساعدك الذكي المجاني من HUSSAM AYOUB - ' + site });
    out.desc = await call('setMyDescription', { description: 'Aybo مساعد ذكاء اصطناعي مجاني من تطوير HUSSAM AYOUB. اسألني في أي حاجة، أو ابعتلي صورة أو رابط وأنا أشرحه.\n\nالموقع: ' + site });
    try {
      const fd = new FormData();
      fd.append('photo', JSON.stringify({ type: 'static', photo: 'attach://logo' }));
      fd.append('logo', new Blob([Buffer.from(LOGO_B64, 'base64')], { type: 'image/jpeg' }), 'logo.jpg');
      const r = await fetch(api('setMyProfilePhoto'), { method: 'POST', body: fd, signal: AbortSignal.timeout(15000) });
      out.photo = (await r.text()).slice(0, 300);
    } catch (e) { out.photo = 'err ' + String(e.message || e).slice(0, 100); }
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (u.searchParams.get('setup') === 'commands') {
    const out = await call('setMyCommands', { commands: TG_COMMANDS.map(([command, description]) => ({ command, description })) });
    return new Response(out, { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (u.searchParams.get('setup') === 'info') {
    const me = JSON.parse(await call('getMe', {}) || '{}').result || {};
    const wi = JSON.parse(await call('getWebhookInfo', {}) || '{}').result || {};
    return new Response(JSON.stringify({ username: me.username, name: me.first_name, webhook: wi.url, pending: wi.pending_update_count, last_error: wi.last_error_message || null }), { status: 200, headers: { 'content-type': 'application/json' } });
  }
  if (u.searchParams.get('setup') === '1') {
    // idempotent: points Telegram at this endpoint with a secret derived from the token
    const out = await call('setWebhook', { url: 'https://' + (request.headers.get('host') || 'ayoub-ai-wa.vercel.app') + '/api/telegram', secret_token: secretOf(), allowed_updates: ['message', 'my_chat_member'], drop_pending_updates: true });
    return new Response(out, { status: 200, headers: { 'content-type': 'application/json' } });
  }
  return new Response('Aybo Telegram webhook is running', { status: 200 });
}

export async function POST(request) {
  if (!process.env.TG_TOKEN) return new Response('not configured', { status: 503 });
  const got = Buffer.from(String(request.headers.get('x-telegram-bot-api-secret-token') || ''));
  const want = Buffer.from(secretOf());
  if (got.length !== want.length || !timingSafeEqual(got, want)) return new Response('forbidden', { status: 403 });
  let up;
  try { up = await request.json(); } catch { return new Response('ok', { status: 200 }); }
  try {
    if (up.my_chat_member) {
      const c = up.my_chat_member.chat, st = up.my_chat_member.new_chat_member?.status;
      if (c && ['group', 'supergroup'].includes(c.type)) await noteGroup(c, ['left', 'kicked'].includes(st));
      return new Response('ok', { status: 200 });
    }
    const m = up.message;
    const ctype = m?.chat?.type;
    if (!m || !['private', 'group', 'supergroup'].includes(ctype) || m.from?.is_bot) return new Response('ok', { status: 200 });
    if (seen.has(up.update_id)) return new Response('ok', { status: 200 });
    seen.add(up.update_id); if (seen.size > 500) seen.delete(seen.values().next().value);
    const chat = m.chat.id;
    const grp = ctype !== 'private';
    const me = grp ? await getMe() : null;
    if (grp) await noteGroup(m.chat);
    const owner = await ownerId();
    // The owner record is JSON, so the id can come back as a number or a string; compare
    // the digits, not the type, or the real owner silently loses every owner-only path.
    const isOwner = !!owner && String(owner) === String(m.from.id);
    const rawAll = m.text || m.caption || '';
    if (grp && /^\/claim\b/i.test(rawAll)) { await send(chat, 'ابعت /claim في شات خاص معايا، مش في الجروب.', m.message_id); return new Response('ok', { status: 200 }); }
    if (!grp) {
      // /claim from the owner's own Telegram account only. The record is written when it is
      // missing OR when it points somewhere else, so a stale or wrong record is repaired by him
      // and cannot be repaired by anyone else. Every other account is refused and nothing is
      // written, so no code, link or message from a stranger can move ownership.
      const cl = /^\/claim(?:@\w+)?(?:\s+.*)?$/i.exec(rawAll);
      if (cl) {
        if (String(m.from.id) !== OWNER_TG) {
          await send(chat, 'الأمر ده لصاحب البوت بس.', m.message_id);
          return new Response('ok', { status: 200 });
        }
        const before = owner ? String(owner) : '';
        await writeJson('tg/owner.json', { id: m.from.id, at: Date.now() });
        OW.id = m.from.id;
        await send(chat, before && before !== String(m.from.id)
          ? 'تم. سجل المالك كان على حساب تاني، واتظبط على حسابك دلوقتي.'
          : 'تم. حسابك بقى هو المالك، وتقدر تبعتلي "انشر في اسم الجروب: النص" وهنشر. اكتب /groups لعرض الجروبات.', m.message_id);
        return new Response('ok', { status: 200 });
      }
    }
    let addressedPost = false;
    if (isOwner) {
      const clean = rawAll.replace(new RegExp('@' + String(me?.username || 'x'), 'ig'), '').trim();
      const addressed = !grp || clean !== rawAll.trim() || /^\/(post|groups)/i.test(rawAll) || m.reply_to_message?.from?.id === me?.id;
      if (addressed && /^\/groups\b/i.test(clean)) {
        const gj = await readJson('tg/groups.json', { groups: {} });
        const names = Object.values(gj.groups).map(g => '- ' + g.title);
        await send(chat, names.length ? 'الجروبات اللي البوت فيها:\n' + names.join('\n') : 'مفيش جروبات متسجلة لسه. ابعت أي رسالة في الجروب أو ضيف البوت تاني.');
        return new Response('ok', { status: 200 });
      }
      const VERB = /^\s*\/?(?:post|publish|انشر|انشري|انشرلي|بوست)(?:@\w+)?(?=[\s:：]|$)\s*/i;
      const isPost = VERB.test(clean);
      if (isPost && !addressed && grp) addressedPost = true;
      if (isPost && (addressed || grp)) {
        let rest = clean.replace(VERB, '').trim();
        const gj = await readJson('tg/groups.json', { groups: {} });
        const list = Object.entries(gj.groups).map(([id, g]) => ({ id, title: g.title }));
        let want = '', body = '';
        const PREP = /^(?:في|فى|ف|ل|لـ|to|in)\s+/i;
        const hasPrep = PREP.test(rest);
        const rest2 = rest.replace(PREP, '').replace(/^(?:الجروب|جروب|مجموعة|group)\s+/i, '').trim();
        const byLen = list.slice().sort((x, y) => y.title.length - x.title.length);
        const hit = byLen.find(g => norm(g.title).length > 1 && rest2.toLowerCase().startsWith(norm(g.title)));
        const colon = /^([^:：]+?)\s*[:：]\s*([\s\S]+)$/.exec(rest2);
        if (hit) { want = norm(hit.title); body = rest2.slice(want.length).replace(/^[\s:：\-]+/, '').trim(); }
        else if (hasPrep && colon) { want = norm(colon[1]); body = colon[2].trim(); }
        else { body = rest2.replace(/^[:：]\s*/, '').trim(); }
        console.log('tg owner post', grp ? 'group' : 'private', 'want=' + want.length, 'body=' + body.length, 'groups=' + list.length);
        if (!body) { await send(chat, 'اكتب النص بعد الأمر، مثال: انشر في اسم الجروب: النص', grp ? m.message_id : 0); return new Response('ok', { status: 200 }); }
        let target = null;
        if (want) {
          const hits = list.filter(g => norm(g.title).includes(want) || want.includes(norm(g.title)));
          const exact = hits.filter(g => norm(g.title) === want);
          const pick = exact.length === 1 ? exact : hits;
          if (pick.length === 1) target = pick[0];
          else { await send(chat, pick.length ? 'فيه أكتر من جروب بالاسم ده، حدد اسم أدق:\n' + pick.map(g => '- ' + g.title).join('\n') : 'ماعرفتش الجروب ده. الجروبات المتاحة:\n' + (list.map(g => '- ' + g.title).join('\n') || '(مفيش)')); return new Response('ok', { status: 200 }); }
        } else if (grp) target = { id: String(chat), title: m.chat.title || '' };
        else if (list.length === 1) target = list[0];
        else { await send(chat, 'حدد الجروب: "انشر في اسم الجروب: النص". الجروبات:\n' + (list.map(g => '- ' + g.title).join('\n') || '(مفيش)')); return new Response('ok', { status: 200 }); }
        const out = JSON.parse((await call('sendMessage', { chat_id: Number(target.id), text: body.slice(0, 3900), disable_web_page_preview: false })) || '{}');
        await send(chat, out.ok ? 'تم النشر في «' + target.title + '».' : 'ماقدرتش أنشر في «' + target.title + '»: ' + String(out.description || 'خطأ').slice(0, 120), grp ? m.message_id : 0);
        return new Response('ok', { status: 200 });
      }
    }
    let text = m.text || m.caption || '';
    let replyTo = 0;
    if (grp) {
      // only answer when addressed: @mention, reply to the bot, or a command
      const uname = String(me.username || '').toLowerCase();
      const ents = m.entities || m.caption_entities || [];
      const mentioned = text.toLowerCase().includes('@' + uname);
      const repliedToBot = !!(m.reply_to_message?.from && (m.reply_to_message.from.id === me.id));
      const cmd = /^\/(ask|ai|ayoub|help|start|forget|reset|image|img|imagine|draw)(@(\w+))?(\s|$)/i.exec(text);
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
    const fkey = 'tg_' + m.from.id;
    const fuid = 'tg:' + m.from.id;
    const notify = async (mk, ou, txt) => { const to = String(ou.uid || '').startsWith('tg:') ? ou.uid.slice(3) : ''; if (to) await send(Number(to), toTg(txt)); };
    // owner-only stored logins, same rules as the WhatsApp entry points: his phrasing is
    // read by the cheap classifier first, so any wording lands here before the model.
    if (isOwner && !grp && text) try {
      const VO = '201032240733';  // the owner's vault identity, shared with his WhatsApp bot
      const vn = text.replace(/https?:\/\//ig, ' ').replace(/\bwww\./ig, ' ').trim();
      
      let vi = null;
      try { vi = await vaultIntent(text); } catch (e) { vi = null; }
      vi = vaultIntentGuard(text, vi);
      if (vi && opensAddress(text)) vi = null;  // «افتح <لينك>» is an open: the browser takes it
      if (!vi) {
        if (/^(?:اربط|أربط|ربط|سجل\s+دخول|ضيف\s+حساب|أضيف\s+حساب|اضيف\s+حساب)/i.test(text)) vi = { action: 'connect', site: siteKeyOf(vn) };
        else if (/^(?:امسح|أمسح|احذف|أحذف|شيل)/i.test(text)) vi = { action: 'delete', site: siteKeyOf(vn) };
        else if (/^(?:الحسابات|حساباتي|حساباتى)\s*$/i.test(text)) vi = { action: 'list', site: '' };
      }
      if (vi && ['connect', 'list', 'delete'].indexOf(vi.action) >= 0) {
        const site = siteKeyOf(vn) || siteKeyOf(vi.site) || knownSite(text);
        let reply;
        if (vi.action === 'list') {
          const v = await vaultList(VO);
          reply = v.sites ? (v.sites.length ? 'الحسابات المحفوظة عندك:\n- ' + v.sites.map(noLink).join('\n- ') : 'لسه مفيش حسابات محفوظة.') : '⚠️ ' + v.err;
        } else if (vi.action === 'delete') {
          if (!site) reply = 'أي موقع تحب أمسح بياناته؟';
          else { const v = await vaultDelete(site, VO); reply = v.ok ? 'تم مسح بيانات ' + site + '.' : '⚠️ ' + v.err; }
        } else if (!site) { const last = recentLink(VO); reply = last ? 'تمام، اللينك اللي بعتهولك لسه شغال (10 دقايق من وقت ما بعتّه). لو خلص، ابعت اسم الموقع تاني وأنا أجهّزلك واحد جديد.' : 'أي موقع تحب أربطه؟ ابعتهولي وأنا أجهّزلك لينك تسجيل الدخول.'; }
        else {
          const l = await loginLink(site, VO);
          if (l.url) rememberLink(VO, site);
          reply = l.url
            ? 'تمام. افتح اللينك ده وسجّل دخول (صالح مرة واحدة ولمدة 10 دقايق):\n' + l.url
            : '⚠️ ' + l.err;
        }
        await send(chat, toTg(reply), replyTo);
        await stat(); return new Response('ok', { status: 200 });
      }
    } catch (e) { console.error('tg vault', String(e.message || e).slice(0, 200)); }
    // Binding a chat to an already signed-in app account (not a sign-in).
    const bd = /^\/start(?:@\w+)?\s+bind_([a-f0-9]{32})\s*$/i.exec(raw0);
    if (bd && !grp) {
      try {
        const { bindChat } = await import('./appbind.js');
        const r = await bindChat(bd[1], chat.id);
        const msg = r.ok
          ? 'اتربط الحساب ✅\nمن دلوقتي اللي تكتبه هنا هيبان في نفس المحادثة جوه التطبيق، وردود التطبيق هتوصلك هنا.'
          : r.why === 'taken' || r.why === 'chat-used'
            ? 'الشات ده مربوط بحساب تاني. افصل الربط من التطبيق الأول.'
            : 'اللينك ده مش صالح أو انتهى. اطلب واحد جديد من التطبيق.';
        await send(chat, msg, replyTo);
      } catch (e) { console.error('tg appbind', String(e.message || e).slice(0, 150)); }
      return new Response('ok', { status: 200 });
    }

    // Deep-link sign-in: the app asked for a one-time token, the person tapped Start here,
    // and this chat is now the only chat that can receive that sign-in's code.
    const lk = /^\/start(?:@\w+)?\s+link_([a-f0-9]{32})\s*$/i.exec(raw0);
    if (lk && !grp) {
      try {
        const token = lk[1].toLowerCase();
        const key = 'applink/' + token + '.json';
        const rec = await readJson(key, null);
        let msg = 'اللينك ده مش صالح أو انتهى. اطلب واحد جديد من التطبيق.';
        if (rec && !rec.used && Date.now() <= (rec.exp || 0)) {
          if (!rec.chat) {
            rec.chat = chat.id;
            await writeJson(key, rec);
            msg = 'اتربطت بالتطبيق ✅\nارجع للتطبيق دلوقتي وهو هيبعتلك كود الدخول هنا.';
          } else if (String(rec.chat) === String(chat.id)) {
            msg = 'الشات ده مربوط بالفعل. ارجع للتطبيق وأكمل.';
          } else {
            msg = 'اللينك ده اتفتح من شات تاني قبل كده. اطلب لينك جديد من التطبيق.';
          }
        }
        await send(chat, msg, replyTo);
      } catch (e) { console.error('tg applink', String(e.message || e).slice(0, 150)); }
      return new Response('ok', { status: 200 });
    }

    const sp = /^\/start(?:@\w+)?\s+inv_([A-Za-z0-9]{4,8})\s*$/i.exec(raw0);
    if (sp && !grp) {
      try {
        const rr = await handleCommand({ mkey: fkey, phone: '', uid: fuid, name, text: 'دعوة ' + sp[1], notify, owner: isOwner });
        if (rr) await send(chat, toTg(rr));
      } catch (e) { console.error('tg invite', String(e.message || e).slice(0, 150)); }
    }
    if (/^\/start\b/i.test(raw0) || (grp && /^\/help\b/i.test(raw0))) {
      await send(chat, 'أهلًا! أنا Aybo، مساعد ذكاء اصطناعي مجاني من تطوير HUSSAM AYOUB. ' + (grp ? 'في الجروب انده عليا بـ @' + me.username + ' أو اعمل ريبلاي على رسالتي أو اكتب /ask وسؤالك. ' : 'اسألني في أي حاجة أو ابعتلي صورة أو رابط. ') + 'لو عايزني أنسى محادثاتنا القديمة اكتب "امسح ذاكرتي". ولقايمة المميزات (خطة مذاكرة، اختبارات، تذكيرات) اكتب /commands.', replyTo, BUTTONS);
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
      if (text && !photoMsg) {
        let ft = raw0.replace(new RegExp('@' + String(me?.username || 'x'), 'ig'), '').trim();
        const cm = /^\/\w+/.test(ft);
        if (cm) for (const [rx, fn] of SLASH) { const mm = rx.exec(ft); if (mm) { ft = fn(mm); break; } }
        else if (grp) ft = text;
        try {
          const qp = qualityRequest(ft);
          const ip = qp || imageIntent(ft);
          if (ip) {
            call('sendChatAction', { chat_id: chat, action: 'upload_photo' });
            const g = qp ? await generateQuality(fkey, qp, isOwner) : await generateImage(fkey, ip, isOwner);
            let note;
            if (g.err) { await send(chat, g.err, replyTo); note = g.err; }
            else {
              const ok = await tgSendPhoto(process.env.TG_TOKEN, chat, g.b64, '🎨 ' + ip.slice(0, 200), replyTo);
              if (!ok) await send(chat, 'الصورة اتولدت بس معرفتش أبعتها. جرّب تاني.', replyTo);
              note = '[ولّدت صورة للمستخدم عن: ' + ip.slice(0, 200) + ']';
            }
            h.push({ role: 'user', text: ft }); h.push({ role: 'model', text: note });
            await compact(mem); await saveMem(key, mem);
            await stat(); return new Response('ok', { status: 200 });
          }
        } catch (e) { console.error('tg img failed', String(e.message || e).slice(0, 200)); }
        try {
          const rpl = (grp && /^(فكرني|فكّرني|ذكرني|ذكّرني)(\s|$)/.test(ft)) ? 'tg:' + chat : fuid;
          const cmd = await handleCommand({ mkey: fkey, phone: '', uid: rpl, name, text: ft, notify, owner: isOwner });
          if (cmd) {
            h.push({ role: 'user', text: ft });
            h.push({ role: 'model', text: cmd });
            await compact(mem); await saveMem(key, mem);
            const helpy = cmd === HELP_TEXT;
            await send(chat, toTg(cmd), replyTo, helpy ? BUTTONS : undefined);
            await stat(); return new Response('ok', { status: 200 });
          }
        } catch (e) { console.error('tg cmd failed', String(e.message || e).slice(0, 200)); }
      }
      if (photoMsg && m.photo && editIntent(text)) {
        try {
          const ps = photoMsg.photo; const pick = ps.find(x => Math.max(x.width || 0, x.height || 0) >= 512) || ps[ps.length - 1];
          const src = await getPhoto(pick.file_id);
          call('sendChatAction', { chat_id: chat, action: 'upload_photo' });
          const g = await editImage(fkey, editIntent(text), src.data, src.mime, isOwner);
          let note;
          if (g.err) { await send(chat, g.err, replyTo); note = g.err; }
          else {
            const ok = await tgSendPhoto(process.env.TG_TOKEN, chat, g.b64, '🎨 تم التعديل', replyTo);
            if (!ok) await send(chat, 'الصورة اتعدلت بس معرفتش أبعتها. جرّب تاني.', replyTo);
            note = '[عدّلت صورة للمستخدم: ' + String(text).slice(0, 200) + ']';
          }
          h.push({ role: 'user', text: String(text) }); h.push({ role: 'model', text: note });
          await compact(mem); await saveMem(key, mem);
          await stat(); return new Response('ok', { status: 200 });
        } catch (e) { console.error('tg edit failed', String(e.message || e).slice(0, 200)); }
      }
      // Web tasks belong to the whole message, not to the photo-edit branch above. This
      // block used to sit inside it, so a plain text message never reached the browser and
      // no screenshot was ever captured for it.
      const runWeb = async (wq2, opts) => {
        const o = opts || {};
        call('sendChatAction', { chat_id: chat, action: 'typing' });
        const w = await webTask(wq2, o.id ? { id: o.id, url: o.url || '' } : null);
        if (!w || !w.answer) return false;
        // One link per message: the connect link is only added when the answer has none.
        let msg = w.answer;
        if (isOwner && !/https?:\/\//i.test(msg)) msg += await gateTail(w, '201032240733');
        // He asked for a screenshot and none came back: say it, so the reply can never read
        // as if an image is on its way.
        if (o.shotAsk && !w.shot) msg += '\n\n(السكرين شوت مش جت المرة دي. جرّب تاني، أو ابعتلي لينك الصفحة اللي عايزها.)';
        await send(chat, toTg(msg), replyTo);
        // One screenshot of the page it ended on, next to the text answer. A failed upload
        // must never cost him the answer, so this never throws.
        if (w.shot) {
          try { await tgSendPhoto(process.env.TG_TOKEN, chat, w.shot, '📸 آخر صفحة وصلتلها', replyTo); }
          catch (e) { console.error('tg shot', String(e.message || e).slice(0, 120)); }
        }
        if (w.url) mem.w = String(w.url).slice(0, 300);
        h.push({ role: 'user', text: wq2 });
        h.push({ role: 'model', text: w.note || w.answer.slice(0, 400) });
        await compact(mem); await saveMem(key, mem);
        await stat();
        return true;
      };
      // "ابعت سكرين شوت" always belongs to the browser task, link or not.
      const wt = String(text || '');
      const shotAsk = /(سكرين|سكرين\s*شوت|screenshot|صورة\s*من\s*الصفحة|صور(?:ة)?\s*الصفحة|وريني\s*شكل)/i.test(wt);
      const wq = webIntent(wt) || (shotAsk && /https?:\/\//i.test(wt) ? wt : null);
      if (wq) {
        try {
          if (await runWeb(wq, { id: isOwner ? '201032240733' : '', shotAsk })) return new Response('ok', { status: 200 });
        } catch (e) { console.error('tg web failed', String(e.message || e).slice(0, 200)); }
      } else if (shotAsk && wt.length < 300) {
        // A screenshot with no link: the owner gets the page we opened last in this chat, or
        // the site he saved; anyone else is asked for the link. Never let the text model
        // answer this one, because it has no image to send.
        let target = '';
        if (isOwner) {
          target = String(mem.w || '');
          if (!target) {
            try {
              const v = await vaultList('201032240733');
              const sites = (v && v.sites) || [];
              if (sites.length) {
                const last = recentLink('201032240733');
                const site = sites.length === 1 ? sites[0] : (last && sites.indexOf(last.site) >= 0 ? last.site : sites[0]);
                target = 'https://' + site + '/';
              }
            } catch (e) { console.error('tg web site failed', String(e.message || e).slice(0, 200)); }
          }
        }
        if (target) {
          try {
            if (await runWeb(wt, { id: isOwner ? '201032240733' : '', url: target, shotAsk: true })) return new Response('ok', { status: 200 });
          } catch (e) { console.error('tg web shot failed', String(e.message || e).slice(0, 200)); }
        }
        await send(chat, 'محتاج صفحة أصوّرها: ابعتيلي لينك الصفحة وأنا أفتحها وأبعتلك السكرين شوت منها.', replyTo);
        await stat(); return new Response('ok', { status: 200 });
      } else if (isOwner && text && text.length < 200 &&
        /(الموقع|الصفحة|الصفحه|المنصة|المنصه|السايت)/.test(text) &&
        /(ابعت|هات|وريني|افتح|اقرأ|اقرا|شوف|صوّر|صور|QR|كيو\s*ار|دخل|سجّل|سجل)/i.test(text)) {
        // "ابعت الQR اللي على الموقع" with no link: go to the site he already saved.
        try {
          const v = await vaultList('201032240733');
          const sites = (v && v.sites) || [];
          if (sites.length) {
            const last = recentLink('201032240733');
            const site = sites.length === 1 ? sites[0] : (last && sites.indexOf(last.site) >= 0 ? last.site : sites[0]);
            if (await runWeb(text, { id: '201032240733', url: 'https://' + site + '/' })) return new Response('ok', { status: 200 });
          }
        } catch (e) { console.error('tg web site failed', String(e.message || e).slice(0, 200)); }
      }
      let img = null, userText = text || 'اشرحلي الصورة دي وقولي إيه اللي فيها.';
      if (grp && rp && (rp.text || rp.caption) && !m.photo) userText += '\n[رسالة مردود عليها: ' + String(rp.text || rp.caption).slice(0, 1500) + ']';
      if (photoMsg) {
        try { img = await getPhoto(photoMsg.photo[photoMsg.photo.length - 1].file_id); } catch (e) { console.error('tg image', String(e.message || e)); }
        if (!img) { await send(chat, 'معرفتش أحمّل الصورة. ابعتها تاني أو اكتبلي سؤالك.', replyTo); await stat(); return new Response('ok', { status: 200 }); }
      }
      const tag = grp ? '[' + (name || uname2 || 'عضو') + ']: ' : '';
      h.push({ role: 'user', text: tag + userText + (img ? ' [المستخدم بعت صورة]' : '') });
      const fp = await loadPrefs(fkey);
      const persona = fp.persona && PERSONAS[fp.persona] ? '\n\nالشخصية الحالية: ' + PERSONAS[fp.persona].p : '';
      let reply, failed = false;
      try { reply = toTg(await ask(h, img, mem.summary, TG_NOTE + (grp ? GROUP_NOTE : '') + persona)); }
      catch { reply = 'حصل ضغط على الخدمة دلوقتي. جرّب تاني بعد شوية.'; h.pop(); failed = true; }
      let btn;
      if (!failed && !grp && fp.promoDay !== cairoDayKey()) {
        fp.promoDay = cairoDayKey(); await savePrefs(fkey, fp);
        reply += '\n\n📌 عايز مميزات أكتر؟ جرّب الموقع وبوت واتساب من الزراير تحت. ولو عجبك البوت ابعت رابط دعوتك لأصحابك (اكتب /invites) وافتح شخصيات VIP 👑';
        btn = BUTTONS;
      }
      await send(chat, reply, replyTo, btn);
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
      await send(chat, 'أنا Aybo. بفهم الرسائل النصية والصور بس، ابعتلي سؤالك كتابة أو صورة.', replyTo);
    }
    await stat();
  } catch (e) { console.error(e); }
  return new Response('ok', { status: 200 });
}

