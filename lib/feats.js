// Aybo WhatsApp bot features: VIP personas, invites, quiz mode, reminders, daily study plans.
// Free tier only: state lives in the same private Vercel Blob store as memory and stats.
import { liteText, loadMem } from './brain.js';

export const ADMIN_PHONE = '201032240733';
export const VIP_AT = 5;
export const BOT_NUMBER = '201124076875';

export const PERSONAS = {
  teacher: { n: '👩‍🏫 مدرس صبور', d: 'بيشرح خطوة خطوة ببساطة ويتأكد إنك فاهم', p: 'اتصرف كمدرس صبور جدًا وودود. اشرح كل حاجة ببساطة وخطوة خطوة بأمثلة من الحياة، ولا تستعجل، وبعد الشرح اسأل سؤال قصير تتأكد بيه إن الطالب فهم. شجّعه دائمًا.' },
  exam: { n: '📚 مراجعة ليلة الامتحان', d: 'ملخصات سريعة ونقاط مهمة وأسئلة متوقعة', p: 'اتصرف كمدرس مراجعة ليلة الامتحان: اختصر الدرس في نقاط مركّزة، ركّز على اللي بيجي في الامتحان، اذكر القواعد والتعريفات المهمة، واختم بـ 3 أسئلة متوقعة مع إجاباتها المختصرة. خليك سريع ومباشر.' },
  letter: { n: '✉️ كاتب رسائل رسمية', d: 'رسائل وطلبات وشكاوى بصياغة رسمية مرتبة', p: 'اتصرف ككاتب رسائل رسمية محترف. اكتب الطلبات والشكاوى والرسائل بالفصحى المبسطة الرسمية بتنسيق مرتب (تحية، موضوع، صلب الرسالة، ختام). لو ناقص بيانات اسأل عنها باختصار قبل الكتابة.' },
};

export const HELP_TEXT = [
  'أنا Aybo. اسألني أي سؤال عادي، ودي المميزات الإضافية:',
  '- اكتب *اختبرني في* + المادة (مثال: اختبرني في الفلسفة) وهسألك سؤال ورا سؤال وأصححلك. لإنهاء الاختبار اكتب *وقف الاختبار*.',
  '- اكتب *فكرني بـ* + الحاجة + الوقت (مثال: فكرني بالمذاكرة الساعة 7 مساء) وأنا أفكرك.',
  '- اكتب *تذكيراتي* عشان تشوف أو تمسح تذكيراتك.',
  '- اكتب *خطتي* وأنا أعملك خطة مذاكرة للنهاردة. ولو عايزها كل صبح لوحدها اكتب *فعل خطة الصباح*.',
  '- اكتب *ارسم* + وصف الصورة (مثال: ارسم قطة رائد فضاء) وأنا أولّدلك صورة مجانًا، لحد 3 صور في اليوم.',
  '- عايز جودة أعلى؟ اكتب *جودة عالية* قبل الطلب (مثال: جودة عالية ارسم قطة) وأولّدها بموديل أقوى — صورة واحدة في اليوم.',
  '- ابعتلي *صورة* أي سؤال أو صفحة وأنا أقراها وأشرحها.',
  '- اكتب *دعواتي* عشان تاخد رابط الدعوة بتاعك. اللي يوصل ' + VIP_AT + ' دعوات يفتح *شخصيات VIP* (مدرس صبور، مراجعة ليلة الامتحان، كاتب رسائل رسمية) بأمر *الشخصيات*.',
  '- اكتب *امسح ذاكرتي* لو عايز أنسى كل اللي فات.',
].join('\n');

// ---------- blob helpers ----------
export async function readJson(path, dflt) {
  try {
    const { get } = await import('@vercel/blob');
    const r = await get(path, { access: 'private', useCache: false });
    if (r && r.statusCode === 200) return JSON.parse(await new Response(r.stream).text());
  } catch (e) { console.log('json load', path, String(e.message || e).slice(0, 100)); }
  return dflt;
}
export async function writeJson(path, obj) {
  try {
    const { put } = await import('@vercel/blob');
    await put(path, JSON.stringify(obj), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 });
    return true;
  } catch (e) { console.log('json save', path, String(e.message || e).slice(0, 100)); return false; }
}

