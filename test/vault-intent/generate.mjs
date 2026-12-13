// Generates a large synthetic corpus for the vault intent classifier.
// The handcrafted file is the ground truth; this scales it out by combining
// templates, fillers, typos, hamza variants, brand names and URLs.
//   node test/vault-intent/generate.mjs --out test/vault-intent/generated.json --target 10000
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const TARGET = Number(arg('target', 10000));
const OUT = arg('out', path.join(path.dirname(new URL(import.meta.url).pathname), 'generated.json'));
const SEED = Number(arg('seed', 13));

// deterministic PRNG so the corpus is reproducible
let s = SEED >>> 0;
const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
const pick = (a) => a[Math.floor(rnd() * a.length)];
const maybe = (p, v) => (rnd() < p ? v : '');

const BRANDS = [
  ['جيت هاب', 'github.com'], ['جيتهاب', 'github.com'], ['جيت هب', 'github.com'], ['github', 'github.com'],
  ['جوجل', 'google.com'], ['جوجل درايف', 'drive.google.com'], ['جيميل', 'gmail.com'], ['يوتيوب', 'youtube.com'],
  ['فيسبوك', 'facebook.com'], ['فيس', 'facebook.com'], ['انستجرام', 'instagram.com'], ['انستا', 'instagram.com'],
  ['تويتر', 'x.com'], ['اكس', 'x.com'], ['لينكد إن', 'linkedin.com'], ['لينكدان', 'linkedin.com'],
  ['أمازون', 'amazon.com'], ['امازون', 'amazon.com'], ['تلجرام', 'telegram.org'], ['تليجرام', 'telegram.org'],
  ['مايكروسوفت', 'microsoft.com'], ['ابل', 'apple.com'], ['ريديت', 'reddit.com'], ['تيك توك', 'tiktok.com'],
  ['نتفليكس', 'netflix.com'], ['سبوتيفاي', 'spotify.com'], ['نوشن', 'notion.so'], ['باي بال', 'paypal.com'],
];
const URLS = [
  'https://github.com', 'https://github.com/', 'http://github.com', 'www.github.com', 'github.com',
  'https://www.facebook.com/', 'https://s82461363-glitch.github.io/Elite-Center/',
  's82461363-glitch.github.io/Elite-Center', 'https://example.github.io/proj',
  'https://ar.wikipedia.org', 'https://www.notion.so/', 'https://acme.example.com',
];
const POLITE = ['', 'لو سمحت ', 'من فضلك ', 'بعد إذنك ', 'ممكن ', 'ياريت ', 'لو تكرمت '];
const WANT = ['عايز', 'محتاج', 'نفسي', 'بحب', 'هو ينفع', 'ممكن', 'أقدر'];
const CONNECT_VERB = ['أربط', 'اربط', 'اربطلي', 'أربطه', 'ربط', 'سجل دخول', 'سجّل دخول', 'دخّل', 'دخلني',
  'ضيف حساب', 'أضيف حساب', 'احفظ', 'احفظلي', 'وصّل', 'وصل', 'خليك تربط', 'اعمل ربط'];
const CONNECTOR = ['في', 'على', 'علي', 'لـ', 'ل', 'مع', '', 'بحسابي في', 'لحسابي على'];
const END = ['', '', '', ' من فضلك', ' لو سمحت', ' يا باشا', ' بسرعة', ' حالاً', ' النهاردة'];
const TYPOS = [
  ['اربط', 'اربض'], ['اربط', 'اربطط'], ['جيت هاب', 'جيت هب'], ['حسابي', 'حسابى'],
  ['سجل', 'سحل'], ['دخول', 'دخوول'], ['عايز', 'عاوز'], ['محتاج', 'محتااج'],
];

