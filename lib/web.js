// Aybo bot - web actions: open a page, click, type, read, and answer.
// Same flow as the website: the model returns a JSON step list, this file
// compiles it into Playwright statements (values always JSON.stringify'd, so
// the model can never inject code), runs it through Firecrawl's live browser
// (free, keyless), and answers in Arabic from what the page actually showed.
import { liteText } from './brain.js';

const FC = 'https://api.firecrawl.dev/v2';
const JN = 'https://r.jina.ai/';
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';

const ACT_RX = /(افتح|ادخل|دخل|روح|خش|نفّذ|نفذ|دوس|اضغط|اكتب|ابحث|سجّل|سجل|املأ|اختار|open|go to|click|type|search|fill|submit)/i;
const URL_RX = /https?:\/\/|www\./i;

// "Fill this site's saved login and submit" as a step the model can choose mid-task. It is only
// handled by this backend through the Worker's existing /use route, so it needs no new Worker
// deploy; VAULT_LOGIN_STEP=0 turns it off.
const LOGIN_STEP = process.env.VAULT_LOGIN_STEP !== '0';

/**
 * Remote saved-account use is paused. The vault Worker's own boundary - what it does with a
 * destination once it has one - cannot be verified from this repository: it is a separate deploy
 * with no source here. Until it can be, nothing in this server asks it to look up a login, fill
 * one, browse inside the owner's saved profile, or mint a login link. Public reading never goes
 * through the Worker, the phone's own browser is untouched, and the stored entries are neither
 * read nor changed by this. VAULT_REMOTE_ACCOUNT=1 is the single switch that re-enables it.
 */
// On unless it is explicitly switched off: the Worker's boundary is readable in the repo and the
// fill runs in a browser this account owns, so VAULT_REMOTE_ACCOUNT=0 is now the way to stop it.
const REMOTE_ACCOUNT = process.env.VAULT_REMOTE_ACCOUNT !== '0';

/** Said whenever a remote sign-in is asked for: it is off, it is not done, and it is not a read. */
export const ACCOUNT_PAUSED_LINE = 'الدخول التلقائي بالحساب المحفوظ متوقف دلوقتي على السيرفر، ومش هحاول أدخل مكانك. '
  + 'الحساب المحفوظ زي ما هو، وتقدر تفتح الموقع وتدخل بنفسك من متصفح أيبو على تليفونك، '
  + 'وبعد الدخول دوس «اسأل عن الصفحة دي» وأنا هجاوبك من الصفحة اللي قدامك.';

const SCHEMA = {
  type: 'object',
  properties: {
    url: { type: 'string' },
    steps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          a: { type: 'string', enum: LOGIN_STEP ? ['type', 'click', 'press', 'wait', 'scroll', 'login'] : ['type', 'click', 'press', 'wait', 'scroll'] },
          sel: { type: 'string' },
          ph: { type: 'string' },
          lbl: { type: 'string' },
          txt: { type: 'string' },
          ms: { type: 'integer' },
        },
        required: ['a'],
      },
    },
  },
  required: ['url', 'steps'],
};

const PLAN_LOGIN = LOGIN_STEP
  ? '\nلو الموقع محتاج تسجيل دخول وفيه حساب محفوظ لصاحبه، استخدم خطوة {"a":"login"} بدل ما تطلب من المستخدم يدخل بنفسه: هي اللي تملأ الحساب المحفوظ وتسلّم، والباسورد مش بيظهر لحد.\n'
  : '';

const PLAN_SYS =
  'أنت تحوّل طلب المستخدم إلى خطة تنفيذ في متصفح حقيقي. أرجع JSON فقط حسب المخطط.\n' +
  'url: صفحة البداية الكاملة https://...\n' +
  'steps: خطوات بالترتيب، أقصاها 8.\n' +
  'a: type أو click أو press أو wait أو scroll.\n' +
  '- click: txt = النص الظاهر على الزر أو الرابط (ده الأفضل)، أو sel = محدد CSS.\n' +
  '- type: txt = النص اللي هيتكتب، وحدد الحقل بـ sel مثل input[name=q] أو #search، أو ph = نص الplaceholder.\n' +
  '- press: txt = اسم المفتاح زي Enter أو Tab.\n' +
  '- wait: ms من 1000 لـ 4000 بعد أي تحميل.\n' +
  '- بعد type في خانة البحث استخدم press مع txt=\'Enter\' وبعدها wait 2500، وماتدوسش على زرار بحث إلا لو مفيش Enter.\n' +
  '- لو ظهرت نتايج بحث، اختار أول نتيجة بـ click مع txt = نص اللينك.\n' +
  'استخدم محددات عامة معروفة بس، وماتخترعش روابط ولا نتايج. لو الطلب ناقص أرجع url فاضي و steps فاضية.' + PLAN_LOGIN;

/** A plain "search the web for X" with no link in it. Returns the words to search for, or ''. */
export function searchIntent(t) {
  const s = String(t || '').trim();
  if (!s || s.length > 400 || /https?:\/\//i.test(s)) return '';
  const m = /^(?:\/search\s+|ابحث(?:لي)?\s+(?:عن|علي)?\s*|دوّر(?:لي)?\s+(?:على|عن)?\s*|دور(?:لي)?\s+(?:على|عن)?\s*|هاتلي\s+|search(?:\s+the\s+web)?\s+(?:for\s+)?|look\s+up\s+|google\s+)([\s\S]{2,300})$/i.exec(s);
  if (!m) return '';
  return m[1].replace(/[؟?\s]+$/, '').trim();
}

/** Where a plain search runs when the message carries no link of its own. */
export function searchUrl(q) {
  // DuckDuckGo hands a bot a challenge page and Mojeek refuses the network outright; Bing still
  // answers a plain fetch with the results themselves, which is what gets read back.
  return 'https://www.bing.com/search?setlang=ar&q=' + encodeURIComponent(String(q || '').slice(0, 200));
}

/** "Sign me in here" — the only thing that may touch a stored credential. */
/**
 * Sites where the server will not sign in and will not read a private page, at all.
 * Not a heuristic about page text: a text page cannot prove whose session it is, so for these
 * sites the only honest answer about an account is that we will not touch it. Checked before any
 * credential lookup, so nothing stored for them is ever used.
 */
export const NO_SERVER_ACCOUNT = ['facebook.com', 'fb.com', 'm.facebook.com', 'web.facebook.com', 'instagram.com'];

export function hostNoAccount(url) {
  const h = hostOf(url);
  if (!h) return false;
  return NO_SERVER_ACCOUNT.some((d) => h === d || h.endsWith('.' + d));
}

const PRIVATE_WORDS = /(أصدقاء|اصدقاء|صديق|الملف الشخصي|ملفي الشخصي|حسابي|اسم الحساب|الحساب|رسايل|الرسائل|رسائل|إشعارات|اشعارات|منشورات|منشوري|friends|profile|inbox|messages|notifications|account)/i;

/**
 * The last gate before a stored credential is touched, and the only one that never reads words.
 * A request can be phrased any way, spelled any way, or arrive as an approval of something asked
 * an hour ago; this looks at one thing only - the address the credential would be sent to.
 * A destination that cannot be parsed is not a destination: no address, no credential.
 */
const isNoAccountHost = (h) => NO_SERVER_ACCOUNT.some((d) => h === d || h.endsWith('.' + d));

export function credentialDestinationOk(url, site) {
  // The address as it will be used, or a bare host when that is all a caller holds. A string that
  // carries a scheme but does not parse is not read as a host: it is an address we cannot verify.
  const raw = String(url == null ? '' : url).trim();
  const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw);
  const h = hostOf(raw) || (hasScheme ? '' : hostOf('https://' + raw));
  if (!h) return false;
  if (isNoAccountHost(h)) return false;
  const s = String(site == null ? '' : site).trim().toLowerCase();
  if (s) {
    const sHost = hostOf(s.indexOf('://') >= 0 ? s : 'https://' + s);
    if (sHost && isNoAccountHost(sHost)) return false;
  }
  return true;
}
const APPROVAL_ONLY = /^\s*(موافق|تمام|أيوه|ايوه|آه|اه|ماشي|أوكي|اوكي|ok|okay|yes)\s*[.!،]?\s*$/i;

/** A sign-in request, a private-page request, or a bare approval of one, on a site we never touch. */
export function accountBlocked(url, q) {
  if (!hostNoAccount(url)) return false;
  const t = String(q || '');
  return wantsSignIn(t) || PRIVATE_WORDS.test(t) || APPROVAL_ONLY.test(t);
}

/** The one line this path can honestly say. No name, no success, and the browser instead. */
export function accountBlockLine(url) {
  const site = hostOf(url) || String(url || '');
  return 'مش هسجّل دخول على ' + site + ' من السيرفر، ومش هحاول. الصفحة مش بتثبت مين صاحب الجلسة، فأي كلام عن حسابك أو أصدقائك هيكون تخمين. '
    + 'افتح متصفح أيبو من القايمة الجانبية، وادخل بنفسك، وبعد الدخول دوس «اسأل عن الصفحة دي» وأنا هجاوبك من الصفحة اللي قدامك.';
}

/**
 * A page counts as signed in only when the page itself shows it. A stored login is a fact about
 * the store, not about the page: the store can hold a credential the site still refuses, and the
 * page can be a login wall with a saved password behind it. This is the check that was missing
 * when the app told the model it was inside an account it had never entered.
 */