// ---------- Cairo time ----------
export function cairoParts(d = new Date()) {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'long' }).formatToParts(d);
  const g = (t) => (p.find(x => x.type === t) || {}).value;
  return { y: +g('year'), mo: +g('month'), d: +g('day'), h: +g('hour') % 24, mi: +g('minute'), wd: g('weekday') };
}
export function cairoDayKey(ts = Date.now()) { const c = cairoParts(new Date(ts)); return c.y + '-' + String(c.mo).padStart(2, '0') + '-' + String(c.d).padStart(2, '0'); }
export function cairoStamp(d = new Date()) { const c = cairoParts(d); const AR = { Saturday: 'السبت', Sunday: 'الأحد', Monday: 'الاتنين', Tuesday: 'التلات', Wednesday: 'الأربع', Thursday: 'الخميس', Friday: 'الجمعة' }; return (AR[c.wd] || c.wd) + ' ' + c.d + '/' + c.mo + '، الساعة ' + c.h + ':' + String(c.mi).padStart(2, '0'); }
// wall-clock Cairo time -> epoch ms (handles the UTC+2/+3 offset at that moment)
export function cairoToMs(y, mo, d, h, mi) {
  let guess = Date.UTC(y, mo - 1, d, h, mi);
  for (let i = 0; i < 2; i++) {
    const c = cairoParts(new Date(guess));
    const wall = Date.UTC(c.y, c.mo - 1, c.d, c.h, c.mi);
    guess += Date.UTC(y, mo - 1, d, h, mi) - wall;
  }
  return guess;
}

// ---------- per-user prefs (persona, quiz) ----------
const PREFS = globalThis.__prefs || (globalThis.__prefs = new Map());
export async function loadPrefs(mkey) {
  if (PREFS.has(mkey)) return PREFS.get(mkey);
  const p = await readJson('wa/prefs/' + mkey + '.json', null);
  const v = p && typeof p === 'object' ? p : {};
  PREFS.set(mkey, v);
  return v;
}
export async function savePrefs(mkey, v) {
  PREFS.set(mkey, v);
  await writeJson('wa/prefs/' + mkey + '.json', v);
}

