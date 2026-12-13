// Ayoub Ai bridge endpoint: used by the unofficial WhatsApp bridge (Baileys) running on a free host.
// Same brain, image and command logic as the Meta webhook, but replies are returned to the caller.
import { loadMem, saveMem, compact, ask, WA_NOTE } from '../lib/brain.js';
import { recordUse } from '../lib/stats.js';
import { handleCommand, loadPrefs, savePrefs, PERSONAS, cairoDayKey, readJson, writeJson, ADMIN_PHONE } from '../lib/feats.js';
import { imageIntent, generateImage, editIntent, editImage } from '../lib/img.js';
import { timingSafeEqual } from 'node:crypto';
import { probe, loginLink, vaultList, vaultDelete, vaultIntent, webIntent, webTask } from '../lib/web.js';

const SITE = 'https://hussam213.github.io/ayoub-ai/';
function toWhatsApp(t) { return t.replace(/\*\*([^*]+)\*\*/g, '*$1*').replace(/^\s*\* /gm, '- ').replace(/^#{1,6}\s*/gm, '').trim(); }
function authed(request) {
  const s = process.env.BRIDGE_SECRET || '';
  const h = request.headers.get('x-bridge-secret') || '';
  const a = Buffer.from(s), b = Buffer.from(h);
  return s.length >= 16 && a.length === b.length && timingSafeEqual(a, b);
}
const J = (o, st = 200) => new Response(JSON.stringify(o), { status: st, headers: { 'Content-Type': 'application/json' } });

export async function GET() { return new Response('Ayoub Ai bridge endpoint', { status: 200 }); }

export async function POST(request) {
  if (!authed(request)) return J({ error: 'forbidden' }, 403);
  let b; try { b = await request.json(); } catch { return J({ error: 'bad json' }, 400); }
  if (b.op === 'authget') return J({ value: await readJson('wb/auth.json', null) });
  if (b.op === 'authset') { await writeJson('wb/auth.json', b.value || {}); return J({ ok: true }); }
  const phone = String(b.from || '').replace(/\D/g, '');
  const text = String(b.text || '').trim();
  if (!phone || (!text && !b.image)) return J({ texts: [] });
  const mkey = 'wb_' + phone.slice(0, 30);
  try { await probe({ uid: phone, branch: 'bridge:entry', msg: text }); } catch (e) {}
  const name = String(b.name || '').slice(0, 60);
  const out = { texts: [] };
  try {
    if (/^\s*(امسح ذاكرتي|مسح الذاكرة|امسح الذاكرة|forget me|reset memory)\s*$/i.test(text)) {
      const m = await loadMem(mkey); m.turns.length = 0; m.summary = ''; await saveMem(mkey, m);
      out.texts.push('تمام، مسحت ذاكرتي عن محادثاتنا القديمة. نبدأ من جديد.');
      await recordUse(mkey, name, phone, '', Date.now()); return J(out);
    }
    const mem = await loadMem(mkey); const h = mem.turns; const prefs = await loadPrefs(mkey);
    const ep = b.image && editIntent(text);
    if (ep) {
      const g = await editImage(mkey, ep, b.image, b.mime || 'image/jpeg', false);
      let note;
      if (g.err) { out.texts.push(g.err); note = g.err; }
      else { out.image = g.b64; out.caption = '🎨 تم التعديل'; note = '[عدّلت صورة للمستخدم: ' + ep.slice(0, 200) + ']'; }
      h.push({ role: 'user', text }); h.push({ role: 'model', text: note });
      await compact(mem); await saveMem(mkey, mem); await recordUse(mkey, name, phone, '', Date.now());
      return J(out);
    }
    const ip = !b.image && imageIntent(text);
    if (ip) {
      const g = await generateImage(mkey, ip, false);
      let note;
      if (g.err) { out.texts.push(g.err); note = g.err; }
      else { out.image = g.b64; out.caption = '🎨 ' + ip.slice(0, 200); note = '[ولّدت صورة للمستخدم عن: ' + ip.slice(0, 200) + ']'; }
      h.push({ role: 'user', text }); h.push({ role: 'model', text: note });
      await compact(mem); await saveMem(mkey, mem); await recordUse(mkey, name, phone, '', Date.now());
      return J(out);
    }
    // owner-only stored logins, same rules as the Meta webhook: his phrasing is read
    // by the cheap classifier first, so any wording lands here before the model.
    if (!b.image && phone === ADMIN_PHONE) {
      const vn = text.replace(/https?:\/\//ig, ' ').replace(/\bwww\./ig, ' ').trim();
      const siteOf = (t) => { const mm = /([a-z0-9-]+(?:\.[a-z0-9-]{2,})+)/i.exec(t); return mm ? mm[1].toLowerCase() : ''; };
      let vi = null;
      try { vi = await vaultIntent(text); } catch (e) { vi = null; }
      if (!vi) {
        if (/^(?:اربط|أربط|ربط|سجل\s+دخول|ضيف\s+حساب|أضيف\s+حساب|اضيف\s+حساب)/i.test(text)) vi = { action: 'connect', site: siteOf(vn) };
        else if (/^(?:امسح|أمسح|احذف|أحذف|شيل)/i.test(text)) vi = { action: 'delete', site: siteOf(vn) };
        else if (/^(?:الحسابات|حساباتي|حساباتى)\s*$/i.test(text)) vi = { action: 'list', site: '' };
      }
      try { await probe({ uid: phone, branch: 'bridge:intent=' + (vi ? vi.action : 'null'), msg: text, site: (vi && vi.site) || '' }); } catch (e) {}
      if (vi && ['connect', 'list', 'delete'].indexOf(vi.action) >= 0) {
        const site = siteOf(vi.site) || siteOf(vn);
        if (vi.action === 'list') {
          const v = await vaultList(phone);
          out.texts.push(v.sites ? (v.sites.length ? 'الحسابات المحفوظة عندك:\n- ' + v.sites.join('\n- ') : 'لسه مفيش حسابات محفوظة.') : '⚠️ ' + v.err);
        } else if (vi.action === 'delete') {
          if (!site) out.texts.push('أي موقع تحب أمسح بياناته؟');
          else { const v = await vaultDelete(site, phone); out.texts.push(v.ok ? 'تم مسح بيانات ' + site + '.' : '⚠️ ' + v.err); }
        } else if (!site) out.texts.push('أي موقع تحب أربطه؟ ابعتهولي وأنا أجهّزلك لينك تسجيل الدخول.');
        else {
          const l = await loginLink(site, phone);
          out.texts.push(l.url
            ? 'تمام. افتح اللينك ده وسجّل دخول على ' + l.site + ':\n' + l.url + '\n\nاللينك بيتستخدم مرة واحدة وبيخلص بعد 10 دقايق.'
            : '⚠️ ' + l.err);
        }
        await recordUse(mkey, name, phone, '', Date.now());
        return J(out);
      }
    }
    // web actions: open a real site, click/type, and answer from what it shows
    if (!b.image) {
      const wq = webIntent(text);
      if (wq) {
        try {
          const w = await webTask(wq, phone === ADMIN_PHONE ? 'ayoub-owner' : '');
          if (w && w.answer) {
            const a = toWhatsApp(w.answer);
            h.push({ role: 'user', text }); h.push({ role: 'model', text: w.note || a.slice(0, 400) });
            await compact(mem); await saveMem(mkey, mem);
            out.texts.push(a); await recordUse(mkey, name, phone, '', Date.now());
            try { await probe({ uid: phone, branch: 'bridge:web', msg: text }); } catch (e) {}
            return J(out);
          }
        } catch (e) { console.error('web failed', String(e.message || e).slice(0, 200)); }
      }
    }
    if (!b.image) {
      try {
        const cmd = await handleCommand({ mkey, phone, uid: '', name, text, notify: async () => {} });
        if (cmd) { try { await probe({ uid: phone, branch: 'bridge:cmd', msg: text }); } catch (e) {} h.push({ role: 'user', text }); h.push({ role: 'model', text: cmd }); await compact(mem); await saveMem(mkey, mem); out.texts.push(cmd); await recordUse(mkey, name, phone, '', Date.now()); return J(out); }
      } catch (e) { console.error('cmd failed', String(e.message || e).slice(0, 200)); }
    }
    try { await probe({ uid: phone, branch: 'bridge:model', msg: text }); } catch (e) {}
    const img = b.image ? { mime: b.mime || 'image/jpeg', data: b.image } : null;
    const userText = b.image ? (text || 'اشرحلي الصورة دي وقولي إيه اللي فيها.') : text;
    h.push({ role: 'user', text: userText + (img ? ' [المستخدم بعت صورة]' : '') });
    const persona = prefs.persona && PERSONAS[prefs.persona] ? '\n\nالشخصية الحالية: ' + PERSONAS[prefs.persona].p : '';
    let reply, failed = false;
    try { reply = toWhatsApp(await ask(h, img, mem.summary, WA_NOTE + persona)); } catch { reply = 'حصل ضغط على الخدمة دلوقتي. جرّب تاني بعد شوية.'; h.pop(); failed = true; }
    if (!failed) h.push({ role: 'model', text: reply });
    const today = cairoDayKey();
    if (!failed && prefs.promoDay !== today) { prefs.promoDay = today; reply += '\n\n📌 عايز مميزات أكتر؟ جرّب موقع Ayoub Ai: ' + SITE; await savePrefs(mkey, prefs); }
    await compact(mem); await saveMem(mkey, mem);
    out.texts.push(reply); await recordUse(mkey, name, phone, '', Date.now());
  } catch (e) { console.error('bridge', String(e.message || e).slice(0, 200)); out.texts.push('حصل خطأ. جرّب تاني بعد شوية.'); }
  return J(out);
}