const LIST = ['حساباتي', 'الحسابات', 'حساباتى', 'شوف الحسابات المربوطة', 'اعرضلي الحسابات المحفوظة',
  'وريني الحسابات', 'إيه المواقع اللي مربوطة', 'فيه كام حساب مربوط', 'قولي الحسابات اللي حفظتها',
  'الحسابات المحفوظة عندي ايه', 'اعرض الحسابات', 'شوفلي حساباتي', 'ايه المواقع المحفوظة عندي',
  'قولي إيه الحسابات اللي عندي', 'وريني كل الحسابات المربوطة'];
const LIST_LEAD = ['', '', 'ممكن ', 'لو سمحت ', 'عايز ', 'ياريت '];

const DEL_VERB = ['امسح', 'أمسح', 'احذف', 'أحذف', 'شيل', 'امسحلي', 'احذفلي', 'شيللي', 'الغي', 'ألغي'];

const ACK = ['ضفته', 'ضفت', 'تم', 'أوك', 'اوك', 'ماشي', 'خلصت', 'عملت', 'حلو', 'تسلم', 'تمام', 'برافو',
  'كمل', 'استمر', 'لا', 'لأ', 'اه', 'مش عارف', 'ثانية', 'خلاص', 'بص', 'طيب', 'أيوه', 'ايوه', 'سيبك'];
const THANKS = ['شكراً', 'شكرا يا باشا', 'متشكر جداً', 'الله ينور', 'جزاك الله خير', 'تسلم إيدك'];
const GREET = ['هاي', 'أهلاً', 'صباح الخير', 'إزيك', 'ازيك عامل ايه', 'مساء الفل', 'وحشتني', 'إيه الأخبار'];
const CHAT = ['قولي إيه أخبار النهاردة', 'اشرحلي بايثون', 'إيه أفضل لابتوب للدراسة', 'اكتبلي إيميل لشركة',
  'اعمللي خطة مذاكرة لأسبوع', 'لخصلي المقال ده', 'ترجم الجملة دي', 'إيه عاصمة فرنسا', 'احسبلي ٢٥٪ من ٨٠٠',
  'اكتب كود بايثون يقرأ ملف', 'إيه الفرق بين لينكس وويندوز', 'اقترحلي فيلم أشوفه', 'إزاي أتعلم إنجليزي'];
const FEATURE_Q = ['إزاي أربط حساب؟', 'هل تقدر تربط حسابي؟', 'بتعرف تحفظ باسوردات؟', 'الربط ده آمن؟',
  'فين ألاقي الحسابات المحفوظة؟', 'إيه فايدة ربط الحسابات', 'ممكن تشرحلي الربط بيشتغل إزاي',
  'الربط مش شغال عندي', 'عايز أعرف نظام الحسابات ده', 'ليه الربط محتاج جوجل'];
const MENTION = ['أنا بستخدم جيت هاب كتير', 'github.com موقع حلو', 'فيسبوك بقى وحش', 'فتحت يوتيوب الصبح',
  'جوجل عندها خدمات كتير', 'بحب انستجرام', 'تلجرام أسرع من واتساب', 'شوفت لينكد إن امبارح',
  'أمازون فيها عروض', 'تويتر بقت اكس', 'جربت نتفليكس امبارح', 'سبوتيفاي أحسن من يوتيوب ميوزك'];
const COMPLAIN = ['البوت بطيء', 'مش شغال', 'الرد متأخر ليه', 'الرسالة مش وصلت', 'فيه خطأ', 'بيقطع'];

const out = [];
const counts = new Map();
const push = (text, action, site) => {
  const t = text.replace(/\s+/g, ' ').trim();
  if (!t) return;
  const n = counts.get(t) || 0;
  if (n >= 8) return;           // allow repeats, no runaway duplicates
  counts.set(t, n + 1);
  out.push({ text: t, action, site: site == null ? null : site });
};
const typo = (t) => {
  for (const [a, b] of TYPOS) if (t.includes(a) && rnd() < 0.35) return t.replace(a, b);
  return t;
};