// ---------- invites / VIP ----------
const INV = globalThis.__inv || (globalThis.__inv = { at: 0, data: null });
export async function loadInvites(force) {
  if (!force && INV.data && Date.now() - INV.at < 60000) return INV.data;
  const d = await readJson('wa/invites.json', null);
  INV.data = d && d.byCode ? d : { byCode: {}, byUser: {} };
  INV.at = Date.now();
  return INV.data;
}
export async function saveInvites(d) { INV.data = d; INV.at = Date.now(); await writeJson('wa/invites.json', d); }
export async function inviteCode(mkey) {
  const { createHash } = await import('node:crypto');
  const h = createHash('sha256').update('ayoub-wa-invite:' + mkey).digest();
  const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 6; i++) s += A[h[i] % A.length];
  return s;
}
export const TG_BOT = 'Ai_Ayoub_bot';
export function inviteLink(code, tg) {
  if (tg) return 'https://t.me/' + TG_BOT + '?start=inv_' + code;
  return 'https://wa.me/' + BOT_NUMBER + '?text=' + encodeURIComponent('دعوة ' + code);
}
export async function isVip(mkey, phone, owner) {
  const pd = String(phone || '').replace(/\D/g, '');
  if (pd === ADMIN_PHONE || owner) return true;
  const d = await loadInvites();
  const u = d.byUser[mkey];
  return !!(u && (u.vip || (u.n || 0) >= VIP_AT));
}
// remember how to reach a user (for inviter notifications), best effort
function touchContact(d, mkey, phone, uid) {
  const u = d.byUser[mkey] || (d.byUser[mkey] = {});
  if (phone) u.to = String(phone);
  if (uid) u.uid = String(uid);
  return u;
}
// returns {reply} when the message redeemed an invite code, else null
export async function redeemInvite(mkey, text, name, phone, uid) {
  const m = /(?:^|\s)دعوة\s*[:#]?\s*([A-Za-z0-9]{4,8})\b/i.exec(text || '') || (/^[A-Za-z0-9]{6}$/.test((text || '').trim()) ? [null, text.trim()] : null);
  if (!m) return null;
  const code = m[1].toUpperCase();
  const d = await loadInvites(true);
  const me = touchContact(d, mkey, phone, uid);
  if (me.invitedBy) { await saveInvites(d); return { reply: null }; } // already counted once
  const own = await inviteCode(mkey);
  if (code === own) { await saveInvites(d); return { reply: null }; }
  const entry = d.byCode[code];
  if (!entry || !entry.owner) { await saveInvites(d); return { reply: null }; }
  me.invitedBy = code;
  entry.n = (entry.n || 0) + 1;
  const ou = d.byUser[entry.owner] || (d.byUser[entry.owner] = {});
  ou.code = code; ou.n = entry.n;
  if (entry.n >= VIP_AT && !ou.vip) { ou.vip = true; ou.vipNotified = false; }
  await saveInvites(d);
  return { reply: 'تمام! اتسجلت بدعوة من صاحبك ✅', notifyOwner: entry.owner, count: entry.n, vipNow: entry.n >= VIP_AT };
}

// ---------- quiz mode ----------
const QUIZ_N = 10;
export async function startQuiz(mkey, subject) {
  const prefs = await loadPrefs(mkey);
  const q = { subject: subject || 'عام', i: 0, score: 0, q: '', a: '', log: [] };
  prefs.quiz = q;
  await savePrefs(mkey, prefs);
  return nextQuestion(mkey, q);
}
async function nextQuestion(mkey, q) {
  const prev = q.log.slice(-6).map((x, i) => (i + 1) + '. ' + x.q).join('\n');
  const t = await liteText(
    'أنت بتعمل اختبار سريع لطالب في مادة "' + q.subject + '" (مستوى طالب مدارس في مصر). اكتب سؤال واحد بس، متنوع ومناسب للمستوى، ومعاه الإجابة النموذجية. ' +
    (prev ? 'أسئلة اتسألت قبل كده (ماتعيدهاش):\n' + prev + '\n' : '') +
    'الصيغة بالضبط سطرين:\nس: السؤال هنا\nج: الإجابة المختصرة هنا');
  const m = /س\s*[:：]\s*(.+)\n\s*ج\s*[:：]\s*(.+)/s.exec(t || '');
  if (!m) { const prefs = await loadPrefs(mkey); delete prefs.quiz; await savePrefs(mkey, prefs); return 'حصلت مشكلة في تجهيز السؤال. جرّب تاني بـ "اختبرني في ' + q.subject + '".'; }
  q.q = m[1].trim().slice(0, 500);
  q.a = m[2].trim().slice(0, 500);
  q.log.push({ q: q.q, a: q.a });
  q.i += 1;
  const prefs = await loadPrefs(mkey);
  prefs.quiz = q;
  await savePrefs(mkey, prefs);
  return '📝 *سؤال ' + q.i + ' من ' + QUIZ_N + ' (' + q.subject + '):*\n' + q.q;
}
export async function gradeAnswer(mkey, answer) {
  const prefs = await loadPrefs(mkey);
  const q = prefs.quiz;
  if (!q || !q.q) return null;
  const t = await liteText(
    'أنت مصحح في اختبار مادة "' + q.subject + '".\nالسؤال: ' + q.q + '\nالإجابة النموذجية: ' + q.a + '\nإجابة الطالب: ' + String(answer || '').slice(0, 800) +
    '\nقيّم إجابة الطالب بمرونة (المعنى الصحيح يكفي حتى لو الصياغة مختلفة). ابدأ ردك بكلمة "صحيح" لو الإجابة صح أو مقبولة، أو "غلط" لو غلط، وبعدها في سطر واحد اشرح باختصار واذكر الإجابة الصحيحة لو غلط.');
  const right = /^\s*صحيح/.test(t || '');
  if (right) q.score += 1;
  let out = (right ? '✅ ' : '❌ ') + (t || '').replace(/^\s*(صحيح|غلط)[.،:\s]*/, '').trim();
  if (!out) out = right ? 'إجابة صحيحة!' : 'الإجابة الصحيحة: ' + q.a;
  if (q.i >= QUIZ_N) {
    delete prefs.quiz;
    await savePrefs(mkey, prefs);
    const pct = Math.round((q.score / QUIZ_N) * 100);
    const word = pct >= 80 ? 'ممتاز! 👏' : pct >= 50 ? 'كويس، كمّل مراجعة 💪' : 'محتاج تراجع الدرس تاني وتمسك نفسك، متقلقش 📖';
    return out + '\n\n🏁 *خلص الاختبار!* نتيجتك: *' + q.score + ' من ' + QUIZ_N + '* (' + pct + '%). ' + word + '\nعايز اختبار تاني؟ اكتب "اختبرني في" + المادة.';
  }
  return out + '\n\n' + await nextQuestion(mkey, q);
}
export async function stopQuiz(mkey) {
  const prefs = await loadPrefs(mkey);
  const q = prefs.quiz;
  delete prefs.quiz;
  await savePrefs(mkey, prefs);
  if (!q) return 'مفيش اختبار شغال دلوقتي. اكتب "اختبرني في" + المادة عشان تبدأ.';
  const done = Math.max(0, q.i - 1);
  return 'وقفنا الاختبار. جاوبت صح على *' + q.score + ' من ' + (done || q.i) + '* سؤال. لو عايز تكمل تاني اكتب "اختبرني في" + المادة.';
}

// ---------- reminders ----------
export async function addReminder(mkey, phone, uid, text) {
  const now = cairoStamp();
  const t = await liteText(
    'الوقت الحالي بتوقيت القاهرة: ' + now + ' (اليوم ' + cairoDayKey() + '). المستخدم كتب طلب تذكير: "' + String(text).slice(0, 300) + '".\n' +
    'استخرج وقت التذكير ونصه. لو قال "بعد ساعتين" احسبها من الوقت الحالي. لو ماقالش يوم والساعة عدّت النهاردة، اعتبرها بكرة.\n' +
    'رد بسطر واحد بالضبط بالشكل التالي ومن غير أي كلمة زيادة:\nYYYY-MM-DD HH:MM | نص التذكير\nولو الوقت أو نص التذكير مش واضح رد بكلمة واحدة: غيرواضح');
  const m = /(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})\s*\|\s*(.+)/.exec(t || '');
  if (!m) return 'مش فاهم المعاد كويس. اكتبهولي بالشكل ده: فكرني بالحاجة + اليوم والساعة، مثال: "فكرني بمذاكرة العربي بكرة الساعة 6 مساء".';
  const at = cairoToMs(+m[1], +m[2], +m[3], +m[4], +m[5]);
  const body = m[6].trim().slice(0, 250);
  if (!body || at < Date.now() + 60000 || at > Date.now() + 30 * 86400000) return 'المعاد ده لازم يكون في المستقبل (وخلال 30 يوم). قولهولي تاني بوقت واضح.';
  const d = await readJson('wa/reminders.json', { list: [] });
  d.list = (d.list || []).filter(r => r && r.at > Date.now() - 86400000).slice(-400);
  const mine = d.list.filter(r => r.k === mkey);
  if (mine.length >= 20) return 'عندك 20 تذكير شغالين، ده الحد الأقصى. امسح شوية بـ "تذكيراتي" الأول.';
  d.list.push({ id: 'r' + Date.now().toString(36) + Math.floor(Math.random() * 99), k: mkey, to: String(phone || ''), uid: String(uid || ''), text: body, at });
  await writeJson('wa/reminders.json', d);
  const c = cairoParts(new Date(at));
  const when = c.d + '/' + c.mo + ' الساعة ' + (c.h % 12 || 12) + ':' + String(c.mi).padStart(2, '0') + ' ' + (c.h >= 12 ? 'م' : 'ص');
  return 'تمام ⏰ هفكرك بـ"' + body + '" يوم ' + when + ' بتوقيت القاهرة.';
}
export async function listReminders(mkey) {
  const d = await readJson('wa/reminders.json', { list: [] });
  const mine = (d.list || []).filter(r => r.k === mkey && r.at > Date.now() - 60000).sort((a, b) => a.at - b.at);
  // An empty list is not "nothing exists": reminders belong to the account he signed in with, and a
  // second address shows its own empty list. Saying that plainly beats a blank answer that looks like a bug.
  if (!mine.length) return 'مفيش تذكيرات على الحساب اللي داخل بيه دلوقتي. التذكيرات بتتحفظ على الحساب اللي بتدخل بيه، فلو دخلت بحساب تاني هتلاقي قايمة تانية. عايز تضيف واحد؟ اكتب "فكرني بـ" + الحاجة والوقت.';
  const lines = mine.map((r, i) => { const c = cairoParts(new Date(r.at)); return (i + 1) + '. ' + r.text + ' — ' + c.d + '/' + c.mo + ' ' + (c.h % 12 || 12) + ':' + String(c.mi).padStart(2, '0') + (c.h >= 12 ? 'م' : 'ص'); });
  return '⏰ *تذكيراتك:*\n' + lines.join('\n') + '\n\nلمسح واحد اكتب "امسح تذكير" + رقمه، ولمسح الكل "امسح تذكيراتي".';
}
export async function delReminder(mkey, idx) {
  const d = await readJson('wa/reminders.json', { list: [] });
  const mine = (d.list || []).filter(r => r.k === mkey && r.at > Date.now() - 60000).sort((a, b) => a.at - b.at);
  if (!mine.length) return 'مفيش تذكيرات على الحساب اللي داخل بيه دلوقتي عشان أمسحها. التذكيرات مرتبطة بالحساب اللي بتدخل بيه.';
  if (idx === 'all') { d.list = d.list.filter(r => r.k !== mkey); await writeJson('wa/reminders.json', d); return 'مسحت كل تذكيراتك ✅'; }
  const n = parseInt(idx, 10);
  if (!n || n < 1 || n > mine.length) return 'رقم مش صح. اكتب "تذكيراتي" عشان تشوف الأرقام.';
  const target = mine[n - 1];
  d.list = d.list.filter(r => r.id !== target.id);
  await writeJson('wa/reminders.json', d);
  return 'مسحت التذكير "' + target.text + '" ✅';
}

