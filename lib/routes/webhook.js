// Aybo WhatsApp webhook (Meta WhatsApp Cloud API) - free serverless function
import { loadMem, saveMem, compact, ask, liteText, WA_NOTE } from '../../lib/brain.js';
import { recordUse } from '../../lib/stats.js';
import { handleCommand, loadPrefs, savePrefs, PERSONAS, cairoDayKey, ADMIN_PHONE } from '../../lib/feats.js';
import { imageIntent, generateImage, qualityRequest, generateQuality, waSendImage } from '../../lib/img.js';
import { webIntent, webTask, loginLink, vaultList, vaultDelete, vaultIntent, siteKeyOf, noLink, vaultIntentGuard, opensAddress, rememberLink, recentLink, gateTail } from '../../lib/web.js';

const GRAPH = 'https://graph.facebook.com/v24.0/';
const SITE = 'https://hussam213.github.io/ayoub-ai/app/';
const seen = globalThis.__seen || (globalThis.__seen = new Set());

function toWhatsApp(t) {
  return t
    .replace(/\*\*([^*]+)\*\*/g, '*$1*')
    .replace(/^\s*\* /gm, '- ')
    .replace(/^#{1,6}\s*/gm, '')
    .trim();
}

async function send(to, text, phoneId, uid) {
  const chunks = [];
  for (let i = 0; i < text.length; i += 3800) chunks.push(text.slice(i, i + 3800));
  for (const c of chunks) {
    const r = await fetch(GRAPH + phoneId + '/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.WA_TOKEN },
      body: JSON.stringify(Object.assign({ messaging_product: 'whatsapp', type: 'text', text: { body: c } }, uid ? { recipient: uid } : { to })),
    });
    const rt = await r.text(); if (!r.ok) console.error('send failed', r.status, rt); else console.log('sent ok', rt.slice(0, 300));
  }
}

async function getImage(id) {
  const h = { Authorization: 'Bearer ' + process.env.WA_TOKEN };
  const mr = await fetch(GRAPH + id, { headers: h, signal: AbortSignal.timeout(8000) });
  if (!mr.ok) throw new Error('media meta ' + mr.status);
  const meta = await mr.json();
  const r = await fetch(meta.url, { headers: h, signal: AbortSignal.timeout(12000) });
  if (!r.ok) throw new Error('media dl ' + r.status);
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > 12 * 1024 * 1024) throw new Error('too big');
  return { mime: meta.mime_type || r.headers.get('content-type') || 'image/jpeg', data: buf.toString('base64') };
}

async function verifySig(raw, sig) {
  const secret = process.env.APP_SECRET;
  if (!secret) return true; // optional hardening: set APP_SECRET to enforce
  if (!sig || !sig.startsWith('sha256=')) return false;
  const { createHmac, timingSafeEqual } = await import('node:crypto');
  const mac = createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(mac), b = Buffer.from(sig.slice(7));
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request) {
  const u = new URL(request.url);
  if (u.searchParams.get('hub.mode') === 'subscribe' && u.searchParams.get('hub.verify_token') === process.env.VERIFY_TOKEN) {
    return new Response(u.searchParams.get('hub.challenge') || '', { status: 200 });
  }
  if (!u.searchParams.get('hub.mode')) return new Response('Aybo WhatsApp webhook is running', { status: 200 });
  return new Response('forbidden', { status: 403 });
}