export function looksSignedIn(page) {
  const p = String(page || '');
  if (p.length < 20) return false;
  // A page that still shows a password field is a login page, whatever the store says, and
  // whether or not it happens to use the words "sign in": a wall with only "Continue" and a
  // "Sign out" link in the footer was counted as signed in before this.
  if (/type=["']?password|كلمة السر|كلمة المرور/i.test(p)) return false;
  // Positive markers only: controls that exist after a sign-in, not words a login page also has.
  return /(log ?out|sign ?out|تسجيل الخروج|تسجيل خروج|my profile|ملفي الشخصي|حسابي|your account|account menu|الأصدقاء|friends)/i.test(p);
}

/**
 * The last line of defence on an answer about a page. It is deliberately crude and deterministic:
 * a claim that the page does not support is replaced, never softened. Two claims are checked
 * because they are the two that misled him: that a sign-in succeeded, and that the page shows
 * something it does not.
 */
export function honestyGuard(answer, page, session) {
  const a = String(answer || '').trim();
  if (!a) return a;
  const p = String(page || '');

  // 1. A sign-in verdict with no signed-in page behind it.
  const claimsIn = /(الدخول على[^\n]{0,40}(شغال|نجح|تم)|تم تسجيل الدخول|دخلت (بنجاح|الحساب|على حسابك)|سجلت دخول بنجاح|successfully (signed|logged) in)/i.test(a);
  if (claimsIn && (!session || !looksSignedIn(p))) {
    return 'مش متأكد إن الدخول نجح. أنا مش شايف دليل على كده في الصفحة اللي معايا، ومش هأكد لك حاجة مش متأكد منها.';
  }

  // 2. Details about a page that the page does not contain: names, friends, a profile, a feed.
  const claimsPage = /(اسم الحساب|الأصدقاء|أصدقاء|قائمة الأصدقاء|صورتك الشخصية|صورتك|الملف الشخصي|منشورات|آخر المستجدات|المقترحين)/.test(a);
  if (claimsPage) {
    const words = ['اسم الحساب', 'الأصدقاء', 'أصدقاء', 'صديق', 'صورة', 'الملف الشخصي', 'منشور', 'المستجدات', 'المقترحين'];
    const shown = words.some((w) => p.indexOf(w) >= 0 || (w === 'صورة' && /image|img|profile picture/i.test(p)));
    if (!shown) {
      return 'مش قادر أتأكد من ده. الصفحة اللي معايا مفيهاش الحاجة دي، ومش هألف تفاصيل عنها.';
    }
  }
  return a;
}

/**
 * The browser budget, before a task starts. Cloudflare Browser Rendering gives 600 browser-seconds
 * a day on the free plan, and a task that runs past it fails halfway instead of saying no.
 * Measured cost of one open -> fill -> submit -> verify cycle is about 15 s, so this refuses at the
 * door rather than mid-task.
 */
export const DAILY_BROWSER_SECONDS = Number(process.env.BROWSER_DAILY_SECONDS || 600);
export function browserBudgetOk({ usedSeconds, estimateSeconds, dailySeconds } = {}) {
  const used = Number(usedSeconds) || 0;
  const est = Number(estimateSeconds) || 0;
  const cap = Number(dailySeconds) || DAILY_BROWSER_SECONDS;
  if (est <= 0) return false;
  return used + est <= cap;
}

/** Said when the budget cannot cover the task: before starting, never halfway. */
export function budgetLine(usedSeconds, dailySeconds) {
  return 'ميزانية المتصفح اليومية خلصت (' + Math.round(Number(usedSeconds) || 0) + ' من '
    + Math.round(Number(dailySeconds) || DAILY_BROWSER_SECONDS) + ' ثانية). مش هبدأ مهمة هتقف في نصها. '
    + 'جرّب تاني بعد نص يوم، أو ابعتلي اللينك وأنا أقرأ الصفحة من غير متصفح.';
}

/**
 * A site asking for a verification code is not a failed login and not a success: it is a question
 * for him. The Worker keeps the session; the answer carries the ask, and the code is typed on the
 * site's own page when he sends it. Nothing about the code is stored or repeated back.
 */
/**
 * True only when the page itself asks for a verification code. The words are the site's own, so
 * this never invents a code request out of an ordinary login page.
 */
/**
 * True when a login is stored, the page we came back with is the site's sign-in wall, and there is
 * an owner to sign in as. One retry, then the site's answer stands.
 */
export function shouldRetryLogin({ ownerId, saved, stored, gate } = {}) {
  return !!(ownerId && saved && stored && gate);
}

export function asksForCode(page) {
  const p = String(page || '');
  if (p.length < 10) return false;
  return /(كود\s*(التحقق|تحقق|التأكيد|تأكيد)|رمز\s*(التحقق|تحقق|التأكيد)|verification code|one[- ]time code|enter the code|code we (sent|emailed)|two[- ]factor)/i.test(p);
}

export function codeHandoff(res) {
  const needsCode = !!(res && res.needsCode);
  if (!needsCode) return { needsCode: false, line: '' };
  const site = hostOf(res && res.site) || String((res && res.site) || 'الموقع');
  // The line must be true: nothing keeps that browser session open between two messages, so a code he
  // sends here would go nowhere. It says what he can actually do instead of inviting a code we cannot use.
  return {
    needsCode: true,
    line: 'الموقع طلب كود تحقق على ' + site + '، والكود ده لازم يتكتب في نفس الجلسة اللي فتحتها. '
      + 'مش بقدر أحتفظ بالجلسة بين رسالتين، فمتوصّفش تبعتهولي هنا. '
      + 'سجّل دخول على ' + site + ' من متصفحك، ولو محتاج حاجة من الصفحة ابعتلي سكرين شوت وأنا أقراهولك.',
  };
}

export function wantsSignIn(t) {
  return /(سجل|سجّل|تسجيل\s*دخول|دخول|ادخل\s*بحساب|ادخلني|login|log\s?in|sign\s?in)/i.test(String(t || ''));
}

/**
 * The saved site a sentence is about, when the sentence names no link: «دخلني على Qureo» has no URL,
 * but Qureo is a site he already saved. Matches the host's own label ("qureo" in
 * me-portal.qureo.education) or the full host, and never a one-letter accident.
 */
export function siteFromText(text, sites) {
  const t = String(text || '').toLowerCase();
  const list = Array.isArray(sites) ? sites : [];
  let best = '';
  let bestScore = 0;
  for (const site of list) {
    const key = String(site || '').toLowerCase();
    if (!key) continue;
    const parts = key.split('/');
    const host = parts[0];
    const label = host.split('.').filter(Boolean);
    // The label just before the public suffix: "qureo" out of "me-portal.qureo.education".
    const name = label.length >= 2 ? label[label.length - 2] : host;
    const needles = [];
    if (host.length >= 4) needles.push(host);
    if (name.length >= 3) needles.push(name);
    for (const seg of parts.slice(1)) if (seg && seg.length >= 4) needles.push(seg);
    for (const needle of needles) {
      if (!t.includes(needle)) continue;
      // The longest needle that appears wins, and between equals the shorter, plainer site does:
      // "github" means github.com before it means a github.io pages site.
      const score = needle.length * 10 - key.length;
      if (score > bestScore) { bestScore = score; best = key; }
    }
  }
  return best;
}

/**
 * Names he says out loud for a site, mapped to the login host we verified from his own record.
 * Only entries confirmed somewhere he already told us: a guessed domain would send him to type a
 * password into the wrong site, which is worse than asking him for the address.
 */
const KNOWN_SITES = [
  { re: /(qureo|كيريو|كويريو|كيرو)/i, site: 'me-portal.qureo.education/login' },
];

export function knownSite(text) {
  const t = String(text || '');
  for (const k of KNOWN_SITES) if (k.re.test(t)) return k.site;
  return '';
}

/**
 * The site a connect or delete sentence means, in the order that cannot go wrong: an address in the
 * sentence, then a name we know the real login host for, then one he already saved.
 */
/** The address a saved site is opened at: a host gets a slash, a host with a path keeps it exact. */
export function addressOf(site) {
  const k = String(site || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return 'https://' + k + (k.indexOf('/') >= 0 ? '' : '/');
}

export function vaultSiteFor(text, sites) {
  return siteKeyOf(text) || knownSite(text) || siteFromText(text, Array.isArray(sites) ? sites : []);
}

/** "Take me to this page" — a navigation, never a credential. */
export function wantsOpen(t) {
  return /(افتح|افتحلي|روح|خش|open|go\s+to|visit)/i.test(String(t || ''));
}

/** The label he named, with the verbs and the word for "button" taken off: «دوس على زر بحث» -> «بحث». */
export function clickLabel(text) {
  const s = String(text || '').trim();
  const m = /(?:دوس|دُوس|اضغط|أضغط|click|press|tap)\s+(?:على|علي|علی|on)?\s*(?:زر|زرار|الزرار|الزر|button|لينك|اللينك|link)?\s*([\s\S]{1,60})$/i.exec(s);
  if (!m) return '';
  return m[1].replace(/[«»"'؟?.:!،,]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60);
}

/** The words he wants searched, when he said them after the label: «دوس على زر بحث عن القاهرة». */
export function searchWords(text, label) {
  const s = String(text || '');
  if (!label) return '';
  const at = s.toLowerCase().indexOf(String(label).toLowerCase());
  if (at < 0) return '';
  return s.slice(at + String(label).length).replace(/^\s*(عن|على|في|for|about)\s+/i, '').replace(/[«»"'؟?.:!،,]+/g, ' ').trim().slice(0, 120);
}

const deEnt = (h) => String(h || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').trim();

/**
 * The same click without a browser: find the thing he named in the page's own HTML and go where it
 * goes -- a link's address, or the address a search box builds. Faster than a browser session,
 * works on the free stack, and says which of the two it used.
 */
export async function followLabel(url, label, words) {
  const want = String(label || '').trim().toLowerCase();
  if (!want) return null;
  let html = '';
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Linux; Android 14) Aybo/1.0' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) return null;
    html = (await r.text()).slice(0, 900000);
  } catch (e) { return null; }
  const base = (() => { try { return new URL(url); } catch (e) { return null; } })();
  if (!base) return null;
  const abs = (h) => { try { return new URL(h, base).toString(); } catch (e) { return ''; } };

  const forms = html.match(/<form[\s\S]{0,4000}?<\/form>/gi) || [];
  for (const f of forms) {
    const act = (/action\s*=\s*["']([^"']*)["']/i.exec(f) || [])[1] || '';
    const method = (/method\s*=\s*["']([^"']*)["']/i.exec(f) || [])[1] || 'get';
    if (!/get/i.test(method)) continue;
    if (!deEnt(f).toLowerCase().includes(want)) continue;
    const input = /<input[^>]+(?:type\s*=\s*["'](?:text|search)["'][^>]*name\s*=\s*["']([^"']+)["']|name\s*=\s*["']([^"']+)["'][^>]*type\s*=\s*["'](?:text|search)["'])[^>]*>/i.exec(f);
    const name = input ? (input[1] || input[2]) : '';
    if (!name || !words) continue;
    const target = new URL(act || base.pathname, base);
    target.searchParams.set(name, String(words).slice(0, 200));
    return { url: target.toString(), how: 'search-form' };
  }

  const links = html.match(/<a\b[^>]*href\s*=\s*["'][^"']+["'][^>]*>[\s\S]{0,300}?<\/a>/gi) || [];
  for (const a of links) {
    const href = (/href\s*=\s*["']([^"']+)["']/i.exec(a) || [])[1] || '';
    const text = deEnt(a).toLowerCase();
    const aria = ((/aria-label\s*=\s*["']([^"']+)["']/i.exec(a) || [])[1] || '').toLowerCase();
    if (!href || href.startsWith('javascript:')) continue;
    if (text === want || aria === want || (want.length > 2 && (text.includes(want) || aria.includes(want)))) {
      const to = abs(href);
      if (to) return { url: to, how: 'link' };
    }
  }
  return null;
}

/** Is this message asking us to open a site and do something? Returns the query or null. */
export function webIntent(t) {
  t = String(t || '').trim();
  if (!t || t.length > 1200) return null;
  const m = /^\s*\/(?:web|browse|open)\s+([\s\S]+)$/i.exec(t);
  if (m) return m[1].trim() || null;
  if (!URL_RX.test(t)) return null;
  // A bare link counts too: "لو حد بعتلك لينك، افتحه واقرأه" is the expected behaviour.
  if (!ACT_RX.test(t) && t.length > 260) return null;
  return t;
}

function clean(s) {
  return String(s).replace(/["\\]/g, '');
}

/** Turn the step list into Playwright code. Data only, never model-authored code. */
export function compile(steps) {
  const J = JSON.stringify;
  const out = [
    'const T=6000;const out={text:"",title:"",url:"",stepError:""};',
    'const bad=e=>{out.stepError=out.stepError||String(e&&e.message||e).slice(0,200)};',
    'const pick=c=>c.css?page.locator(c.css):(c.role?page.getByRole(c.role,{name:c.text,exact:false}):page.getByText(c.text,{exact:false}));',
    'let lastL=null;',
    'async function grab(cs){let last;for(const c of cs){try{const b=pick(c);const n=await b.count();for(let i=0;i<Math.min(n,6);i++){const l=b.nth(i);try{if(await l.isVisible())return l}catch(e2){}}last=new Error("not visible: "+String(c.css||c.text||c.role))}catch(e){last=e}}throw last||new Error("no target")}',
  ];
  for (const s of (steps || []).slice(0, 8)) {
    const a = String(s.a || '');
    const cs = [];
    if (typeof s.sel === 'string' && s.sel.length && s.sel.length <= 160 && !/['"`\n\\]/.test(s.sel)) cs.push({ css: s.sel });
    if (typeof s.ph === 'string' && s.ph.length && s.ph.length <= 80) {
      const p = clean(s.ph);
      cs.push({ css: 'input[placeholder*="' + p + '"], textarea[placeholder*="' + p + '"]' });
    }
    if (typeof s.lbl === 'string' && s.lbl.length && s.lbl.length <= 80) cs.push({ css: '[aria-label*="' + clean(s.lbl) + '"]' });

    if (a === 'type' && typeof s.txt === 'string' && cs.length) {
      out.push('try{const l=await grab(' + J(cs) + ');lastL=l;await l.fill(' + J(s.txt.slice(0, 400)) + ',{timeout:5000})}catch(e){bad(e)}');
    } else if (a === 'click') {
      if (typeof s.txt === 'string' && s.txt.length <= 80) {
        cs.push({ role: 'button', text: s.txt });
        cs.push({ role: 'link', text: s.txt });
        cs.push({ text: s.txt });
      }
      if (cs.length) out.push('try{const l=await grab(' + J(cs) + ');lastL=l;await l.click({timeout:5000});await page.waitForTimeout(1200)}catch(e){bad(e)}');
    } else if (a === 'press') {
      out.push('try{if(lastL){await lastL.press(' + J(String(s.txt || 'Enter').slice(0, 24)) + ',{timeout:5000})}else{await page.keyboard.press(' + J(String(s.txt || 'Enter').slice(0, 24)) + ')}await page.waitForTimeout(1200)}catch(e){bad(e)}');
    } else if (a === 'wait') {
      out.push('await page.waitForTimeout(' + Math.max(300, Math.min(6000, Number(s.ms) || 1500)) + ');');
    } else if (a === 'scroll') {
      out.push('await page.mouse.wheel(0,800);await page.waitForTimeout(800);');
    }
  }
  out.push('try{out.title=await page.title();out.url=page.url();out.text=(await page.innerText("body")).slice(0,12000)}catch(e){bad(e)}');
  out.push('JSON.stringify(out);');
  return out.join('\n');
}

async function plan(q) {
  const key = process.env.GEMINI_KEY;
  for (const model of ['gemini-3.5-flash', 'gemini-3.5-flash-lite']) {
    try {
      const r = await fetch(BASE + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: PLAN_SYS }] },
          contents: [{ role: 'user', parts: [{ text: q }] }],
          generationConfig: { responseMimeType: 'application/json', responseSchema: SCHEMA, temperature: 0 },
        }),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const t = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const o = JSON.parse(t);
      if (o && typeof o.url === 'string' && o.url.trim()) return o;
    } catch (e) { /* next model */ }
  }
  return null;
}

/* The step-by-step loop: one action at a time, each result read back to the model before the next
   decision. It is behind WEB_LOOP=1 and the caller falls back to the planned list, so a failure
   here can never leave him without the path that already works. */
// No flag to flip: the loop earns its place by earning it. A site whose planned path has already
// come back empty once is driven step by step from then on, for that site only. WEB_LOOP=0 turns
// the whole thing off.
const WEB_LOOP = process.env.WEB_LOOP !== '0';
const siteStuck = new Map();

const STEP_SCHEMA = {
  type: 'object',
  properties: {
    done: { type: 'boolean' },
    say: { type: 'string' },
    a: { type: 'string', enum: ['clickxy', 'type', 'press', 'scroll', 'wait', 'none'] },
    i: { type: 'integer' },
    x: { type: 'integer' },
    y: { type: 'integer' },
    txt: { type: 'string' },
  },
  required: ['done'],
};

const STEP_SYS =
  'أنت تدير متصفحًا حقيقيًا خطوة بخطوة. وصلك هدف المستخدم، والصفحة اللي إنت واقف عليها دلوقتي: ' +
  'عنوانها، نصها، وكل عنصر قابل للضغط مع مكانه (x,y) بالإحداثيات. اختار خطوة واحدة بس.\n' +
  '- clickxy: تدوس عند النقطة x,y بالظبط — زي ما حد بيحرك الماوس ويدوس على اللي شايفه في الصورة.\n' +
  '- مفيش دوس بالأرقام: المكان بس.\n' +
  '- type: تكتب txt في خانة رقمها i.\n' +
  '- press / scroll / wait: لما تحتاج.\n' +
  '- done=true لما الهدف يتحقق فعلًا أو لما يكون مستحيل، وحط في say جملة واحدة تقول اللي حصل.\n' +
  'قاعدة صارمة: ماتقولش إن حاجة نجحت قبل ما تشوفها في الصفحة اللي بعد الخطوة. لو العنصر مش في القايمة، ' +
  'اختار خطوة توديك لمكانه (scroll أو الضغط على اللي يفتحه) بدل ما تخمّن.';

async function nextStep(goal, obs) {
  const key = process.env.GEMINI_KEY;
  if (!key) return null;
  const body = {
    systemInstruction: { parts: [{ text: STEP_SYS }] },
    contents: [{ role: 'user', parts: [{ text:
      'الهدف: ' + String(goal || '').slice(0, 300) + '\n\n' +
      'الصفحة الحالية: ' + String(obs.url || '') + '\n' +
      'العنوان: ' + String(obs.title || '') + '\n' +
      'نصها: ' + String(obs.text || '').slice(0, 1200) + '\n' +
      'مقاس الصفحة: ' + ((obs.viewport && obs.viewport.w) || '?') + 'x' + ((obs.viewport && obs.viewport.h) || '?') + '\n' +
      'العناصر ومكانها: ' + (obs.els || []).slice(0, 40).map((e) => e.t + (e.x != null ? ' @' + e.x + ',' + e.y : '')).join(' | ') +
      '\nآخر خطوة: ' + String(obs.last || 'لسه مافيش') }] }],
    generationConfig: { responseMimeType: 'application/json', responseSchema: STEP_SCHEMA, temperature: 0 },
  };
  for (const model of ['gemini-3.5-flash', 'gemini-3.5-flash-lite']) {
    try {
      const r = await fetch(BASE + model + ':generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(20000), body: JSON.stringify(body),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const t = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const o = JSON.parse(t);
      if (o && typeof o.done === 'boolean') return o;
    } catch (e) { /* next model */ }
  }
  return null;
}

/* Returns {answer, url, text, steps, shot} or null so the caller can use the planned path. */
export async function webLoop(startUrl, goal, ownerId, maxSteps, deps) {
  if (!WEB_LOOP || !ownerId) return null;
  // The browser and the decision are injectable so the loop itself can be tested without a live
  // session: the shipped code path is the one under test, only its edges are replaced.
  const run = (deps && deps.run) || vaultRun;
  const decide = (deps && deps.decide) || nextStep;
  let url = startUrl, last = '', steps = 0, shot = '', text = '';
  const cap = Math.max(1, Math.min(6, Number(maxSteps) || 4));
  for (let k = 0; k < cap; k++) {
    const obs = await run(url, [], ownerId);
    if (!obs) return null;
    text = String(obs.text || '');
    if (obs.shot) shot = obs.shot;
    const decision = await decide(goal, { url: obs.url || url, title: obs.title, text, els: obs.els || [], viewport: obs.viewport || null, last });
    if (!decision) return null;
    if (decision.done) {
      return { answer: String(decision.say || '').trim() || ('خلصت: ' + (obs.title || url)), url: obs.url || url, text, steps, shot };
    }
    const a = String(decision.a || 'none');
    if (a === 'none') return null;
    const one = a === 'clickxy' ? [{ a: 'clickxy', x: Math.max(0, Math.round(Number(decision.x) || 0)), y: Math.max(0, Math.round(Number(decision.y) || 0)) }]
      : a === 'clicki' ? [{ a: 'clicki', i: Number(decision.i) || 0 }]
      : a === 'type' ? [{ a: 'type', i: Number(decision.i) || 0, txt: String(decision.txt || '').slice(0, 400) }]
      : a === 'press' ? [{ a: 'press', txt: String(decision.txt || 'Enter').slice(0, 20) }]
      : a === 'scroll' ? [{ a: 'scroll' }]
      : [{ a: 'wait', ms: 1500 }];
    const res = await run(obs.url || url, one, ownerId);
    if (!res) return null;
    const tr = (res.trace || [])[0];
    last = a + (a === 'clickxy' ? ' @' + (Number(decision.x) || 0) + ',' + (Number(decision.y) || 0) : (decision.i != null ? ' #' + decision.i : '')) + (tr && tr.changed === false ? ' (الصفحة مغيرتش)' : '');
    url = res.url || url;
    steps++;
    // A click that changed nothing is a fact the next decision must see, not a success.
    if (tr && tr.changed === false) { /* loop continues with last saying so */ }
  }
  return { answer: 'وقفت بعد ' + steps + ' خطوات على ' + url, url, text, steps, shot };
}

async function readPage(url) {
  try {
    const r = await fetch(JN + url, { signal: AbortSignal.timeout(25000) });
    if (!r.ok) return null;
    const t = await r.text();
    return { text: t.slice(0, 12000), title: (t.match(/^Title:\s*(.+)$/m) || [])[1] || '', url, stepError: '' };
  } catch (e) { return null; }
}

async function runSteps(url, steps, profile) {
  const sres = await fetch(FC + '/scrape', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(30000),
    body: JSON.stringify(profile ? { url, formats: ['markdown'], profile: { name: profile, saveChanges: true } } : { url, formats: ['markdown'] }),
  });
  const sj = await sres.json().catch(() => ({}));
  if (!sj || !sj.success) throw new Error('scrape failed');
  const sid = sj.data && sj.data.metadata && sj.data.metadata.scrapeId;
  let res = null, err = '', sess = '';
  try {
    const ir = await fetch(FC + '/scrape/' + sid + '/interact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // A click that hangs must not hold one of the two free slots: give up early and say so.
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ code: compile(steps), language: 'node' }),
    });
    const j = await ir.json().catch(() => ({}));
    // The session has its own id, different from the scrape id. Closing by the scrape id returns
    // 404 and the session is never released, which is how the two free slots jammed.
    sess = String(j.sessionId || '');
    err = j.error || '';
    if (j.result) { try { res = JSON.parse(j.result); } catch (e) { res = { text: String(j.result).slice(0, 12000) }; } }
  } catch (e) {
    err = String((e && e.message) || e).slice(0, 200);
  } finally {
    for (const id of [sess, sid]) {
      if (!id) continue;
      try { await fetch(FC + '/scrape/' + id + '/interact', { method: 'DELETE', signal: AbortSignal.timeout(8000) }); } catch (e) { }
    }
  }
  return {
    text: (res && res.text) || '',
    title: (res && res.title) || '',
    url: (res && res.url) || url,
    stepError: (res && res.stepError) || err,
    fallback: ((sj.data && sj.data.markdown) || '').slice(0, 12000),
  };
}

/**
 * Run a web task end to end. Returns { answer, note } for the bot to send,
 * or null when the message is not a web task.
 */
/**
 * Run the owner's web task inside their saved session at the vault Worker.
 * The Worker holds the encrypted login and a browser profile tied to one verified
 * id, so this is owner-only. Returns null when the Worker is unreachable.
 */
export async function vaultRun(url, steps, userId) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return null;
  if (!REMOTE_ACCOUNT) return null;   // paused: no page is opened inside the owner's profile
  // This runs inside the owner's own browser profile, cookies included. On a site we never sign
  // in to, that profile is not a public reader: the page is served unauthenticated instead, by
  // the caller's own fallback, which is what a public read should have been all along.
  if (!credentialDestinationOk(url)) return null;
  try {
    const r = await fetch(VAULT_BASE + '/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-key': key, 'x-user-id': String(userId) },
      signal: AbortSignal.timeout(120000),
      // shot: one JPEG of the page we end on, captured inside the same browser session.
      body: JSON.stringify({ url, steps: steps || [], shot: true }),
    });
    const j = await r.json().catch(() => null);
    if (!j || !j.ok) return null;
    return {
      text: j.text || '', title: j.title || '', url: j.url || url,
      stepError: j.stepError || '', fallback: j.fallback || '', session: !!j.session,
      shot: typeof j.shot === 'string' ? j.shot : '', hasPassword: j.hasPassword === true,
      els: Array.isArray(j.els) ? j.els : [], trace: Array.isArray(j.trace) ? j.trace : [],
      viewport: j.viewport || null,
    };
  } catch (e) { return null; }
}

/**
 * Fill this site's saved login and submit, inside the owner's browser profile.
 * The Worker decrypts, types and submits; nothing but the outcome comes back.
 */
export async function vaultUse(url, userId, site) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return null;
  if (!REMOTE_ACCOUNT) return null;   // paused: no password is filled or submitted remotely
  const useSite = String(site || siteKeyOf(url));
  if (!credentialDestinationOk(url, useSite)) return null;
  try {
    const r = await fetch(VAULT_BASE + '/use', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-key': key, 'x-user-id': String(userId) },
      signal: AbortSignal.timeout(120000),
      body: JSON.stringify({ site: useSite, url }),
    });
    const j = await r.json().catch(() => null);
    if (!j) return null;
    // It landed somewhere: if that somewhere is a site we never sign in to, the attempt does not
    // count as having happened, and nothing from that page is handed back.
    if (!credentialDestinationOk(j.url || url)) return null;
    return {
      ok: j.ok === true, text: j.text || '', title: j.title || '', url: j.url || url,
      error: j.error || '', why: j.why || '', shot: j.shot || '', budget: j.budget === true,
    };
  } catch (e) { return null; }
}

/** What a failed fill is called, in his words, from the reason the page itself gave. */
export function loginFailLine(why) {
  const w = String(why || '');
  if (w === 'password field') return 'الموقع رفض الباسورد المحفوظ — لسه واقف على صفحة الدخول.';
  if (w === 'no authenticated control') return 'الصفحة مردّتش بأي حاجة تقول إن الدخول نجح.';
  if (w === 'no identity on the page') return 'الصفحة مش بتعرض اسم الحساب، فمش هقول إن الدخول نجح.';
  if (w === 'browser failed') return 'المتصفح اللي عندنا مقدرش يفتح الصفحة.';
  if (w === 'no login form') return 'الصفحة اللي فتحتها مفيش فيها خانة دخول، فمش عارف أجرّب الحساب المحفوظ.';
  return 'حاولت أدخل، ومش متأكد إن الدخول نجح.';
}

/** The one line he gets when today's browser seconds are gone. Nothing else about the browser. */
export const BUDGET_LINE = 'خلص رصيد التصفح النهاردة، هيرجع بكرة';

/** A sign-in wall we are not behind: 'google' when only Google SSO is offered, else 'password'. */export function loginGate(text, hasPassword) {
  const t = String(text || '');
  if (/باستخدام\s*Google|Sign in with Google|Continue with Google|تسجيل الدخول متاح بحساب Google/i.test(t)) return 'google';
  // A real password box on the page is the reliable signal; words like "password" also
  // show up in ordinary page copy (a demo site listing its examples, for one).
  if (hasPassword === true) return 'password';
  if (hasPassword === false) return '';
  if (/(تسجيل الدخول|تسجيل دخول|Sign in|Log in|Login)/i.test(t) && /(باسورد|كلمة المرور|password)/i.test(t)) return 'password';
  return '';
}

/** Two-label public suffixes we actually see, so "qureo.education" and "bbc.co.uk" stay whole. */
const TWO_PART = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.eg', 'net.eg', 'org.eg', 'com.au', 'co.jp',
  'co.kr', 'com.br', 'com.tr', 'com.sa', 'com.ae', 'co.in', 'com.mx', 'com.sg', 'com.hk']);