// ---------- daily study plan ----------
export async function loadSubs() { return await readJson('wa/plansubs.json', { subs: {} }); }
export async function subscribePlan(mkey, phone, uid, name) {
  const d = await loadSubs();
  d.subs[mkey] = { to: String(phone || ''), uid: String(uid || ''), n: String(name || '').slice(0, 60), lastDay: '' };
  await writeJson('wa/plansubs.json', d);
}
export async function unsubscribePlan(mkey) {
  const d = await loadSubs();
  if (d.subs[mkey]) { delete d.subs[mkey]; await writeJson('wa/plansubs.json', d); return true; }
  return false;
}
export async function buildPlan(mkey, name) {
  const mem = await loadMem(mkey);
  const c = cairoParts();
  const t = await liteText(
    'أنت Aybo، مساعد طالب مصري. اكتب خطة مذاكرة قصيرة لليوم (' + c.wd + ' ' + c.d + '/' + c.mo + ')' + (name ? ' للطالب ' + name : '') + '.\n' +
    (mem && mem.summary ? 'اللي تعرفه عنه من محادثاتكم (ماتذكرش إنك قريت ملخص):\n' + mem.summary.slice(0, 1200) + '\n' : '') +
    'الخطة: من 5 لـ 7 نقاط عملية قصيرة بالعامية المصرية، تبدأ بالأهم، وتوزع المذاكرة والمراجعة والراحة بشكل واقعي لطالب ثانوي. لو ماتعرفش مواده اعمل خطة عامة للمذاكرة. من غير مقدمات طويلة، وابدأ بسطر "📚 خطة النهاردة:" وأنهي بجملة تشجيع قصيرة.');
  return (t && t.trim()) ? t.trim() : '';
}

