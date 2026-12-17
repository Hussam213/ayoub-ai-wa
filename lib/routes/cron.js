// Aybo WhatsApp bot scheduler: sends due reminders and the optional morning study plan.
// Triggered free by a GitHub Actions cron (see .github/workflows/cron.yml). Low-stakes shared key
// only gates triggering the processor; it cannot read user data.
import { loadStats } from '../../lib/stats.js';
import { readJson, writeJson, buildPlan, cairoParts, cairoDayKey } from '../../lib/feats.js';
import { deliverDue } from '../../lib/apppush.js';

// The key comes from the environment and from nowhere else: no literal lives in this repository,
// so a public copy of the code authorizes nothing. When the variable is missing the route refuses
// everything, which is the right way round for a scheduler that sends messages to people.
function cronKey() {
  return String(process.env.CRON_KEY || '');
}
const GRAPH = 'https://graph.facebook.com/v24.0/';

async function sendTG(chat, text) {
  if (!process.env.TG_TOKEN) return false;
  const r = await fetch('https://api.telegram.org/bot' + process.env.TG_TOKEN + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000), body: JSON.stringify({ chat_id: Number(chat), text: String(text).replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*\n]+)\*/g, '$1').slice(0, 3900), disable_web_page_preview: true }) });
  if (!r.ok) { console.error('cron tg send failed', r.status, (await r.text()).slice(0, 200)); return false; }
  return true;
}
const isTG = (uid) => String(uid || '').startsWith('tg:');

async function sendWA(to, uid, text) {
  if (isTG(uid)) return await sendTG(String(uid).slice(3), text);
  const phoneId = process.env.PHONE_ID;
  const r = await fetch(GRAPH + phoneId + '/messages', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.WA_TOKEN },
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify(Object.assign({ messaging_product: 'whatsapp', type: 'text', text: { body: text.slice(0, 3900) } }, uid ? { recipient: uid } : { to })),
  });
  const t = await r.text();
  if (!r.ok) { console.error('cron send failed', r.status, t.slice(0, 250)); return false; }
  return true;
}

export async function GET(request) {
  const u = new URL(request.url);
  // The key travels in a header only. A credential in a URL ends up in access logs, browser
  // history and referrers, so this route no longer accepts one there at all.
  const given = String(request.headers.get('x-cron-key') || '');
  const want = cronKey();
  if (!want || given !== want) return new Response('forbidden', { status: 403 });
  // Auth check with no side effects: answers whether the key was accepted and does nothing else,
  // so the scheduler can be verified without sending a single notification.
  if (u.searchParams.get('check') === '1') {
    return new Response(JSON.stringify({ ok: true, auth: true }), {
      status: 200, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
  }
  const t0 = Date.now();
  const out = { reminders: 0, plans: 0, errors: 0, push: 0 };
  const budget = () => Date.now() - t0 < 22000;

  // 1) due reminders
  try {
    const d = await readJson('wa/reminders.json', { list: [] });
    const now = Date.now();
    const due = (d.list || []).filter(r => r && r.at <= now).slice(0, 40);
    if (due.length) {
      const keep = (d.list || []).filter(r => !(r && r.at <= now));
      for (const r of due) {
        if (!budget()) { keep.push(r); continue; }
        const ok = await sendWA(r.to, r.to ? '' : r.uid, '⏰ تذكير: ' + r.text);
        if (ok) out.reminders++; else { out.errors++; if (r.at > now - 3600000) keep.push(Object.assign({}, r, { at: now + 900000 })); }
      }
      d.list = keep.slice(-400);
      await writeJson('wa/reminders.json', d);
    }
  } catch (e) { out.errors++; console.error('cron reminders', String(e.message || e).slice(0, 150)); }

  // 2) morning study plans (~06:15-08:00 Cairo, once a day per subscriber, 24h window users only)
  try {
    const c = cairoParts();
    if (c.h >= 6 && c.h < 8 && budget()) {
      const today = cairoDayKey();
      const subs = await readJson('wa/plansubs.json', { subs: {} });
      const stats = await loadStats();
      let changed = false, done = 0;
      for (const [mkey, s] of Object.entries(subs.subs || {})) {
        if (!s || s.lastDay === today) continue;
        const last = stats.users && stats.users[mkey] ? stats.users[mkey].l : 0;
        if (!isTG(s.uid) && (!last || Date.now() - last > 24 * 3600000)) { s.lastDay = today; changed = true; continue; } // outside free window: skip today
        if (done >= 10 || !budget()) break; // next cron run picks up the rest
        const plan = await buildPlan(mkey, s.n || '');
        if (plan && (s.to || s.uid)) {
          const ok = await sendWA(s.to, s.to ? '' : s.uid, plan + '\n\n(لإيقاف الخطة اليومية اكتب: وقف خطة الصباح)');
          if (ok) { out.plans++; s.lastDay = today; changed = true; }
          else out.errors++;
        } else { s.lastDay = today; changed = true; }
        done++;
      }
      if (changed) await writeJson('wa/plansubs.json', subs);
    }
  } catch (e) { out.errors++; console.error('cron plans', String(e.message || e).slice(0, 150)); }

    // App notifications: reminders and assistant notes that are due, pushed to the phone.
  try {
    const d = await deliverDue();
    out.push = d.sent || 0;
    out.pushFailed = d.failed || 0;
    out.pushSkipped = d.skipped || 0;
    out.pushReady = !!d.push;
  } catch (e) { out.errors++; console.log('apppush', String((e && e.message) || e).slice(0, 140)); }

return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
    }