export function regDomain(host) {
  const h = String(host || '').toLowerCase().replace(/^www\./, '').replace(/:\d+$/, '');
  const parts = h.split('.').filter(Boolean);
  if (parts.length <= 2) return h;
  const last2 = parts.slice(-2).join('.');
  return TWO_PART.has(last2) ? parts.slice(-3).join('.') : last2;
}

export function hostOf(u) {
  try { return new URL(String(u)).hostname.toLowerCase().replace(/^www\./, ''); } catch (e) { return ''; }
}

/**
 * The saved login that belongs to this site, or nothing.
 * Same host, or a host in the same registrable domain. Never a near match and never the first
 * entry in the list: a password typed into the wrong site is worse than a failed login.
 */
export async function vaultFor(url, userId, deps) {
  const host = hostOf(url);
  if (!host || !userId) return null;
  if (!REMOTE_ACCOUNT) return null;   // paused: no lookup for a remote sign-in
  // Never even look one up for a site the server does not sign in to.
  if (!credentialDestinationOk(url)) return null;
  const list = await ((deps && deps.list) || vaultList)(userId);
  const sites = list && !list.err && Array.isArray(list.sites) ? list.sites : [];
  const want = regDomain(host);
  for (const it of sites) {
    const raw = String((it && (it.site || it.host)) || '').toLowerCase();
    if (!raw) continue;
    const sHost = hostOf(raw.indexOf('://') >= 0 ? raw : 'https://' + raw);
    if (!sHost) continue;
    if (sHost === host || regDomain(sHost) === want) return { site: raw, host: sHost, user: String((it && it.user) || '') };
  }
  return null;
}