// ---------- command router ----------
// ctx: {mkey, phone, uid, name, text}. Returns reply string, or null when it's a normal chat message.
export async function handleCommand(ctx) {
  const text = String(ctx.text || '').trim();
  const low = text.toLowerCase();
  const prefs = await loadPrefs(ctx.mkey);

  // quiz flow first (active quiz consumes plain answers)
  if (/^(وقف الاختبار|انهاء الاختبار|إنهاء الاختبار|انهي الاختبار|stop quiz)$/i.test(text)) return await stopQuiz(ctx.mkey);
  const qz = /^(?:اختبرني|اعملي اختبار|عمل اختبار|اختبار)(?:\s+(?:في|في مادة|عن)\s+(.+))?$/.exec(text);
  if (qz) return await startQuiz(ctx.mkey, (qz[1] || '').trim());
  if (prefs.quiz && prefs.quiz.q && !/^(الاوامر|الأوامر|اوامر|أوامر|help|ابدا|ابدأ)$/i.test(text)) {
    const g = await gradeAnswer(ctx.mkey, text);
    if (g) return g;
  }

  if (/^(الاوامر|الأوامر|اوامر|أوامر|المساعدة|مساعدة|help|start|ابدا|ابدأ)$/i.test(low)) return HELP_TEXT;

  // reminders
  if (/^(فكرني|فكّرني|ذكرني|ذكّرني)(\s|$)/.test(text)) return await addReminder(ctx.mkey, ctx.phone, ctx.uid, text);
  if (/^(امسح تذكيراتي|امسح كل التذكيرات|الغي كل التذكيرات|الغِ كل التذكيرات)$/i.test(text)) return await delReminder(ctx.mkey, 'all');
  const delOne = /^(?:امسح|الغي|الغِ|احذف)\s+تذكير\s*(?:رقم)?\s*(\d+)$/i.exec(text);
  if (delOne) return await delReminder(ctx.mkey, delOne[1]);
  if (/^(تذكيراتي|تذكيراتى|عرض التذكيرات|التذكيرات)$/i.test(text)) return await listReminders(ctx.mkey);

  // daily plan
  if (/^(فعل خطة الصباح|فعّل خطة الصباح|اشترك في الخطة اليومية|اشترك في خطة المذاكرة|خطة يومية)$/i.test(text)) {
    await subscribePlan(ctx.mkey, ctx.phone, ctx.uid, ctx.name);
    return 'تمام ✅ هبعتلك خطة مذاكرة قصيرة كل صبح (حوالي 6:30) طالما بتستخدم البوت. لو عايز توقفها اكتب "وقف خطة الصباح". ولو عايز خطة دلوقتي اكتب "خطتي".';
  }
  if (/^(وقف خطة الصباح|الغي خطة الصباح|الغِ خطة الصباح|الغاء خطة الصباح|إلغاء خطة الصباح)$/i.test(text)) {
    const had = await unsubscribePlan(ctx.mkey);
    return had ? 'وقفنا خطة الصباح. لو احتجتها تاني اكتب "فعل خطة الصباح".' : 'مانتش مشترك في خطة الصباح أصلا. اكتب "فعل خطة الصباح" لو حابب تشترك.';
  }
  if (/^(خطتي|خطة المذاكرة|خطة مذاكرة|خطة النهاردة|خطة النهارده|اعملي خطة|اعمل لي خطة)$/i.test(text)) {
    const plan = await buildPlan(ctx.mkey, ctx.name);
    return plan || 'معرفتش أجهز الخطة دلوقتي، جرّب تاني بعد شوية.';
  }

  // VIP personas
  if (/^(الشخصيات|شخصيات|شخصية المساعد|الشخصية)$/i.test(text)) {
    const vip = await isVip(ctx.mkey, ctx.phone, ctx.owner);
    const cur = prefs.persona && PERSONAS[prefs.persona] ? PERSONAS[prefs.persona].n : '💬 عادي';
    const rows = Object.keys(PERSONAS).map(k => (vip ? '' : '🔒 ') + PERSONAS[k].n + ' — ' + PERSONAS[k].d).join('\n');
    return '*الشخصيات:*\n💬 عادي — الأسلوب الافتراضي\n' + rows + '\n\nالشخصية الحالية: ' + cur + '\nعشان تغير اكتب "شخصية" + الاسم، مثال: شخصية مدرس صبور.' + (vip ? '' : '\n\n🔓 الشخصيات دي ميزة VIP: ادعُ ' + VIP_AT + ' من أصحابك برابطك (اكتب "دعواتي") وهتتفتح تلقائي.');
  }
  if (/^(شخصية عادية|الوضع العادي|ارجع للوضع العادي|رجع الوضع العادي)$/i.test(text)) {
    delete prefs.persona; await savePrefs(ctx.mkey, prefs);
    return 'رجعنا للوضع العادي 💬';
  }
  const ps = /^(?:شخصية|استخدم شخصية|حول لشخصية|حوّل لشخصية)\s+(.+)$/.exec(text);
  if (ps) {
    const want = ps[1].trim();
    const key = Object.keys(PERSONAS).find(k => PERSONAS[k].n.replace(/^[^\s]+\s/, '').includes(want.replace(/^[^\s]+\s/, '')) || want.includes(PERSONAS[k].n.replace(/^[^\s]+\s/, '')));
    if (!key) return 'الشخصية دي مش موجودة. اكتب "الشخصيات" عشان تشوف المتاح.';
    const vip = await isVip(ctx.mkey, ctx.phone, ctx.owner);
    if (!vip) return 'دي شخصية VIP 🔒 ادعُ ' + VIP_AT + ' من أصحابك برابط الدعوة بتاعك وهتتفتح. اكتب "دعواتي" عشان تاخد الرابط.';
    prefs.persona = key; await savePrefs(ctx.mkey, prefs);
    return 'تمام ✅ من دلوقتي هرد عليك بشخصية ' + PERSONAS[key].n + '.\nعشان ترجع للعادي اكتب "شخصية عادية".';
  }

  // invites
  if (/^(دعواتي|رابط الدعوة|لينك الدعوة|الدعوات|ادعو اصحابي|ادعُ اصحابي)$/i.test(text)) {
    const code = await inviteCode(ctx.mkey);
    const d = await loadInvites();
    const me = touchContact(d, ctx.mkey, ctx.phone, ctx.uid);
    me.code = code;
    d.byCode[code] = d.byCode[code] || { owner: ctx.mkey, n: me.n || 0 };
    await saveInvites(d);
    const n = me.n || 0;
    return '🎁 *رابط الدعوة بتاعك:*\n' + inviteLink(code, String(ctx.uid || '').startsWith('tg:')) + '\n\nابعته لأصحابك، أول ما حد يفتحه ويبعت للبوت تتحسبلك دعوة.\nعدد دعواتك دلوقتي: *' + n + ' من ' + VIP_AT + '*' + ((me.vip || n >= VIP_AT) ? ' 👑 أنت VIP! الشخصيات متاحة بأمر "الشخصيات".' : '\nوصل ' + VIP_AT + ' وتفتح شخصيات VIP 👑');
  }
  const inv = await redeemInvite(ctx.mkey, text, ctx.name, ctx.phone, ctx.uid);
  if (inv && inv.reply) {
    // notify the inviter (best effort, inside their 24h window if open)
    try {
      const d = await loadInvites();
      const ou = d.byUser[inv.notifyOwner];
      if (ou && (ou.to || ou.uid)) {
        const n = inv.count;
        const txt = n >= VIP_AT ? '🎉 مبروك! وصلت ' + VIP_AT + ' دعوات وبقيت *VIP* 👑 شخصياتك الخاصة اتفتحت، اكتب "الشخصيات".' : '🎉 دعوة جديدة اتسجلت ليك! عدد دعواتك بقى *' + n + ' من ' + VIP_AT + '*.';
        await ctx.notify(inv.notifyOwner, ou, txt);
      }
    } catch (e) { console.log('invite notify', String(e.message || e).slice(0, 120)); }
    return inv.reply;
  }

  return null;
}