// explicit quotas keep the corpus balanced even when a template space is small
const QUOTA = {
  connect_site: 3400, connect_nosite: 900, list: 1200,
  delete_site: 1500, delete_nosite: 500, none_ack: 1300, none_other: 1200,
};
const have = { connect_site: 0, connect_nosite: 0, list: 0, delete_site: 0, delete_nosite: 0, none_ack: 0, none_other: 0 };

function genConnectSite() {
  const useUrl = rnd() < 0.35;
  const [ar, dom] = pick(BRANDS);
  const site = useUrl ? pick(URLS) : dom;
  const core = rnd() < 0.5
    ? pick(POLITE) + pick(CONNECT_VERB) + ' ' + maybe(0.3, pick(CONNECTOR) + ' ') + (useUrl ? site : ar)
    : pick(POLITE) + pick(WANT) + ' ' + pick(CONNECT_VERB) + ' ' + maybe(0.6, pick(CONNECTOR) + ' ') + (useUrl ? site : ar);
  return [typo(core + pick(END)), norm(site)];
}
function genConnectNoSite() {
  const core = pick(POLITE) + pick(CONNECT_VERB) + maybe(0.5, ' ' + pick(['حساب', 'حسابي', 'الموقع الفلاني', 'موقع كذا', 'حسابي في موقع'])) + pick(END);
  return [typo(core), ''];
}
function genList() {
  return [pick(LIST_LEAD) + pick(LIST) + maybe(0.5, pick([' من فضلك', ' يا باشا', ' النهاردة', ' دلوقتي', ' لو سمحت'])), ''];
}
function genDeleteSite() {
  const useUrl = rnd() < 0.3;
  const [ar, dom] = pick(BRANDS);
  const site = useUrl ? pick(URLS) : dom;
  return [typo(pick(POLITE) + pick(DEL_VERB) + ' ' + maybe(0.4, 'حساب ') + (useUrl ? site : ar) + pick(END)), norm(site)];
}
function genDeleteNoSite() {
  return [pick(DEL_VERB) + maybe(0.6, ' ' + pick(['حساب', 'بيانات', 'الموقع الفلاني', 'حسابي', 'اللي حفظته'])), ''];
}
function genNoneAck() {
  return [pick(ACK) + maybe(0.4, ' ' + pick(ACK)) + maybe(0.25, pick([' يا باشا', ' خلاص', ' كده تمام', ' الحمد لله'])), ''];
}
function genNoneOther() {
  const k = rnd();
  if (k < 0.25) return [pick(THANKS), ''];
  if (k < 0.40) return [pick(GREET), ''];
  if (k < 0.62) return [pick(CHAT), ''];
  if (k < 0.80) return [pick(FEATURE_Q), ''];
  if (k < 0.93) return [pick(MENTION), ''];
  return [pick(COMPLAIN), ''];
}

const GEN = {
  connect_site: genConnectSite, connect_nosite: genConnectNoSite, list: genList,
  delete_site: genDeleteSite, delete_nosite: genDeleteNoSite, none_ack: genNoneAck, none_other: genNoneOther,
};
const ACT = { connect_site: 'connect', connect_nosite: 'connect', list: 'list', delete_site: 'delete', delete_nosite: 'delete', none_ack: 'none', none_other: 'none' };

for (const [key, quota] of Object.entries(QUOTA)) {
  let guard = 0;
  while (have[key] < quota && guard < quota * 200) {
    guard++;
    const [text, site] = GEN[key]();
    const before = out.length;
    push(text, ACT[key], site);
    if (out.length > before) have[key]++;
  }
}

function norm(site) {
  let t = String(site || '').toLowerCase().trim();
  t = t.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '');
  t = t.split('#')[0].split('?')[0].replace(/\/+$/, '');
  return t;
}

fs.writeFileSync(OUT, JSON.stringify(out, null, 0));
const dist = out.reduce((a, c) => (a[c.action] = (a[c.action] || 0) + 1, a), {});
console.log('wrote', OUT, out.length, JSON.stringify(dist));