export async function POST(request) {
  const raw = await request.text();
  if (!(await verifySig(raw, request.headers.get('x-hub-signature-256')))) return new Response('bad signature', { status: 401 });
  let body;
  try { body = JSON.parse(raw); } catch { return new Response('ok', { status: 200 }); }
  try {
    for (const entry of body.entry || []) for (const ch of entry.changes || []) {
      const v = ch.value || {};
      console.log('hook', ch.field, 'msgs', (v.messages || []).length, 'statuses', (v.statuses || []).map(x => x.status + ':' + (x.errors ? JSON.stringify(x.errors).slice(0, 300) : '')).join('|'), 'pid', v.metadata?.phone_number_id);
      const phoneId = v.metadata?.phone_number_id;
      if (process.env.PHONE_ID && phoneId !== process.env.PHONE_ID) continue;
      for (const m of v.messages || []) {
        if (seen.has(m.id)) continue;
        seen.add(m.id); if (seen.size > 500) seen.delete(seen.values().next().value);
        const c0 = (v.contacts || [])[0] || {};
        console.log('msgkeys', Object.keys(m).join(','), 'contactkeys', Object.keys(c0).join(','), 'ids', String(m.from_user_id || c0.user_id || '').slice(0, 3));
        fetch(GRAPH + (phoneId || process.env.PHONE_ID) + '/messages', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.WA_TOKEN }, body: JSON.stringify({ messaging_product: 'whatsapp', status: 'read', message_id: m.id, typing_indicator: { type: 'text' } }), signal: AbortSignal.timeout(5000) }).catch(() => {});
        const phone = m.from || '';
        const uid = m.from_user_id || c0.user_id || '';
        const from = phone || uid || c0.wa_id;
        if (!from) { console.error('no sender; msg keys', Object.keys(m).join(','), 'contact keys', Object.keys(c0).join(',')); continue; }
        const statKey = String(uid || phone || from).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
        const pid = phoneId || process.env.PHONE_ID;
        const toUid = phone ? '' : uid;
        const notify = async (mkey, ou, txt) => { await send(ou.to || ou.uid, txt, pid, ou.to ? '' : ou.uid); };
        let reply, sentAlready = false;
        if ((m.type === 'text' && m.text?.body) || (m.type === 'image' && m.image?.id)) {
          const mkey = String(uid || phone || from).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
          const mem = await loadMem(mkey);
          const h = mem.turns;
          const prefs = await loadPrefs(mkey);
          let img = null, userText;
          if (m.type === 'text' && /^\s*(امسح ذاكرتي|مسح الذاكرة|امسح الذاكرة|forget me|reset memory)\s*$/i.test(m.text.body)) {
            mem.turns.length = 0; mem.summary = '';
            await saveMem(mkey, mem);
            await send(from, 'تمام، مسحت ذاكرتي عن محادثاتنا القديمة. نبدأ من جديد.', pid, toUid);
            sentAlready = true; await recordUse(statKey, c0.profile?.name, phone || c0.wa_id || '', uid, Date.now()); continue;
          }
          // image generation (Cloudflare FLUX, free tier, capped per user per day)
          if (m.type === 'text') {
            const qp = qualityRequest(m.text.body);
            const ip = qp || imageIntent(m.text.body);
            if (ip) {
              try {
                const g = qp ? await generateQuality(mkey, qp, phone === ADMIN_PHONE) : await generateImage(mkey, ip, phone === ADMIN_PHONE);
                let note;
                if (g.err) { await send(from, g.err, pid, toUid); note = g.err; }
                else {
                  const ok = await waSendImage(phone, toUid, pid, g.b64, '🎨 ' + ip.slice(0, 200));
                  if (!ok) await send(from, 'الصورة اتولدت بس معرفتش أبعتها. جرّب تاني.', pid, toUid);
                  note = '[ولّدت صورة للمستخدم عن: ' + ip.slice(0, 200) + ']';
                }
                h.push({ role: 'user', text: m.text.body }); h.push({ role: 'model', text: note });
                await compact(mem); await saveMem(mkey, mem);
                sentAlready = true; await recordUse(statKey, c0.profile?.name, phone || c0.wa_id || '', uid, Date.now()); continue;
              } catch (e) { console.error('img failed', String(e.message || e).slice(0, 200)); }
            }
          }
          // owner-only: stored logins. His phrasing is read by a cheap classifier first,
          // so any wording reaches this block before the web-task path and before the
          // model, URL or no URL. Non-owners never get here.
          if (m.type === 'text' && phone === ADMIN_PHONE) {
            const vt = String(m.text.body || '').trim();
            const vn = vt.replace(/https?:\/\//ig, ' ').replace(/\bwww\./ig, ' ').trim();
            
            let vi = null;
            try { vi = await vaultIntent(vt); } catch (e) { vi = null; }
            vi = vaultIntentGuard(vt, vi);
      if (vi && opensAddress(vt)) vi = null;  // «افتح <لينك>» is an open: the browser takes it
            if (!vi) {  // classifier unavailable: keep the plain commands working
              if (/^(?:اربط|أربط|ربط|سجل\s+دخول|ضيف\s+حساب|أضيف\s+حساب|اضيف\s+حساب)/i.test(vt)) vi = { action: 'connect', site: siteKeyOf(vn) };
              else if (/^(?:امسح|أمسح|احذف|أحذف|شيل)/i.test(vt)) vi = { action: 'delete', site: siteKeyOf(vn) };
              else if (/^(?:الحسابات|حساباتي|حساباتى)\s*$/i.test(vt)) vi = { action: 'list', site: '' };
            }
            if (vi && ['connect', 'list', 'delete'].indexOf(vi.action) >= 0) {
              const site = siteKeyOf(vn) || siteKeyOf(vi.site);
              if (vi.action === 'list') {
                const v = await vaultList(phone);
                await send(from, v.sites ? (v.sites.length ? 'الحسابات المحفوظة عندك:\n- ' + v.sites.map(noLink).join('\n- ') : 'لسه مفيش حسابات محفوظة.') : '⚠️ ' + v.err, pid, toUid);
              } else if (vi.action === 'delete') {
                if (!site) await send(from, 'أي موقع تحب أمسح بياناته؟', pid, toUid);
                else {
                  const v = await vaultDelete(site, phone);
                  await send(from, v.ok ? 'تم مسح بيانات ' + site + '.' : '⚠️ ' + v.err, pid, toUid);
                }
              } else {
                if (!site) {
                  const last = recentLink(phone);
                  await send(from, last
                    ? 'تمام، اللينك اللي بعتهولك لسه شغال (10 دقايق من وقت ما بعتّه). لو خلص، ابعت اسم الموقع تاني وأنا أجهّزلك واحد جديد.'
                    : 'أي موقع تحب أربطه؟ ابعتهولي وأنا أجهّزلك لينك تسجيل الدخول.', pid, toUid);
                }
                else {
                  const l = await loginLink(site, phone);
                  if (l.url) rememberLink(phone, site);
                  await send(from, l.url
                    ? 'تمام. افتح اللينك ده وسجّل دخول (صالح مرة واحدة ولمدة 10 دقايق):\n' + l.url
                    : '⚠️ ' + l.err, pid, toUid);
                }
              }
              sentAlready = true; await recordUse(statKey, c0.profile?.name, phone || c0.wa_id || '', uid, Date.now()); continue;
            }
          }
          // web actions: open a real site, click/type, and answer from what it shows
          if (m.type === 'text') {
            const wq = webIntent(m.text.body);
            if (wq) {
              try {
                const w = await webTask(wq, phone === ADMIN_PHONE ? { id: ADMIN_PHONE } : null);
                if (w && w.answer) {
                  let msg = w.answer;
                  if (phone === ADMIN_PHONE && !/https?:\/\//i.test(msg)) msg += await gateTail(w, ADMIN_PHONE);
                  await send(from, toWhatsApp(msg), pid, toUid);
                  h.push({ role: 'user', text: m.text.body });
                  h.push({ role: 'model', text: w.note || w.answer.slice(0, 400) });
                  await compact(mem); await saveMem(mkey, mem);
                  sentAlready = true;
                  await recordUse(statKey, c0.profile?.name, phone || c0.wa_id || '', uid, Date.now());
                  continue;
                }
              } catch (e) { console.error('web failed', String(e.message || e).slice(0, 200)); }
            }
          }
          // feature commands (quiz, reminders, plans, personas, invites) - text only
          if (m.type === 'text') {
            try {
              const cmd = await handleCommand({ mkey, phone, uid, name: c0.profile?.name || '', text: m.text.body, notify });
              if (cmd) {
                h.push({ role: 'user', text: m.text.body });
                h.push({ role: 'model', text: cmd });
                await compact(mem); await saveMem(mkey, mem);
                await send(from, cmd, pid, toUid);
                sentAlready = true;
                await recordUse(statKey, c0.profile?.name, phone || c0.wa_id || '', uid, Date.now());
                continue;
              }
            } catch (e) { console.error('cmd failed', String(e.message || e).slice(0, 200)); }
          }
          if (m.type === 'image') {
            userText = (m.image.caption || '').trim() || 'اشرحلي الصورة دي وقولي إيه اللي فيها.';
            const t0 = Date.now();
            try { img = await getImage(m.image.id); console.log('timing media ms', Date.now() - t0, 'bytes', img.data.length); } catch (e) { console.error('image fetch failed', String(e.message || e)); }
            if (!img) { await send(from, 'معرفتش أحمّل الصورة. ابعتها تاني أو اكتبلي سؤالك.', pid, toUid); continue; }
            h.push({ role: 'user', text: userText + ' [المستخدم بعت صورة]' });
          } else { userText = m.text.body; h.push({ role: 'user', text: userText }); }
          const persona = prefs.persona && PERSONAS[prefs.persona] ? '\n\nالشخصية الحالية: ' + PERSONAS[prefs.persona].p : '';
          let failed = false;
          const t1 = Date.now();
          try { reply = toWhatsApp(await ask(h, img, mem.summary, WA_NOTE + persona)); console.log('timing ask ms', Date.now() - t1, img ? 'image' : 'text'); }
          catch { reply = 'حصل ضغط على الخدمة دلوقتي. جرّب تاني بعد شوية.'; h.pop(); failed = true; }
          if (!reply.startsWith('حصل ضغط')) { h.push({ role: 'model', text: reply }); }
          // tasteful site promo: at most once per user per day, on the first normal answer
          const today = cairoDayKey();
          if (!failed && prefs.promoDay !== today) {
            prefs.promoDay = today;
            reply += '\n\n📌 عايز مميزات أكتر؟ جرّب موقع Aybo: ' + SITE + '\nولو عجبك البوت ابعت رابط دعوتك لأصحابك (اكتب "دعواتي") وافتح شخصيات VIP 👑';
            await savePrefs(mkey, prefs);
          }
          if (!failed) { await send(from, reply, pid, toUid); sentAlready = true; }
          if (img && !failed) {
            const d = await liteText('وصّف الصورة دي بالتفصيل في 2 إلى 3 جمل بالعربي (الأشخاص، الأشياء، أي نص مكتوب بنصه، الألوان، السياق). بدون مقدمات.', [{ inline_data: { mime_type: img.mime, data: img.data } }]);
            const ui = h.length - 2;
            if (d && ui >= 0 && h[ui].role === 'user') h[ui].text = userText + ' [المستخدم بعت صورة، وصفها: ' + d.slice(0, 600) + ']';
          }
          await compact(mem);
          await saveMem(mkey, mem);
        } else {
          reply = 'أنا Aybo. لسه بفهم الرسائل النصية بس، ابعتلي سؤالك كتابة.';
        }
        if (!sentAlready) await send(from, reply, pid, toUid);
        await recordUse(statKey, c0.profile?.name, phone || c0.wa_id || '', uid, Date.now());
      }
    }
  } catch (e) { console.error(e); }
  return new Response('ok', { status: 200 });
}