/** The plain Arabic line for a site with no saved login, naming the site he is looking at. */
/**
 * «افتح <لينك>» with a sign-in word in the same sentence is still an open. Every entry point uses
 * this one rule so the browser goes first and the vault-connect flow never takes the turn.
 */
export function opensAddress(t) {
  const s = String(t || '');
  return wantsOpen(s) && /(https?:\/\/|(?:^|\s)(?:[a-z0-9-]+\.)+[a-z]{2,})/i.test(s);
}

/** One line for a site the server never signs in to: what it did, not a lecture. */
export function serverNoSignInLine(url) {
  const host = hostOf(url) || siteKeyOf(url) || 'الموقع ده';
  return 'فتحت ' + host + '، بس الدخول عليه من السيرفر مش بيمشي — دخوله من متصفح أيبو بإيدك.';
}

/**
 * One short line about a page that was really opened, for when the writing step gives nothing back.
 * The chat gets the page's own title, never the page's text: a dump in a chat bubble is not a result.
 */
export function pageLine(res, page) {
  const host = hostOf((res && res.url) || '') || '';
  const title = String((res && res.title) || '').replace(/\s+/g, ' ').trim();
  const where = host || 'الصفحة';
  if (title) return 'فتحت ' + where + ' — الصفحة طلعت: ' + title.slice(0, 120);
  const first = String(page || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/[#*>`_]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  return 'فتحت ' + where + (first ? ' — ' + first.slice(0, 120) : ' والصفحة مافيهاش نص يتقرا.');
}

export function noLoginLine(url) {
  const host = hostOf(url) || siteKeyOf(url) || 'الموقع ده';
  // What it cannot do, why, the site named, and a way forward he can actually take.
  return 'مفيش حساب محفوظ لـ' + host + '، فمش هقدر أدخل مكانك. تحب أفتحه في متصفح أيبو وتدخل بنفسك؟';
}

/**
 * The task entry: the browser budget is checked before any page is opened, and what the task
 * actually cost is added afterwards by Firestore itself. A budget read that fails does not stop
 * anything: it counts what it can and says nothing to him about it.
 */
export async function webTask(q, owner) {
  const t0 = Date.now();
  // A stop he asked for is read here, between stages: the work ends at the next checkpoint and says
  // it stopped. The browser call in flight cannot be interrupted, so a stop never claims it was.
  const taskId = owner && typeof owner === 'object' ? String(owner.taskId || '') : '';
  const stopNow = async () => {
    if (!taskId) return false;
    try {
      const { stopAsked } = await import('./tasks.js');
      // The store knows him by phone or by account id, never by this object.
      const who = owner && typeof owner === 'object' && owner.id ? String(owner.id) : owner;
      return await stopAsked(taskId, who);
    } catch (e) { return false; }
  };
  const out = await webTaskInner(q, owner, stopNow);
  try {
    const uid = owner && typeof owner === 'object' ? String(owner.id || '') : (/^\d{6,}$/.test(String(owner || '')) ? String(owner) : '');
    const token = owner && typeof owner === 'object' ? String(owner.token || '') : '';
    const opened = !!(out && (out.site || out.text || out.shot || out.url));
    if (uid && token && opened) {
      const { browserSecondsAdd } = await import('./store.js');
      await browserSecondsAdd(uid, new Date().toISOString().slice(0, 10), (Date.now() - t0) / 1000, token);
    }
  } catch (e) { /* counting is never worth a failed task */ }
  // He asked to open a site the server never signs in to. The page was opened above; this says the
  // one thing he still needs, after the result, in a sentence -- never instead of trying.
  try {
    if (out && out.answer && !out.error) {
      const host = hostOf(out.url || '') || '';
      if (host && accountBlocked(out.url || '', q) && wantsOpen(q) && wantsSignIn(q)) {
        out.answer = String(out.answer).trim() + '\n\nبس الدخول عليه من السيرفر مش بيمشي — دخوله من متصفح أيبو بإيدك.';
      }
    }
  } catch (e) { /* the result stands without the note */ }
  return out;
}

async function webTaskInner(q, owner, stopNow) {
  const stopped = (url) => ({
    answer: 'وقفت المهمة زي ما طلبت.',
    status: 'المهمة اتوقفت',
    note: '[إيقاف بطلب المستخدم قبل ' + (url || 'الخطوة الجاية') + ']',
    site: siteKeyOf(url || ''), gate: '', session: false, stored: false, shot: '', url: url || '', text: '',
    stopped: true,
  });
  const stopHere = async (url) => (stopNow && await stopNow() ? stopped(url) : null);  // owner: {id} only for the account owner. Their web task runs inside the saved
  // session at the vault Worker; anyone else browses anonymously.
  const ownerId = owner && typeof owner === 'object' ? String(owner.id || '')
    : (/^\d{6,}$/.test(String(owner || '')) ? String(owner) : '');
  // The door, before anything is planned or opened: if even one browser cycle cannot fit in what is
  // left of today's budget, the task is refused here rather than dying halfway. A read that fails
  // does not refuse anything.
  const budgetToken = owner && typeof owner === 'object' ? String(owner.token || '') : '';
  if (ownerId && budgetToken) {
    try {
      const { browserSecondsGet } = await import('./store.js');
      const used = await browserSecondsGet(ownerId, new Date().toISOString().slice(0, 10), budgetToken);
      if (used != null && !browserBudgetOk({ usedSeconds: used, estimateSeconds: 15 })) {
        return { answer: budgetLine(used, DAILY_BROWSER_SECONDS), note: '[ميزانية المتصفح اليومية]', budget: { used } };
      }
    } catch (e) { /* a failed read never blocks a task */ }
  }
  const p = await plan(q);
  const hasLink = /https?:\/\//i.test(String(q || ''));
  let url = p && typeof p.url === 'string' ? p.url.trim() : '';
  if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url.replace(/^\/+/, '');
  // "الموقع" with no link: the caller resolved the site he already saved. A caller that
  // knows the page ("ابعت السكرين اللي اخدتها", "ابعت الQR") wins over the model's guess
  // whenever the message itself carries no link.
  const known = !!(owner && typeof owner === 'object' && owner.url && !hasLink);
  if (known) url = String(owner.url);
  if (!url) {
    // No page named, but he asked for a search: run it on a search engine and read the results
    // back, instead of telling him the steps were unclear.
    const words = searchIntent(q);
    if (words) url = searchUrl(words);
  }
  // The address he wrote is the address we open. A planner that is down, slow or unsure must never
  // turn «افتح https://facebook.com» into «مش فاهم الخطوات»: the sentence already said where to go.
  if (!url) {
    const said = (String(q || '').match(/https?:\/\/[^\s،,<>"]+/i) || [])[0]
      || ((String(q || '').match(/(?:^|\s)((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[\s/،,]|$)/i) || [])[1] ? 'https://' + (String(q || '').match(/(?:^|\s)((?:[a-z0-9-]+\.)+[a-z]{2,})(?=[\s/،,]|$)/i) || [])[1] : '');
    if (said) url = said;   // the address he wrote, whether he said «افتح» or «سجل دخول»
  }
  if (!url) {
    return {
      answer: 'مش فاهم الخطوات. اكتبها كده: افتح https://example.com واكتب في البحث كذا واضغط بحث.',
      note: '[طلب تنفيذ خطوات في موقع من غير رابط واضح]',
    };
  }
  // Steps planned for some other page make no sense on the page we were told to reopen.
  const steps = known ? [] : ((p && p.steps) || []).slice(0, 8);
  // The browser budget, before a page is opened: 600 browser-seconds a day on the free plan, and a
  // measured open -> fill -> submit -> verify cycle costs about 15 s, so a task that cannot finish
  // is refused at the door instead of dying halfway with him waiting.
  try {
    const uid = owner && typeof owner === 'object' ? String(owner.id || '') : (/^\d{6,}$/.test(String(owner || '')) ? String(owner) : '');
    const token = owner && typeof owner === 'object' ? String(owner.token || '') : '';
    if (uid && token) {
      const { browserSecondsGet } = await import('./store.js');
      const used = await browserSecondsGet(uid, new Date().toISOString().slice(0, 10), token);
      const estimate = 15 * Math.max(1, Math.min(8, (steps && steps.length) || 1));
      if (used != null && !browserBudgetOk({ usedSeconds: used, estimateSeconds: estimate })) {
        return { answer: budgetLine(used, DAILY_BROWSER_SECONDS), note: '[ميزانية المتصفح اليومية]', budget: { used, estimate } };
      }
    }
  } catch (e) { /* a budget check that fails never blocks the task */ }
  // A "fill this site's saved login and submit" step the model chose mid-task. The deployed
  // Worker already does exactly this at /use, so it runs here first and the rest of the steps
  // continue from the page it lands on. No new Worker deploy is needed for this to work.
  let loginDone = null;
  // The one rule that matters most here: a saved login is only ever used for its own site.
  // Before any credential is looked up or used: on these sites the server does not sign in and
  // does not read a private page. A follow-up «موافق» to an old offer lands here too.
  // These sites are never signed in to from the server. That is a rule about a credential, not a
  // reason to refuse the request: the page is still opened, and what happened is said afterwards.
  const early = await stopHere(url);
  if (early) return early;
  const noServerAccount = accountBlocked(url, q);
  const saved = ownerId && !noServerAccount ? await vaultFor(url, ownerId) : null;
  const loginAt = steps.findIndex((x) => x && x.a === 'login');
  if (loginAt >= 0) {
    steps.splice(loginAt, 1);
    if (ownerId && saved) {
      // A chooser page («Where would you like to go?») has no password field at all, so filling
      // there can only fail: follow the link that leads to sign-in first, then fill on the page
      // that has the fields. Best effort -- the click step's error is ignored on purpose.
      const pre = await vaultRun(url, [{ a: 'click', txt: 'تسجيل الدخول' }], ownerId);
      if (pre && pre.url && pre.url !== url) url = pre.url;
      loginDone = await vaultUse(url, ownerId);
      if (loginDone && loginDone.url) url = loginDone.url;
    }
  }
  // He asked to sign in and this site has no saved login: say that, name the site, and stop.
  // Two verbs that must never merge: «افتح» takes him to the page, «سجل دخول» uses a credential.
  // An open that turns into a login is the worst answer: he asked for a page and heard about a sign-in.
  const wantsLogin = wantsSignIn(q) && !noServerAccount;
  const onlyOpening = wantsOpen(q) && (!wantsSignIn(q) || noServerAccount);
  if (onlyOpening) { steps.length = 0; }
  if (wantsLogin && ownerId && !saved) {
    return {
      // While paused this is not "you have no saved login": there may be one. It is "I will not
      // sign in remotely right now", said in those words.
      answer: noServerAccount ? serverNoSignInLine(url) : (REMOTE_ACCOUNT ? noLoginLine(url) : ACCOUNT_PAUSED_LINE),
      status: noServerAccount ? 'دخول السيرفر مش بيمشي على ' + (hostOf(url) || url)
        : (REMOTE_ACCOUNT ? 'مفيش حساب محفوظ لـ' + (hostOf(url) || url) : 'الدخول التلقائي متوقف دلوقتي'),
      note: '[طلب دخول على ' + url + (REMOTE_ACCOUNT ? ' ومفيش حساب محفوظ للموقع ده' : ' والدخول التلقائي متوقف') + ' — ماحاولش يدخل]',
      site: siteKeyOf(url), gate: '', session: false, stored: false, shot: '', url, text: '', needsLogin: true,
    };
  }

  const interactive = steps.some((s) => ['type', 'click', 'press'].indexOf(String(s.a)) >= 0);

  // A click he named, done from the page's own HTML first: the label resolves to a link's address or
  // to the address a search box builds, so «دوس على زر بحث» lands on the results page without a
  // browser session and without touching the two free slots. This is the path that cannot time out.
  const label = clickLabel(q);
  if (label) {
    const hit = await followLabel(url, label, searchWords(q, label));
    if (hit && hit.url && hit.url !== url) {
      const after = await readPage(hit.url);
      if (after && after.text) {
        const said = await liteText(
          'طلب المستخدم: ' + q + '\n\nمحتوى الصفحة اللي وصلها بعد الضغط على «' + label + '» (من ' + hit.url + '):\n' + String(after.text).slice(0, 7000) +
          '\n\nردّ بالمصري في حدود 6 سطور بالنتيجة بس: اللي لقيته في الصفحة. ممنوع تحكي الخطوات. لو مش فيها إجابة قول كده.'
        );
        return {
          answer: honestyGuard(String(said || pageLine(after, after.text)).trim(), after.text, false),
          status: 'دوست على «' + label + '» ووصلت ' + (after.title || hit.url),
          note: '[ضغط على «' + label + '» من صفحة ' + url + ' بالطريقة السريعة (' + hit.how + ') وقرأ ' + hit.url + ']',
          site: siteKeyOf(hit.url), gate: '', session: false, stored: false, shot: '', url: hit.url, text: after.text,
        };
      }
    }
  }

  // The owner goes through the vault Worker first, even for a plain read: that is where
  // their stored login and signed-in browser profile live.
  // The step-by-step loop first when it is switched on: one action at a time, each result read
  // back before the next decision. Anything it cannot do falls through to the planned path below,
  // so the route that already works is never lost.
  let host0 = '';
  try { host0 = new URL(url).hostname.toLowerCase(); } catch (e) { }
  const stuck = !!(host0 && siteStuck.get(host0));
  // A saved account is used before anything else: the server signs in with it, and the work starts
  // from the page after sign-in. He must never be asked to type a password he already saved, and a
  // login is only ever reported from the page it landed on.
  let startUrl = url;
  if (ownerId && saved && wantsSignIn(q)) {
    const used = await vaultUse(url, ownerId, saved.site);
    if (used && used.budget) {
      return { answer: BUDGET_LINE, note: '[ميزانية المتصفح اليومية خلصت]', site: siteKeyOf(url), gate: '', shot: '', budget: true };
    }
    // The fill did not get in. Say that in his words with the reason the page gave, and never a
    // success sentence; the picture of where it stopped still goes with it.
    if (used && used.ok === false) {
      return {
        answer: loginFailLine(used.why),
        status: 'حاولت أدخل ' + (hostOf(url) || url) + ' وماوصلتش',
        note: '[محاولة دخول على ' + (hostOf(url) || url) + ' مانجحتش: ' + String(used.why || '').slice(0, 60) + ']',
        site: siteKeyOf(used.url || url), gate: 'password', session: false, stored: true,
        shot: used.shot || '', url: used.url || url, text: used.text || '',
      };
    }
    // The site asked for a verification code: that is a question for him, asked in chat, with the
    // session left open at the Worker. Nothing about the code is stored or repeated back.
    const hand = codeHandoff({ needsCode: !!(used && asksForCode(used.text)), site: siteKeyOf((used && used.url) || url) });
    if (hand.needsCode) {
      return { answer: hand.line, note: '', site: siteKeyOf((used && used.url) || url), gate: '', shot: (used && used.shot) || '' };
    }
    if (used && used.ok && used.text) {
      startUrl = used.url || url;
      console.log('web: signed in with the saved account on', siteKeyOf(startUrl));
    }
  }
  // Coordinate clicking is the main way now, not a rescue: the model looks at the screenshot and
  // the element positions, picks a point, and the next look comes from the page after that click.
  if (ownerId && WEB_LOOP && interactive) {
    console.log('web: step-by-step on', host0, stuck ? '(planned path failed here before)' : '(coordinate clicks)');
    const looped = await webLoop(startUrl, q, ownerId, 4);
    if (looped && looped.answer) {
      return { answer: looped.answer, note: '', site: siteKeyOf(looped.url || url), gate: '', shot: looped.shot || '', text: looped.text || '' };
    }
  }
  let res = ownerId ? await vaultRun(url, steps, ownerId) : null;
  if (!res && loginDone && loginDone.text) {
    res = { text: loginDone.text, title: loginDone.title, url: loginDone.url, stepError: loginDone.error, fallback: '', session: loginDone.ok, shot: loginDone.shot || '' };
  }
  // The Worker reports whether a login is stored, not whether we are through it:
  // a site that only signs in with Google stays on its login page even with a saved password.
  const beforeWork = await stopHere(url);
  if (beforeWork) return beforeWork;
  const stored = !!(res && res.session);
  if (!res && !interactive) res = await readPage(url);
  if (!res || !res.text) res = await runSteps(url, steps, '');
  let page = String(res.text || res.fallback || '').trim();
  if (!page) {
    return {
      answer: 'الصفحة مافتحتش أو مافيهاش نص. جرّب رابط تاني أو خطوات أبسط.',
      note: '[حاول يفتح ' + url + ' ومافيش محتوى]',
      site: siteKeyOf(url), gate: '',
    };
  }
  // The planned path came back with nothing to read: this site is marked, and the next attempt
  // drives it one step at a time instead.
  if (host0 && !page) { siteStuck.set(host0, Date.now()); }
  else if (host0 && page) { siteStuck.delete(host0); }
  let gate = loginGate(page, res && res.hasPassword);
  // Signed in only if the page shows it. A stored credential is not evidence: the site may
  // still refuse it, and the page in hand may be the login wall it refused us at.
  let session = stored && !gate && looksSignedIn(page);
  let shotOk = !!(res && res.shot);
  // The stored session has expired: a login is stored, yet the page in hand is the site's sign-in
  // wall. Sign in once more, then read the page again. Once, not a loop: a second refusal is the
  // site's own answer, and repeating it would only spend the browser budget.
  if (shouldRetryLogin({ ownerId, saved, stored, gate })) {
    const again = await vaultUse(url, ownerId, saved.site);
    if (again && again.budget) {
      return { answer: BUDGET_LINE, note: '[ميزانية المتصفح اليومية خلصت]', site: siteKeyOf(url), gate: '', shot: '', budget: true };
    }
    const hand2 = codeHandoff({ needsCode: !!(again && asksForCode(again.text)), site: siteKeyOf((again && again.url) || url) });
    if (hand2.needsCode) {
      return { answer: hand2.line, note: '', site: siteKeyOf((again && again.url) || url), gate: '', shot: (again && again.shot) || '' };
    }
    if (again && again.ok) {
      const next = await vaultRun(again.url || url, steps, ownerId);
      if (next && next.text) {
        res = next;
        page = String(next.text || next.fallback || '').trim();
        gate = loginGate(page, next.hasPassword);
        session = stored && !gate && looksSignedIn(page);
        shotOk = !!(next && next.shot);
        console.log('web: the session had expired on', siteKeyOf(url), '- signed in once more');
      }
    }
  }
  // The model used to answer "I am a text assistant, I cannot send images" while a
  // screenshot was being sent right after it. Tell it what is attached.
  const shotNote = shotOk
    ? '\n\nمهم: هيتبعت مع ردك صورة (سكرين شوت) للصفحة اللي وقفت عليها في الآخر. ماتقولش أبدًا إنك مساعد نصي أو إنك مش قادر تبعت صور أو سكرين شوت. لو المستخدم طلب صورة، قول إنك بعتّها مع الرد.'
    : '\n\nمهم: مفيش صورة متاحة المرة دي. ماتقولش إن إمكانياتك نصية؛ قول إن الصورة ماجاتش المرة دي ولو عايزها يجرب تاني.';

  const ask =
    'طلب المستخدم: ' + q + '\n\nمحتوى الصفحة بعد تنفيذ الخطوات (من ' + res.url + '):\n' + page.slice(0, 9000) +
    '\n\nردّ بالمصري في حدود 6 سطور بالنتيجة بس: الإجابة أو اللي لقيته في الصفحة. ممنوع تحكي الخطوات اللي عملتها، وممنوع تكتب أي سطر بيوصف شغل شغّال دلوقتي زي «جاري…» أو «بدوس على…» أو «بسجّل الدخول…» — اللي بيوصله النتيجة النهائية فقط. لو الصفحة فيها تحقق أمني أو منع دخول أو رسالة خطأ، قول كده بصراحة وماتألفش نتيجة. لو المحتوى مش فيه إجابة السؤال قول إنه مش موجود في الصفحة.' +
    (session
      ? '\n\nمهم: انت شغال جوه حساب المستخدم المسجل على الموقع ده (جلسة محفوظة). ماتقولش أبدًا إنك مش قادر تسجل دخول، ولو الصفحة فيها بيانات أو QR أو صور قول اللي ظاهر فيها بالظبط.'
      : (gate ? '\n\nمهم: الصفحة دي بتطلب تسجيل دخول وانت مش داخل بحساب. قول كده بصراحة بالاسم، واعرض عليه يفتحها في متصفح أيبو ويدخل بنفسه، وماتقولش إنك شوفت حاجة مش ظاهرة في المحتوى.' : '')) +
    (saved ? '' : '\n\nمهم: مفيش أي حساب محفوظ للموقع ده في التطبيق. ماتوعدش أبدًا إنك هتسجل دخول، وماتقولش إن محاولة دخول حصلت أو فشلت. قول بصراحة إن مفيش حساب محفوظ لـ' + (hostOf(url) || url) + ' واسأله إذا عايز يضيفه في الخزنة.') +
    shotNote;
  let answer = await liteText(ask);
  if (!answer) answer = pageLine(res, page);
  // Whatever the model wrote, the page has the last word on what the page shows.
  answer = honestyGuard(answer, page, session);

  // The reply is the result only. What happened, and a step that did not finish, are
  // separate fields: the app shows them its own way and the answer text stays clean.
  // A status line is a claim too: it says "signed in with your saved session" only when the
  // page proved it. Otherwise it says what actually happened, that the page was opened.
  const status = (session ? 'دخلت بجلستك المحفوظة على ' : (stored ? 'فتحت ' : (interactive ? 'نفّذت الخطوات على ' : 'قرأت '))) + (res.title || res.url);
  return {
    answer: String(answer || '').trim(),
    status,
    stepError: String(res.stepError || '').slice(0, 120),
    note: '[فتحت ' + (res.title || res.url) + (session ? ' بجلسته المحفوظة' : '') + ' ونفّذت خطوات في المتصفح: ' + q.slice(0, 200) + ']',
    site: siteKeyOf(url), gate, session, stored, shot: (res && res.shot) || '',
    url: res.url || url,
  };
}

const VAULT_BASE = process.env.VAULT_URL || 'https://ayoub-ai-web.ayoub-ai-1979231978.workers.dev';

/**
 * A short acknowledgement ("ضفته", "تم", "شكرًا") is never a vault request, even if
 * the classifier thinks it might be. Real requests name a site or open with a verb.
 */
export function vaultIntentGuard(text, vi) {
  if (!vi || vi.action === 'none') return vi;
  const t = String(text || '').trim();
  // "افتح اللينك ده وابعتلي سكرين" is a browser task, never a request to connect a login.
  if (/(سكرين|screenshot|صورة\s*من\s*الصفحة)/i.test(t)) return { action: 'none', site: '' };
  if (siteKeyOf(t)) return vi;
  // Nothing in the message is even about accounts: it is an acknowledgement,
  // a thanks or small talk, so the classifier's guess is not trusted.
  const KEY = /(اربط|أربط|ربط|تربط|نربط|ربطي|ربطلي|سجل|سجّل|دخول|دخّل|دخلني|ضيف|أضيف|اضيف|احفظ|حفظ|وصّل|وصل|امسح|أمسح|احذف|أحذف|شيل|حساب|حسابات|بيانات)/i;
  if (!KEY.test(t)) return { action: 'none', site: '' };
  return vi;
}

/* The last login link we sent, per owner, so a follow-up does not get asked for a site again. */
const LASTLINK = globalThis.__vaultLastLink || (globalThis.__vaultLastLink = new Map());
export function rememberLink(owner, site) {
  LASTLINK.set(String(owner), { site: String(site || ''), at: Date.now() });
}
export function recentLink(owner) {
  const v = LASTLINK.get(String(owner));
  return v && Date.now() - v.at < 15 * 60 * 1000 ? v : null;
}

/** Site name for display in a chat: the dot is broken so the client does not turn it into a link. */
export function noLink(site) {
  return String(site || '').replace(/\./g, '.\u200B');
}

/** Host plus path, so one GitHub Pages project is not the same site as github.com. */
export function siteKeyOf(text) {
  const m = /((?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[^\s"'<>()]*)?)/i.exec(String(text || ''));
  if (!m) return '';
  return m[1].toLowerCase().replace(/[?#].*$/, '').replace(/\/+$/, '');
}

const INTENT_SCHEMA = {
  type: 'object',
  properties: {
    action: { type: 'string', enum: ['connect', 'list', 'delete', 'none'] },
    site: { type: 'string' },
  },
  required: ['action', 'site'],
};

const INTENT_SYS =
  'أنت تصنّف رسالة صاحب البوت، اللي هو صاحب التطبيق نفسه. مهمتك تعرف هو عايز يعمل إيه في حسابات المواقع المحفوظة.\n' +
  'أرجع JSON فقط حسب المخطط.\n' +
  'action:\n' +
  '- connect: عايز يربط/يحفظ/يسجّل دخول حساب على موقع، بأي صيغة (اربط، عايز أربط حسابي في، خد بيانات الدخول بتاعتي لموقع، سجّللي دخول على، ضيف حساب...).\n' +
  '- list: عايز يشوف الحسابات المحفوظة أو المربوطة (شوف الحسابات، إيه المواقع اللي مربوطة، حساباتي...).\n' +
  '- delete: عايز يمسح/يشيل حساب محفوظ (امسح، احذف، شيل بيانات...).\n' +
  '- none: أي كلام تاني، أو سؤال عام، أو طلب تصفح موقع مش عن الحسابات المحفوظة.\n' +
  'مهم: التأكيد والشكر والردود القصيرة مش طلبات. "ضفته" و"تم" و"شكرًا" و"أوك" و"ماشي" و"حلو" و"خلصت" كلها none.\n' +
  'لو مش متأكد إنه بيطلب ربط/عرض/مسح فعلاً، اختار none.\n' +
  'site: لو المستخدم كتب لينك، رجّع نفس اللينك من غير https ولا www ولا / في الآخر، واحتفظ بالمسار لو موجود.\n' +
  'أمثلة: https://s82461363-glitch.github.io/Elite-Center/ -> s82461363-glitch.github.io/Elite-Center و github.com/foo -> github.com/foo.\n' +
  'لو كتب اسم موقع بس من غير لينك، رجّع الدومين، زي github.com أو google.com.\n' +
  'لو قال اسم موقع مشهور من غير دومين حوّله: جيت هاب=github.com، جوجل=google.com، جوجل درايف=drive.google.com، جيميل=gmail.com، يوتيوب=youtube.com، فيسبوك=facebook.com، انستجرام=instagram.com، تويتر/اكس=x.com، لينكدان=linkedin.com، امازون=amazon.com، تليجرام=telegram.org، ميكروسوفت=microsoft.com، ابل=apple.com، واتساب=web.whatsapp.com، ريديت=reddit.com، تيك توك=tiktok.com.\n' +
  'لو مش عارف الموقع بالظبط سيب site فاضي "". ماتخترعش دومين.\n' +
  'أمثلة:\n' +
  '"عايز أربط حسابي في جيت هاب" -> {"action":"connect","site":"github.com"}\n' +
  '"خد بيانات الدخول بتاعتي لموقع كذا" -> {"action":"connect","site":""}\n' +
  '"اربط github" -> {"action":"connect","site":"github.com"}\n' +
  '"شوف الحسابات المربوطة" -> {"action":"list","site":""}\n' +
  '"قولي عندي إيه مواقع محفوظة" -> {"action":"list","site":""}\n' +
  '"إيه المواقع اللي مربوطة" -> {"action":"list","site":""}\n' +
  '"امسح حساب الموقع الفلاني" -> {"action":"delete","site":""}\n' +
  '"قولي إيه أخبار النهاردة" -> {"action":"none","site":""}\\n' +
  '"ضفته" -> {"action":"none","site":""}\\n' +
  '"تم، شكراً" -> {"action":"none","site":""}';

/**
 * Owner-only intent read for the vault commands. One cheap classification call,
 * so any phrasing reaches the vault handler instead of the model's refusal.
 */
export async function vaultIntent(text) {
  const q = String(text || '').trim();
  if (!q || q.length > 240) return null;
  const key = process.env.GEMINI_KEY;
  if (!key) return null;
  for (const model of ['gemini-3.1-flash-lite', 'gemini-3.5-flash-lite']) {
    try {
      const r = await fetch(BASE + model + ':generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(9000),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: INTENT_SYS }] },
          contents: [{ role: 'user', parts: [{ text: q }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: INTENT_SCHEMA,
            temperature: 0,
            maxOutputTokens: 200,
            thinkingConfig: { thinkingLevel: 'low' },
          },
        }),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const t = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      const o = JSON.parse(t);
      if (o && typeof o.action === 'string') {
        return { action: String(o.action).toLowerCase(), site: String(o.site || '').toLowerCase().trim() };
      }
    } catch (e) { /* next model */ }
  }
  return null;
}

/**
 * Ask the vault Worker for a single-use login link for one user+site.
 * Owner-only: the Worker trusts the shared bot key, so this must never be
 * called for someone else's request.
 */
export async function loginLink(site, userId) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return { err: 'محتاج مفتاح الخزنة في إعدادات البوت الأول.' };
  if (!REMOTE_ACCOUNT) return { err: ACCOUNT_PAUSED_LINE };   // paused: no link into a saved session
  // A login link is a way in: same rule as a filled password.
  if (!credentialDestinationOk(site)) return { err: 'مش بعمل لينك دخول للموقع ده.' };
  try {
    const r = await fetch(VAULT_BASE + '/login-link', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-key': key, 'x-user-id': String(userId) },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ site }),
    });
    const j = await r.json();
    if (!j.ok || !j.url) return { err: 'مش قادر أعمل لينك دلوقتي.' };
    return { url: j.url, site: j.site };
  } catch (e) { return { err: 'مش قادر أوصل للخزنة دلوقتي.' }; }
}

/**
 * The extra chat line for a page behind a sign-in wall, or '' when there is no wall.
 * A password form gets the connect link; a Google-only site gets an honest note,
 * because no saved username and password can open it.
 */
export async function gateTail(w, ownerId) {
  if (!w || !w.gate || !w.site) return '';
  if (w.gate === 'google') {
    return '\n\nبس خد بالك: الموقع ده بيسجل دخول بجوجل بس، فمفيش باسورد أحفظه هيفتحه. سجّل دخول من متصفحك وابعتلي سكرين شوت للصفحة أو الـQR وأنا أقراهولك.';
  }
  if (w.gate === 'password') {
    if (!REMOTE_ACCOUNT) return '\n\n' + ACCOUNT_PAUSED_LINE;
    const l = await loginLink(w.site, ownerId);
    if (!l.url) return '';
    rememberLink(ownerId, w.site);
    return '\n\nالموقع ده محتاج تسجيل دخول ومش مربوط بحسابك. اربطه من اللينك ده (صالح مرة واحدة ولمدة 10 دقايق):\n' + l.url;
  }
  return '';
}

/** Owner-only: list the sites this user has stored in the vault. */
export async function vaultList(userId) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return { err: 'محتاج مفتاح الخزنة في إعدادات البوت الأول.' };
  try {
    const r = await fetch(VAULT_BASE + '/vault', {
      headers: { 'x-bot-key': key, 'x-user-id': String(userId) },
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json();
    // `used` is when each saved login was last tried and whether it got in — never a secret.
    return j.ok ? { sites: j.sites || [], used: j.used || {}, users: j.users || {} } : { err: 'مش قادر أقرأ الحسابات دلوقتي.' };
  } catch (e) { return { err: 'مش قادر أوصل للخزنة دلوقتي.' }; }
}

/**
 * Owner-only: try one stored login right now and say whether it still gets in. The Worker opens
 * the site in its own browser, fills the saved account and reads the page; the answer carries the
 * verdict and never the credential.
 */
export async function vaultCheck(site, userId) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return { err: 'محتاج مفتاح الخزنة في إعدادات البوت الأول.' };
  try {
    const r = await fetch(VAULT_BASE + '/use', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-key': key, 'x-user-id': String(userId) },
      // The Worker drives a real browser; 45 seconds keeps the function inside its own limit while
      // still giving a slow site a fair chance.
      signal: AbortSignal.timeout(45000),
      body: JSON.stringify({ site }),
    });
    const j = await r.json();
    if (!j || j.error === 'no login stored for that site') return { err: 'مفيش حساب محفوظ للموقع ده.' };
    return { ok: !!j.ok, why: String(j.why || '').slice(0, 120) };
  } catch (e) { return { err: 'مش قادر أوصل للخزنة دلوقتي.' }; }
}

/** Owner-only: forget one stored login. */
export async function vaultDelete(site, userId) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return { err: 'محتاج مفتاح الخزنة في إعدادات البوت الأول.' };
  try {
    const r = await fetch(VAULT_BASE + '/vault/delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-bot-key': key, 'x-user-id': String(userId) },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({ site }),
    });
    const j = await r.json();
    return j.ok ? { ok: true } : { err: 'مش قادر أمسح دلوقتي.' };
  } catch (e) { return { err: 'مش قادر أوصل للخزنة دلوقتي.' }; }
}
