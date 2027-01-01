// Aybo app chat: one assistant for bot, site and app.
// Streams the reply as it is generated, so the app shows words in about a second instead of
// waiting for the whole answer. Model order is fastest-healthy first, and every attempt has
// its own timeout, so one hanging model cannot stall the reply.
import { SYSTEM, loadMem, saveMem, compact } from '../../lib/brain.js';
import { webIntent, webTask, searchIntent, accountBlocked, accountBlockLine,
  vaultIntent, vaultIntentGuard, loginLink, vaultList, vaultDelete, siteKeyOf, noLink, rememberLink, vaultSiteFor, addressOf,
  wantsSignIn, siteFromText } from '../../lib/web.js';
import * as tasks from '../../lib/tasks.js';
import * as webrun from '../../lib/webrun.js';
import * as pageMod from '../../lib/page.js';
import { checkAnyToken, getJwks } from '../../lib/img.js';
import { get as blobGet, put as blobPut } from '@vercel/blob';
import { request as httpsRequest } from 'node:https';
import { randomBytes } from 'node:crypto';
import { pushAction } from '../../lib/apppush.js';
import * as owner from '../../lib/owner.js';
import * as github from '../../lib/sites/github.js';
import { liveContext } from '../../lib/live.js';
import { cleanAnswer, Cleaner } from '../../lib/text.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const MODELS = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.6-flash'];
// One attempt gets 25 seconds: a four-paragraph answer takes about ten, a long one can take
// twenty, and the old 9-second cut is what chopped replies mid-sentence. The whole model phase
// stays inside 45 seconds so the stream always closes with its last frame before the platform
// closes the function instead.
const ATTEMPT_MS = 25000;
const IDLE_MS = 15000;
// The ensemble: how long one draft may take, how long the merge may take, and the ceiling for the
// whole turn. If the merge would not fit, the best single draft goes out instead.
const DRAFT_MS = 14000;
const MERGE_MS = 16000;
const TURN_CEILING_MS = 34000;   // for the model phase, which starts after the live fetch
const ENSEMBLE_GAP_MS = 15000;      // at most one ensemble every fifteen seconds
let lastEnsembleAt = 0;
const TURN_BUDGET_MS = 45000;
const CUT_LINE = 'الرد اتقطع قبل ما يخلص. جرّب تسأل تاني، أو قسّم السؤال على رسالتين.';
// Four more providers, all of them speaking the OpenAI shape, so one function reaches them all.
// A provider with no key in the environment is skipped without a word: the chain works today on
// Gemini alone, and each of these starts answering the moment its key lands.
const OPENAI_STYLE = [
  // The ids are Groq's own, read from its /models list on 17 Dec: the llama-3.3 ids they used to
  // serve now answer 404 and are gone.
  { id: 'groq', env: 'GROQ_API_KEY', url: 'https://api.groq.com/openai/v1/chat/completions',
    models: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b', 'openai/gpt-oss-20b'] },
  { id: 'openrouter', env: 'OPENROUTER_API_KEY', url: 'https://openrouter.ai/api/v1/chat/completions',
    models: ['deepseek/deepseek-chat-v3-0324:free', 'meta-llama/llama-3.3-70b-instruct:free'],
    headers: { 'HTTP-Referer': 'https://ayoub-ai-wa.vercel.app', 'X-Title': 'Aybo' } },
  // Mistral answers 402 billing_no_api_budget_configured on this key: the key is real and the plan
  // behind it is not, so it sits out of the pool until the account has API budget. Remove the
  // blocked line the day it does and it joins the chain with nothing else changed.
  { id: 'mistral', env: 'MISTRAL_API_KEY', url: 'https://api.mistral.ai/v1/chat/completions',
    blocked: 'needs a paid API budget (402)', models: ['mistral-small-latest', 'open-mistral-nemo'] },
  { id: 'cerebras', env: 'CEREBRAS_API_KEY', url: 'https://api.cerebras.ai/v1/chat/completions',
    models: ['llama-3.3-70b', 'llama3.1-8b'] },
];
const keyOf = (name) => String(process.env[name] || '').trim();

// What the app can really do about sending to a person. The model used to answer that it cannot
// send anything, which was true of the model and false of the app around it.
// Voice mode: he spoke, so the answer is written to be heard, not read.
const VOICE_LINE = '\n\nالمستخدم كلّمك بصوته في وضع الكلام. رد بالمصري العادي (مش فصحى) في جملة أو جملتين قصار،' +
  ' بأسلوب كلام مش كتابة، وبدون قوايم ولا رموز ولا مارك داون، عشان الرد بيتقري عليه بصوت عالي.' +
  ' لو الصوت مش واضح قول إنك ما سمعتش كويس بدل ما تخمّن.';
const EN_LINE = '\n\nThe person set the app to English. Answer in English, in the same friendly tone,' +
  ' even if the screen or the audio is in Arabic.';
const APP_LINE = '\n\nأنت شغال جوه تطبيق Aybo على الأندرويد. القدرات الحقيقية اللي فيه، بالظبط:'
  + '\n- فتح المواقع: التطبيق بيفتح أي موقع جواه. لو المستخدم طلب يدخل على موقع بحساب، قول له إنك هتفتح الموقع وتسجّل بالحساب المحفوظ على الجهاز بعد موافقته، وده اللي بيحصل فعلاً: التطبيق بيعرض عليه اسم الموقع واسم الحساب ويستنى موافقته قبل أي خطوة.'
  + ' لو مفيش حساب محفوظ على الجهاز قول ده بصراحة واعرض عليه يحفظه من الإعدادات ← الخزنة. ماتقولش أبدًا إنك مش قادر تدخل مواقع أو إن الدخول بحسابه ممنوع — ده مش صح.'
  + '\n- الرسايل: لو طلب تبعت رسالة لحد (باسم أو برقم)، متقولش إنك مش قادر. قول إنك هتجهز الرسالة وتفتح واتساب أو تطبيق الرسايل وهي متعبية، وهو يدوس إرسال. التطبيق بيعمل ده فعلاً لما الرسالة تبدأ بفعل زي «ابعت» أو «كلم» ومعاها اسم أو رقم.'
  + '\n- المكالمات: لو قال «اتصل بفلان» أو «اتصل بالرقم ده»، التطبيق بيفتح الكرّاك بالرقم جاهز وهو اللي يدوس الأخضر. إنت مش بتعمل المكالمة، وما تقولش إنك مش قادر تفتح الكرّاك.'
  + '\n- الفويس: هو بيسجّل فويس نوت والتطبيق بيبعته وترد إنت بالنص. لو طلب رد بالصوت («ابعتلي فويس»)، التطبيق بيقري ردك بصوت جهازه ويحط الصوت تحت النص. متقولش إنك مش قادر تبعت صوت.'
  + '\n- مش موجود في التطبيق: متابعة الشاشة، الوضع اللايف، الحجز، الدفع، أو أي حاجة مالية. لو طلبها قول إنها مش موجودة بصراحة واقترح البديل.'
  + '\n- In English, the same facts, in English: you can open the site in the app and sign in with the login he saved on his phone, once he approves it by name. Never answer "I cannot sign in on your behalf" or "for your security I cannot" — that is not true of this app. You can open the dialer with the number ready; he presses call. If he asks for a voice note, the reply comes as audio with the text under it.'
  + '\n- الدخول: التطبيق مابيكتبش أي حكم دخول، ومابيقولكش إن الدخول نجح ولا فشل. ممنوع تكتب سطر زي «الدخول على X شغال» أو «الدخول على X مانجحش» أو أي جملة بتقول إن الدخول تم — ده مش حقيقي ومحدش قاله لك. لو سأل «دخلت؟» قول إنك مش متأكد وإنك مش شايف دليل على الدخول. ولو مفيش نص صفحة معاك في الرسالة دي، ممنوع توصف أي حاجة في الصفحة (اسم حساب، أصدقاء، منشورات، صورة) ولو سأل قول إنك مش قادر تأكد.';



// Only the owner, and accounts he has actually connected with, may spend the assistant.
// The client gate is not trusted: this runs before any model call.
// His own accounts: the address he signs in with, the older one, the phone, and the uid behind
// the email-code route. Any one of them is enough, so a sign-in from a new device still lands on
// the owner and never on a guest.
const OWNER_MAILS = owner.OWNER_MAILS;
const OWNER_UIDS = owner.OWNER_UIDS;
const OWNER_PHONE = owner.OWNER_PHONE;
const OWNER_MAIL = 'ayophussam21@gmail.com';

const pairKey = (a, b) => [a, b].sort().join('_');

// Anyone who signs in with an email may use the app, but the key behind it is the owner's
// free key, so each person and the whole app have a ceiling. The owner and the people he
// accepted as peers are never counted.
//
// The hourly bucket used to stop the owner too, at ten messages, which is our own ceiling and
// not the provider's: he hit it while testing his own app. Now the hourly guard belongs to
// guests only. What protects the free quota for everybody is the day, and when a day is spent
// the reply says exactly that instead of asking him to wait a while.
// Guest ceilings protect the free key. The owner has none of our ceilings at all: no hour and no
// day. What stops him is only the providers' own free quota, and the provider chain carries him
// past one provider running out. He hears about a limit only when every provider is spent, and
// then the words say that, with no number in them.
const FREE = { userHour: 25, userDay: 60, anonHour: 8, anonDay: 20, all: 500 };
const cairo = (ms) => new Date(ms + 2 * 3600 * 1000).toISOString();
const dayKey = () => cairo(Date.now()).slice(0, 10);
const hourKey = () => cairo(Date.now()).slice(0, 13);

async function blobPutJson(k, o) {
  try {
    await blobPut(k, JSON.stringify(o), {
      access: 'private', allowOverwrite: true, addRandomSuffix: false,
      contentType: 'application/json', cacheControlMaxAge: 0,
    });
  } catch (e) { console.log('rate write', String(e && e.message || e).slice(0, 120)); }
}

// One soft counter per person per day (with an hourly bucket inside it) and one for the app.
async function takeFreeSlot(uid, role) {
  const dk = dayKey(), hk = hourKey();
  const owner = role === 'owner';
  // A device with no account gets its own, smaller ceiling: it shares the same free quota, so one
  // phone must not be able to spend the whole day for everybody.
  const hourCap = role === 'anon' ? FREE.anonHour : FREE.userHour;
  const dayCap = role === 'anon' ? FREE.anonDay : FREE.userDay;
  const uk = 'rate/app/' + dk + '/' + String(uid).replace(/[^A-Za-z0-9_-]/g, '') + '.json';
  const gk = 'rate/app/' + dk + '/_all.json';
  // The owner has no ceiling, so nothing is counted for him: a counter write on every message
  // would be the single most expensive thing this app does, for a number he never sees.
  if (owner) return { ok: true, unlimited: true };
  const [u, g] = await Promise.all([blobJson(uk), blobJson(gk)]);
  const me = u && u.day === dk ? u : { day: dk, n: 0, hk, hn: 0 };
  if (me.hk !== hk) { me.hk = hk; me.hn = 0; }
  const all = g && g.day === dk ? g : { day: dk, n: 0 };
  if (owner) {
    // Counted for the allowance row in settings, never blocked by us.
    me.n++; me.hn++; all.n++;
    await Promise.all([blobPutJson(uk, me), blobPutJson(gk, all)]);
    return { ok: true, unlimited: true };
  }
  if (me.hn >= hourCap) {
    return { ok: false, msg: 'استخدمت ' + hourCap + ' رسالة في الساعة الأخيرة. استنى شوية صغيرة وجرّب تاني.' };
  }
  if (me.n >= dayCap) {
    return { ok: false, spent: true, msg: 'وصلت لحدك اليومي في النسخة المجانية (' + dayCap + ' رسالة في اليوم). هيرجع يشتغل بعد نص الليل بتوقيت القاهرة.' };
  }
  if (all.n >= FREE.all) {
    return { ok: false, spent: true, msg: 'النسخة المجانية وصلت لحدها النهاردة على مستوى التطبيق كله. الرسايل هتشتغل تاني بعد نص الليل بتوقيت القاهرة.' };
  }
  me.n++; me.hn++; all.n++;
  await Promise.all([blobPutJson(uk, me), blobPutJson(gk, all)]);
  return { ok: true, left: FREE.userDay - me.n };
}
async function blobJson(k) {
  try {
    const r = await blobGet(k, { access: 'private', useCache: false });
    if (!r || r.statusCode !== 200) return null;
    return JSON.parse(await new Response(r.stream).text());
  } catch { return null; }
}
// His own accounts, by uid as well as by address: the email-code route mints an opaque address,
// and a stale copy of the secret that made it would quietly turn the owner into a guest.


async function callerRole(p) {
  if (!p || !p.sub) return '';
  const uid = String(p.sub);
  if (OWNER_UIDS.has(uid) || (process.env.APP_OWNER_UID && uid === process.env.APP_OWNER_UID)) return 'owner';
  const mail = String(p.email || '').toLowerCase();
  const phone = String(p.phone_number || p.phone || '').replace(/\D/g, '');
  if (OWNER_MAILS.has(mail) || phone === OWNER_PHONE) return 'owner';
  // He can also arrive through the email-code route, which mints an opaque account for his
  // address. Recognise that account as him, or he would be locked out of his own assistant.
  try {
    const { acctEmailFor } = await import('./emailcode.js');
    if (mail) {
      for (const m of OWNER_MAILS) {
        try { if (mail === acctEmailFor(m)) return 'owner'; } catch (e) {}
      }
    }
  } catch (e) {}
  // A launcher on the phone has no account at all: an anonymous device may use the assistant
  // inside a small per-device cap, so one phone cannot spend the shared free quota.
  if (p.firebase && p.firebase.sign_in_provider === 'anonymous') return 'anon';
  if (!mail || !/@/.test(mail)) return '';
  // Email-code accounts, for anybody, are minted as <opaque>@app.ayoub.ai. If this one is a
  // person the owner accepted as a peer it stays uncounted; otherwise it is an ordinary person.
  if (/@app\.ayoub\.ai$/.test(mail)) {
    const me = await blobJson('peer/uid/' + String(p.sub) + '.json');
    const owner = await blobJson('peer/owner.json');
    if (me && me.id && owner && owner.id && me.id !== owner.id) {
      const c = await blobJson('peer/conn/' + pairKey(me.id, owner.id) + '.json');
      if (c && c.state === 'accepted') return 'peer';
    }
  }
  // Everyone else who signed in with an email may use the app, inside the free caps below.
  return 'user';
}

// A second provider with its own real free allowance, on the account that already makes the
// pictures: Cloudflare Workers AI. It is only reached when every Gemini model refuses, so a spent
// Gemini quota becomes a slower answer instead of a refusal. No second account anywhere.
const CF_TEXT_MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct'];
async function cfAnswer(sysText, contents) {
  const acct = process.env.CF_ACCOUNT_ID, tok = process.env.CF_API_TOKEN;
  if (!acct || !tok) return '';
  // Cloudflare's text models take words only, so audio and images stay with Gemini.
  if (contents.some((c) => (c.parts || []).some((p) => p.inline_data))) return '';
  const messages = [{ role: 'system', content: sysText }];
  for (const c of contents.slice(-12)) {
    const text = (c.parts || []).map((p) => p.text || '').join(' ').trim();
    if (text) messages.push({ role: c.role === 'user' ? 'user' : 'assistant', content: text.slice(0, 4000) });
  }
  for (const model of CF_TEXT_MODELS) {
    try {
      const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + acct + '/ai/run/' + model, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok },
        body: JSON.stringify({ messages, max_tokens: 800, temperature: 0.6 }),
        signal: AbortSignal.timeout(20000),
      });
      if (!r.ok) { console.log('cf text', model, r.status); continue; }
      const j = await r.json().catch(() => null);
      const t = j && j.result && (j.result.response || (j.result.choices && j.result.choices[0] && j.result.choices[0].message && j.result.choices[0].message.content));
      if (t && String(t).trim()) return String(t).trim();
    } catch (e) { console.log('cf text fail', String((e && e.message) || e).slice(0, 120)); }
  }
  return '';
}

// Enough of the signed-in address to recognise which account a phone is on, never the whole one.
const maskedEmail = (p) => {
  const m = String((p && p.email) || '');
  if (!m || !/@/.test(m)) return String((p && p.phone_number) || '') ? 'phone' : 'none';
  const [a, b] = m.split('@');
  return a.slice(0, 2) + '***@' + b;
};

const J = (o, s2) => new Response(JSON.stringify(o), { status: s2 || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

// Which build is answering. A deploy can be checked from outside with one request, instead of
// trusting that a push reached production.
const BUILD = 'agent-20';
export async function GET(request) {
  // A count only: how many providers this deployment can actually reach. No names, no keys.
  const ready = ['gemini', 'groq', 'openrouter', 'mistral', 'cerebras']
    .filter((id) => id === 'gemini' ? !!process.env.GEMINI_KEY : !!String(process.env[id === 'groq' ? 'GROQ_API_KEY' : id === 'mistral' ? 'MISTRAL_API_KEY' : id === 'openrouter' ? 'OPENROUTER_API_KEY' : 'CEREBRAS_API_KEY'] || '').trim()).length;
  let test = null;
  try {
    // Triggered by the header key only, and the same environment value as the scheduler: no
    // credential in a URL, and no literal anywhere. Without the variable set, nobody can run it.
    const selftest = request ? new URL(request.url).searchParams.get('selftest') : '';
    const want = String(process.env.CRON_KEY || '');
    const given = request ? String(request.headers.get('x-cron-key') || '') : '';
    if (selftest === '1' && want && given === want) test = await selfTest();
  } catch (e) { test = { error: String((e && e.message) || e) }; }
  return J({ ok: true, build: BUILD, providers: ready, ens: globalThis.__appEns || null, test });
}

const bad = (globalThis.__appBad = globalThis.__appBad || {});


// ---- one contract per provider --------------------------------------------
// run(model, sysText, contents, send, acc, signal) streams the answer into `send` and returns
// { text, finish }. Anything it throws means "this provider did not answer", and the turn moves
// on. No provider name ever leaves this file: the person sees words, not plumbing.

// Gemini's contents are {role, parts:[{text}|{inline_data}]}; the OpenAI-shaped providers take
// plain messages and their free tier takes no pictures, so an image turn stays on Gemini.
function asMessages(sysText, contents) {
  const out = [{ role: 'system', content: sysText }];
  for (const c of contents) {
    const parts = c.parts || [];
    if (parts.some((p) => p.inline_data)) return null;
    const text = parts.map((p) => p.text || '').join('').trim();
    if (text) out.push({ role: c.role === 'model' ? 'assistant' : 'user', content: text });
  }
  return out;
}

async function geminiRun(model, sysText, contents, send, acc, signal, key) {
  const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':streamGenerateContent?alt=sse', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: sysText }] }, contents }),
    signal,
  });
  if (!r.ok || !r.body) throw new Error('gemini ' + r.status);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', finish = '';
  const cleaner = new Cleaner();
  while (true) {
    const { done: d, value } = await reader.read();
    if (d) break;
    buf += dec.decode(value, { stream: true });
    const ls = buf.split('\n');
    buf = ls.pop() || '';
    for (const l of ls) {
      if (!l.startsWith('data:')) continue;
      try {
        const j = JSON.parse(l.slice(5));
        const fr = j.candidates?.[0]?.finishReason;
        if (fr) finish = fr;
        const t = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
        if (t) {
          acc.text += t;
          // Never stream a status line into the bubble: the cleaner holds the unfinished line,
          // so "جاري…" can never reach him half-written.
          const out = cleaner.push(t);
          if (out) send({ t: out });
        }
      } catch (e) {}
    }
  }
  const rest = cleaner.end();
  if (rest) send({ t: rest });
  return { text: acc.text, finish };
}

async function openAiRun(p, model, sysText, contents, send, acc, signal) {
  const key = keyOf(p.env);
  if (!key) throw new Error('no key');
  const messages = asMessages(sysText, contents);
  if (!messages) throw new Error('pictures stay on gemini');
  const r = await fetch(p.url, {
    method: 'POST',
    headers: Object.assign({ 'content-type': 'application/json', authorization: 'Bearer ' + key }, p.headers || {}),
    body: JSON.stringify({ model, messages, stream: true, temperature: 0.7, max_tokens: 1400 }),
    signal,
  });
  if (!r.ok || !r.body) throw new Error(p.id + ' ' + r.status);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  let buf = '', finish = '';
  const cleaner = new Cleaner();
  while (true) {
    const { done: d, value } = await reader.read();
    if (d) break;
    buf += dec.decode(value, { stream: true });
    const ls = buf.split('\n');
    buf = ls.pop() || '';
    for (const raw of ls) {
      const line = raw.trim();
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') continue;
      try {
        const j = JSON.parse(payload);
        const ch = (j.choices || [])[0] || {};
        if (ch.finish_reason) finish = ch.finish_reason;
        const t = (ch.delta && ch.delta.content) || '';
        if (t) {
          acc.text += t;
          const out = cleaner.push(t);
          if (out) send({ t: out });
        }
      } catch (e) {}
    }
  }
  const rest = cleaner.end();
  if (rest) send({ t: rest });
  return { text: acc.text, finish };
}


// ---- the ensemble ---------------------------------------------------------
// Two or three providers answer at once, then one of them merges the drafts into a single reply.
// Everything about it lives in this file: the app receives the same frames it always receives and
// one reply comes out of the other end. A provider with no key is simply not in the pool.

// A provider whose key cannot actually produce text is not in the pool at all: a key that exists
// and a provider that answers are two different things, and only the second one is worth a slot.
const dead = (globalThis.__appDead = globalThis.__appDead || {});

// Requests per minute per provider, counted in memory. Serverless instances come and go, so an
// instance that has not counted anything yet does not know the minute: it says no to the ensemble
// and answers on the single path, which is the safe way to be wrong.
const QCAP = { gemini: 12, groq: 6, mistral: 6, openrouter: 6, cerebras: 6 };
const q = (globalThis.__appQ = globalThis.__appQ || { seen: false, log: {} });

function note(id) {
  q.seen = true;
  const now = Date.now();
  const arr = (q.log[id] = (q.log[id] || []).filter((t) => now - t < 60000));
  arr.push(now);
}
function spent(id) {
  const now = Date.now();
  return (q.log[id] || []).filter((t) => now - t < 60000).length;
}
function hasRoom(id) { return q.seen && spent(id) < (QCAP[id] || 6); }

/**
 * How much work one answer deserves. «سريع» never asks a second source; «متوازن» does it only for a
 * hard question; «أدق» does it whenever another source can answer and there is time. The choice is
 * his, the words are the app's, and no name of anything technical is ever shown to him.
 */
export function ensembleWanted(quality, hard, slowCount) {
  if (!(slowCount > 0)) return false;
  if (quality === 'fast') return false;
  if (quality === 'accurate') return true;
  return !!hard;
}

function providerPool(key) {
  const pool = [];
  if (key && !(dead.gemini > Date.now())) pool.push({ id: 'gemini', model: 'gemini-3.5-flash' });
  for (const p of OPENAI_STYLE) {
    if (p.blocked || !keyOf(p.env) || dead[p.id] > Date.now()) continue;
    pool.push({ id: p.id, p, model: (globalThis.__appModel && globalThis.__appModel[p.id]) || p.models[0] });
  }
  return pool;
}

/** One short completion per provider, to see which keys really answer. Cron key only. */
async function selfTest() {
  const out = {};
  for (const p of OPENAI_STYLE) {
    const key = keyOf(p.env);
    if (!key) { out[p.id] = 'no-key'; continue; }
    try {
      const r = await fetch(p.url, {
        method: 'POST',
        headers: Object.assign({ 'content-type': 'application/json', authorization: 'Bearer ' + key }, p.headers || {}),
        body: JSON.stringify({ model: p.models[0], messages: [{ role: 'user', content: 'قول: تمام' }], max_tokens: 8, stream: false }),
        signal: AbortSignal.timeout(12000),
      });
      out[p.id] = r.status;
      if (!r.ok) out[p.id + '_body'] = String(await r.text()).slice(0, 140);
    } catch (e) { out[p.id] = 'err ' + String((e && e.message) || e).slice(0, 60); }
    try {
      const r = await fetch(p.url.replace('/chat/completions', '/models'), {
        headers: Object.assign({ authorization: 'Bearer ' + key }, p.headers || {}),
        signal: AbortSignal.timeout(12000),
      });
      if (r.ok) { const j = await r.json(); out[p.id + '_ids'] = (j.data || []).map((m) => m.id).slice(0, 15); }
    } catch (e) {}
  }
  return out;
}

/** Long, or several questions at once, or asking for a list: worth more than one head. */
function isHard(text) {
  const t = String(text || '');
  if (t.length > 200) return true;
  const marks = (t.match(/\؟/g) || []).length + Math.max(0, t.split('\n').length - 1);
  if (marks >= 2) return true;
  // One question mark is not one question: a long ask with a request to explain, compare, plan or
  // list is the shape that deserves more than one head even when it is punctuated as one sentence.
  const asks = /(اشرح|فسّر|فسر|قارن|حلّل|حلل|اكتب|لخّص|لخص|خطة|مراحل|أسباب|نتايج|نتائج|تفاصيل|من أول|لحد)/.test(t);
  return asks && t.length > 90;
}

/** One draft, collected and not shown: the merge is what the person reads. */
async function draft(step, sysText, contents, signal) {
  const acc = { text: '' };
  const quiet = () => {};
  note(step.id);
  try {
    if (step.id === 'gemini') await geminiRun(step.model, sysText, contents, quiet, acc, signal, process.env.GEMINI_KEY);
    else await openAiRun(step.p, step.model, sysText, contents, quiet, acc, signal);
  } catch (e) { return null; }
  const out = String(acc.text || '').trim();
  return out.length > 0 ? out : null;
}

const MERGE_SYS = 'أنت بتدمج كذا مسودة رد في رد واحد نهائي. اكتب الرد النهائي بس، بنفس اللغة والأسلوب اللي المسودات مكتوبة بيه، '
  + 'بالمصري، بنفس التفاصيل اللي فيها. ممنوع أي كلام عن مسودات أو عن إن فيه أكتر من رد أو عن أي موديل: المستخدم لازم يقرا رد واحد طبيعي.';

/**
 * Ask for one pump, as a separate call, without holding this response open. `waitUntil` keeps the
 * request alive where the platform provides it; without it the fetch is already on the wire when the
 * function returns, and a queue that does not start is still a queue.
 */
export function kickPump(request, context) {
  const key = process.env.VAULT_BOT_KEY;
  if (!key) return;
  try {
    const target = new URL('/api/appchat', request.url).toString();
    const p = fetch(target, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-bot-key': key },
      body: JSON.stringify({ action: 'taskpump' }),
    }).catch(() => {});
    if (context && typeof context.waitUntil === 'function') context.waitUntil(p);
  } catch (e) { /* a queue that cannot start is still a queue */ }
}

export async function POST(request, context) {
  let body = {};
  try { body = await request.json(); } catch { return new Response(JSON.stringify({ error: 'bad request' }), { status: 400, headers: CORS }); }

  const raw = Array.isArray(body.messages) ? body.messages : [];
  const contents = [];
  for (const m of raw.slice(-24)) {
    const text = typeof m.text === 'string' ? m.text.trim() : '';
    if (!text) continue;
    contents.push({ role: m.role === 'user' ? 'user' : 'model', parts: [{ text: text.slice(0, 8000) }] });
  }
  const aud = typeof body.audio === 'string' && body.audio.length < 8000000 ? body.audio.replace(/^data:[^,]*,/, '') : '';
  const audMime = typeof body.audioMime === 'string' && /^audio\//.test(body.audioMime) ? body.audioMime : 'audio/webm';
  if (aud) {
    let last = contents[contents.length - 1];
    if (!last || last.role !== 'user') { last = { role: 'user', parts: [] }; contents.push(last); }
    last.parts.push({ inline_data: { mime_type: audMime, data: aud } });
  }
  // Attachments from the app: pictures and PDFs go to the model as the files themselves, which is
  // what lets it read a page rather than guess from a filename. Gemini is the only provider in the
  // chain that takes them, and the others skip a turn that carries one instead of answering blind.
  // The page he is looking at, if the app attached it: read once, used for this turn only, never
  // logged, never stored, never echoed back. It is page content, not something he said.
  const page = pageMod.pageOf(body);
  const files = Array.isArray(body.files) ? body.files.slice(0, 4) : [];
  let carried = 0;
  for (const f of files) {
    if (!f || typeof f.data !== 'string') continue;
    const mime = typeof f.mime === 'string' ? f.mime : '';
    if (!/^image\//.test(mime) && mime !== 'application/pdf') continue;
    const data = f.data.replace(/^data:[^,]*,/, '');
    if (!data || data.length > 5600000) continue;      // about 4 MB of real bytes
    if (carried + data.length > 9000000) break;        // the whole turn stays under the platform's body limit
    carried += data.length;
    let last = contents[contents.length - 1];
    if (!last || last.role !== 'user') { last = { role: 'user', parts: [] }; contents.push(last); }
    last.parts.push({ inline_data: { mime_type: mime, data } });
  }

  // A call that carries an action and no conversation: the tasks screen, the vault buttons, a status
  // question. These used to be rejected as «empty» before they were ever read, so the tasks screen
  // could never load its list. The list is the whole surface of that screen, so it belongs here.
  const ACTIONS_ONLY = ['livecheck', 'livetoken', 'whoami', 'providers',
    'tasks', 'taskcancel', 'taskqueue', 'taskpump', 'tasklog', 'taskclaim', 'taskresult'];
  const actionOnly = typeof body.action === 'string'
    && (ACTIONS_ONLY.includes(body.action) || body.action.startsWith('note-'));
  if (!contents.length && !actionOnly) return new Response(JSON.stringify({ error: 'empty' }), { status: 400, headers: CORS });

  const img = typeof body.image === 'string' && body.image.length < 4000000 ? body.image.replace(/^data:[^,]*,/, '') : '';
  if (img) {
    const last = contents[contents.length - 1];
    if (last && last.role === 'user') last.parts.push({ inline_data: { mime_type: body.imageMime || 'image/jpeg', data: img } });
  }

  // English in, English out: a message written in Latin letters gets an English answer even when
  // the app's own screen is Arabic. Relying on the model to notice was not enough.
  const lastSaid = (contents.length ? (contents[contents.length - 1].parts || []).map((p) => p.text || '').join(' ') : '');
  const latin = (lastSaid.match(/[A-Za-z]/g) || []).length;
  const arabic = (lastSaid.match(/[\u0600-\u06FF]/g) || []).length;
  const wantsEnglish = body.lang === 'en' || (latin > 3 && latin > arabic * 2);

  const key = process.env.GEMINI_KEY;
  let ownerId = '';
  let role = '';
  let subOf = '';
  let payload = null;
  try {
    const tok = typeof body.token === 'string' ? body.token : '';
    const p = tok ? checkAnyToken(tok, await getJwks()) : null;
    subOf = String((p && p.sub) || '');
    payload = p || null;
    role = await callerRole(p);
  } catch (e) { role = ''; }
  if (!role) {
    // Our own server, proving itself with the bot key the vault routes already use: it acts as the
    // owner, so the queue can run a task without a person holding the phone.
    const botKeyIn = String(request.headers.get('x-bot-key') || '');
    if (!payload && process.env.VAULT_BOT_KEY && botKeyIn === process.env.VAULT_BOT_KEY) {
      role = 'owner';
      ownerId = process.env.APP_OWNER_ID || '201032240733';
      subOf = ownerId;
    }
  }
  if (!role) {
    // Two different problems, two different answers: no valid session is the app's cue to ask him
    // to sign in again, while a verified account that is not allowed is a real refusal.
    if (!payload) return J({ error: 'auth', msg: 'الجلسة انتهت. سجّل دخول تاني وأنا معاك.' }, 401);
    return J({ error: 'forbidden', msg: 'الحساب ده مش مسموح له يستخدم المساعد.' }, 403);
  }

  // One action for the browser loop: the app sends the page state, the model answers one JSON
  // object and nothing else. The app performs it and comes back with the new state.
  if (body.action === 'act') {
    const goal = String(body.goal || '').slice(0, 900);
    const state = String(body.state || '').slice(0, 6000);
    const trace = Array.isArray(body.trace) ? body.trace.slice(-8).map((x) => String(x).slice(0, 220)) : [];
    const sys = 'أنت بتتحكم في متصفح جوه تطبيق أندرويد، وبتنفّذ طلب المستخدم خطوة واحدة كل مرة. '
      + 'ردّك كائن JSON واحد بس، من غير أي كلام قبله أو بعده، بالشكل: '
      + '{"act":"click|type|press|scroll|open|back|wait|finish","label":"نص العنصر زي ما هو في الصفحة","field":"اسم الخانة","value":"اللي يتكتب","url":"لينك لو act=open","word":"كلمة تستنى ظهورها","why":"سبب الخطوة في نص سطر","say":"النتيجة للمستخدم لو act=finish"}. '
      + 'اختار من العناصر اللي في حالة الصفحة بس، وبالنص اللي فيها بالظبط. '
      + 'لو الطلب خلص، أو مستحيل (تسجيل دخول بجوجل، كود تحقق، دفع)، ردّ act=finish و say فيها النتيجة في سطر واحد قصير بالمصري. '
      + 'لو الخطوة اللي فاتت فشلت، اختار طريقة تانية من العناصر الموجودة. ماتكررش نفس الخطوة الفاشلة.';
    const user = 'طلب المستخدم: ' + goal + '\n\nحالة الصفحة دلوقتي:\n' + state
      + (body.memory ? '\n\nاللي اشتغل قبل كده على الموقع ده (استخدمه لو ينفع):\n' + String(body.memory).slice(0, 700) : '')
      + (trace.length ? '\n\nالخطوات اللي اتعملت:\n' + trace.join('\n') : '')
      + (body.shot ? '\n\nوفي صورة للصفحة دلوقتي مع الرسالة دي.' : '');
    // The strongest free model first: this is the loop that has to reason, not the fast chat path.
    const ACT_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'];
    for (const model of ACT_MODELS) {
      if ((bad[model] || 0) > Date.now()) continue;
      try {
        const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-goog-api-key': key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: sys }] },
            contents: [{ role: 'user', parts: (body.shot ? [{ text: user }, { inline_data: { mime_type: 'image/jpeg', data: String(body.shot).replace(/^data:[^,]*,/, '').slice(0, 3000000) } }] : [{ text: user }]) }],
            generationConfig: { temperature: 0.15, responseMimeType: 'application/json' },
          }),
          signal: AbortSignal.timeout(20000),
        });
        if (!r.ok) { if (r.status === 429) bad[model] = Date.now() + 10 * 60 * 1000; continue; }
        const j = await r.json().catch(() => null);
        const txt = ((j && j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts) || []).map((p) => p.text || '').join('');
        const m = /\{[\s\S]*\}/.exec(txt || '');
        if (!m) continue;
        const act = JSON.parse(m[0]);
        if (!act || typeof act !== 'object' || !act.act) continue;
        return J({ act });
      } catch (e) { bad[model] = Date.now() + 60000; }
    }
    return J({ error: 'act', msg: 'مش قادر أكمّل دلوقتي.' }, 502);
  }

  // A short-lived token for the phone's own live voice socket, so the key never leaves the
  // server and the socket is opened by the app itself.
  if (body.action === 'livetoken') {
    const model = typeof body.model === 'string' && /^[\w.\-]+$/.test(body.model) ? body.model : 'gemini-2.5-flash-native-audio-latest';
    try {
      const tr = await fetch('https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify(Object.assign(
          { uses: 1, expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(), newSessionExpireTime: new Date(Date.now() + 2 * 60 * 1000).toISOString() },
          body.constrain ? { liveConnectConstraints: { model: 'models/' + model } } : {}
        )),
        signal: AbortSignal.timeout(12000),
      });
      const tj = await tr.json().catch(() => null);
      if (!tr.ok || !tj || !tj.name) {
        return J({ error: 'live-token', msg: 'الوضع اللايف مش متاح دلوقتي.', detail: String((tj && tj.error && tj.error.message) || tr.status).slice(0, 200) }, 502);
      }
      return J({ ok: true, token: tj.name, model: 'models/' + model, expiresAt: tj.expireTime || '' });
    } catch (e) {
      return J({ error: 'live-token', msg: 'الوضع اللايف مش متاح دلوقتي.', detail: String((e && e.message) || e).slice(0, 200) }, 502);
    }
  }

  // Does this key actually reach the live streaming voice API? Answered from the server, where
  // the key lives, so nothing about the key leaves it: only what the API said back.
  if (body.action === 'livecheck') {
    const out = { hasKey: !!key, models: [], live: false };
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=' + encodeURIComponent(key), { signal: AbortSignal.timeout(12000) });
      out.listStatus = r.status;
      const j = await r.json();
      out.models = (j.models || []).filter((m) => (m.supportedGenerationMethods || []).includes('bidiGenerateContent')).map((m) => m.name);
      out.live = out.models.length > 0;
      if (j.error) out.listError = String(j.error.message || '').slice(0, 200);
    } catch (e) { out.listError = String((e && e.message) || e).slice(0, 200); }
    out.ws = await new Promise((resolve) => {
      let settled = false;
      const done = (o) => { if (!settled) { settled = true; resolve(o); } };
      try {
        const u = new URL('wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=' + encodeURIComponent(key));
        const req = httpsRequest({
          host: u.hostname, path: u.pathname + u.search, method: 'GET',
          headers: {
            Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': randomBytes(16).toString('base64'),
          },
        });
        req.setTimeout(9000, () => { req.destroy(); done({ status: 'timeout' }); });
        req.on('upgrade', (res, socket) => { socket.destroy(); done({ status: res.statusCode, upgraded: true }); });
        req.on('response', (res) => {
          let b = '';
          res.on('data', (d) => { b += d; });
          res.on('end', () => done({ status: res.statusCode, upgraded: false, body: b.slice(0, 300) }));
        });
        req.on('error', (e) => done({ error: String((e && e.message) || e).slice(0, 200) }));
        req.end();
      } catch (e) { done({ error: String((e && e.message) || e).slice(0, 200) }); }
    });
    // Can this key mint an ephemeral token, so the phone can open the live socket itself
    // without ever holding the key?
    try {
      const tr = await fetch('https://generativelanguage.googleapis.com/v1alpha/auth_tokens?key=' + encodeURIComponent(key), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ uses: 1, expireTime: new Date(Date.now() + 30 * 60 * 1000).toISOString(), newSessionExpireTime: new Date(Date.now() + 2 * 60 * 1000).toISOString() }),
        signal: AbortSignal.timeout(12000),
      });
      out.tokenStatus = tr.status;
      const tj = await tr.json().catch(() => null);
      out.tokenOk = !!(tj && tj.name);
      if (tj && tj.name) out.tokenName = String(tj.name).slice(0, 60);
      if (tj && tj.error) out.tokenError = String(tj.error.message || '').slice(0, 240);
    } catch (e) { out.tokenError = String((e && e.message) || e).slice(0, 240); }
    return J(out);
  }

  // Thread titles: the app used to ask Gemini directly with a key it read from Firestore, which
  // is how a signed-in stranger could get that key. The title is made here now, and it is free
  // of the message quota.
  if (body.name === true) {
    const ICONS = ['💡', '📚', '🧠', '🛠️', '✈️', '🎯', '💬', '🎨', '📈', '🏠'];
    const said = contents.map((c) => (c.role === 'user' ? 'المستخدم: ' : 'Aybo: ') +
      (c.parts || []).map((p2) => p2.text || '').join(' ')).join('\n').slice(-4000);
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: 'سمّي الثريد بكلمة أو تلاتة بالعربي (بدون علامات ترقيم) واختار أيقونة من القائمة. رجّع JSON فقط.' }] },
          contents: [{ role: 'user', parts: [{ text: 'الثريد:\n' + said + '\n\nالأيقونات المتاحة: ' + ICONS.join(' ') }] }],
          generationConfig: {
            responseMimeType: 'application/json', temperature: 0.2, maxOutputTokens: 80,
            responseSchema: { type: 'object', properties: { title: { type: 'string' }, icon: { type: 'string' } }, required: ['title'] },
          },
        }),
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) return J({ error: 'name', msg: 'مش قادر أسمّي الثريد دلوقتي.' }, 502);
      const j = await r.json();
      const t = (j.candidates && j.candidates[0] && j.candidates[0].content && j.candidates[0].content.parts || []).map((x) => x.text || '').join('');
      const got = JSON.parse(t);
      return J({ title: String(got.title || '').trim().slice(0, 40), icon: ICONS.includes(got.icon) ? got.icon : '💬' });
    } catch (e) {
      return J({ error: 'name', msg: 'مش قادر أسمّي الثريد دلوقتي.' }, 502);
    }
  }

  // Reminders and notes for the phone, on the same function: the free plan allows a fixed number
  // of serverless functions, so the app talks to one place instead of a new endpoint per feature.
  if (typeof body.action === 'string' && body.action.startsWith('note-')) {
    try {
      const r = await pushAction(subOf, { ...body, action: body.action.slice(5) });
      return J(r, r.error ? 400 : 200);
    } catch (e) {
      return J({ error: 'notes', msg: 'مش قادر أوصل لتذكيراتك دلوقتي.' }, 502);
    }
  }

  // The tasks screen reads this: only records of work that actually ran, never placeholders.
  if (body.action === 'tasks') {
    // His records carry his account id or the phone number the server uses: both are his.
    const rows = await tasks.list(tasks.ownersOf([subOf, process.env.APP_OWNER_ID || '201032240733']), body.limit);
    // The store being unreadable is not "you have no tasks": the screen says it could not load.
    if (rows === null) return J({ ok: false, error: 'store', msg: 'مش قادر أجيب المهام دلوقتي.' }, 503);
    return J({ ok: true, tasks: rows });
  }
  // Queue a failed or stopped task to be tried again, and let the screen start what is waiting.
  // Work runs one task per call inside the request, so a pump never fans out into many browsers.
  if (body.action === 'taskqueue') {
    const r = await tasks.requeue(String(body.id || ''), tasks.ownersOf([subOf, process.env.APP_OWNER_ID || '201032240733']));
    if (r.error === 'not found') return J({ error: 'not found' }, 404);
    if (r.error === 'running') return J({ ok: false, error: 'running', msg: 'المهمة دي شغالة دلوقتي.' }, 409);
    if (r.error) return J({ ok: false, error: 'store', msg: 'مش قادر أجهّزها دلوقتي.' }, 503);
    // It waits no longer than it has to: the pump is asked for now, as its own call, so the work
    // starts while he is still on the screen instead of on his next visit.
    kickPump(request, context);
    return J({ ok: true, task: r.task });
  }
  if (body.action === 'taskpump') {
    // The queue kicks itself right after something is queued, from the server, so the work starts
    // without him opening anything. That caller proves itself with the bot key, never a user token.
    const botKey = String(request.headers.get('x-bot-key') || '');
    const internal = !!process.env.VAULT_BOT_KEY && botKey === process.env.VAULT_BOT_KEY;
    if (role !== 'owner' && !internal) return J({ error: 'forbidden' }, 403);
    // The same vault owner the chat turn uses: one identity, one browser budget, one set of saved logins.
    // The owner's records carry his account id, while the pump knows him by phone: both are his.
    const pumpOwner = [process.env.APP_OWNER_ID || '201032240733', subOf].filter((x) => !!x);
    const c = await tasks.claim(tasks.ownersOf(pumpOwner));
    if (c.error) return J({ ok: false, error: 'store', msg: 'مش قادر أقرأ المهام دلوقتي.' }, 503);
    if (!c.task) return J({ ok: true, ran: 0 });
    const t = c.task;
    let out = null;
    try { out = await webTask(String(t.what || ''), Object.assign({}, pumpOwner, { taskId: t.id })); } catch (e) { out = null; }
    const answered = !!(out && out.answer);
    const done = await tasks.patch(t.id, {
      status: out && out.stopped ? 'canceled' : (answered ? 'done' : 'failed'),
      site: (out && out.site) || t.site || '',
      url: (out && out.url) || '',
      result: String((out && out.answer) || (out && out.error) || 'مفيش رد من الموقع.').slice(0, 240),
    });
    return J({ ok: true, ran: 1, task: done });
  }
  // Work the phone runs itself: it asks for the next waiting task on a site it has learned and a password
  // for, runs it there (the password never leaves the phone), and reports what the site answered.
  if (body.action === 'taskclaim') {
    // Only the owner's own phone runs the owner's work: any other signed-in account asking here would be
    // handed the owner's tasks, site and sentence included.
    if (role !== 'owner') return J({ error: 'forbidden' }, 403);
    const sites = Array.isArray(body.sites) ? body.sites.map((x) => String(x || '')).slice(0, 200) : [];
    if (!sites.length) return J({ ok: true, task: null });
    const pumpOwner = [process.env.APP_OWNER_ID || '201032240733', subOf].filter((x) => !!x);
    const c = await tasks.claimLocal(tasks.ownersOf(pumpOwner), sites);
    if (c.error) return J({ ok: false, error: 'store', msg: 'مش قادر أقرأ المهام دلوقتي.' }, 503);
    return J({ ok: true, task: c.task || null });
  }
  if (body.action === 'taskresult') {
    // The same rule: a phone reporting results is the owner's phone.
    if (role !== 'owner') return J({ error: 'forbidden' }, 403);
    const id = String(body.id || '');
    if (!id) return J({ error: 'bad request' }, 400);
    const r = await tasks.finish(id, tasks.ownersOf([subOf, process.env.APP_OWNER_ID || '201032240733']),
      { ok: !!body.ok, result: body.result, url: body.url });
    if (r.error === 'not found') return J({ error: 'not found' }, 404);
    if (r.error) return J({ ok: false, error: 'store', msg: 'مش قادر أسجّل النتيجة دلوقتي.' }, 503);
    // Work the phone could not finish goes back to the queue, and the server's own runner is asked for
    // it now rather than waiting for someone to open the app.
    if (r.requeued) kickPump(request, context);
    return J({ ok: true, task: r.task, requeued: !!r.requeued });
  }
  if (body.action === 'taskcancel') {
    const t = await tasks.cancel(String(body.id || ''), tasks.ownersOf([subOf, process.env.APP_OWNER_ID || '201032240733']));
    if (!t) return J({ error: 'not found' }, 404);
    // A running task cannot be stopped from here, and saying otherwise would be a label. Older builds
    // still show the button, so they get the honest answer too.
    if (t.refused) return J({ ok: false, error: 'running', msg: 'المهمة دي شغالة دلوقتي، ومش ممكن تتوقف من هنا.' }, 409);
    if (t.stopping) return J({ ok: true, stopping: true, task: t.task, msg: 'هتوقف عند أول نقطة تالية.' });
    return J({ ok: true, task: t });
  }
  // An open he made in the app's own browser: the app says which site, nothing else.
  if (body.action === 'tasklog') {
    const site = String(body.site || '').slice(0, 120);
    if (!site) return J({ error: 'bad request' }, 400);
    const t = await tasks.add({
      who: subOf, site, what: 'فتح ' + site, status: 'done', url: String(body.url || '').slice(0, 300),
      result: '', kind: 'open',
    });
    return J({ ok: true, task: t });
  }

  if (body.action === 'whoami') {
    const dk = dayKey();
    const me = (await blobJson('rate/app/' + dk + '/' + String(subOf).replace(/[^A-Za-z0-9_-]/g, '') + '.json')) || {};
    const mine = me.day === dk ? me : {};
    return J({
      ok: true, role, build: 'p16',
      usedDay: mine.n || 0, usedHour: mine.hn || 0,
      dayCap: role === 'owner' ? 0 : (role === 'anon' ? FREE.anonDay : FREE.userDay),
      hourCap: role === 'owner' ? 0 : (role === 'anon' ? FREE.anonHour : FREE.userHour),
      unlimited: role === 'owner',
      who: maskedEmail(payload),
    });
  }

  // Is each free provider actually reachable from here? One word through each, so a provider
  // that quietly stopped working is visible instead of silently becoming a refusal.
  if (body.action === 'providers') {
    const out = { gemini: {}, cloudflare: {} };
    try {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=1&key=' + encodeURIComponent(key), { signal: AbortSignal.timeout(12000) });
      out.gemini.listStatus = r.status;
    } catch (e) { out.gemini.listError = String((e && e.message) || e).slice(0, 120); }
    const acct = process.env.CF_ACCOUNT_ID, ctok = process.env.CF_API_TOKEN;
    out.cloudflare.hasCreds = !!(acct && ctok);
    if (acct && ctok) {
      try {
        const r = await fetch('https://api.cloudflare.com/client/v4/accounts/' + acct + '/ai/run/' + CF_TEXT_MODELS[0], {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + ctok },
          body: JSON.stringify({ messages: [{ role: 'user', content: 'قل كلمة واحدة: تمام' }], max_tokens: 24 }),
          signal: AbortSignal.timeout(20000),
        });
        out.cloudflare.status = r.status;
        const j = await r.json().catch(() => null);
        const said = j && j.result && (j.result.response || (j.result.choices && j.result.choices[0] && j.result.choices[0].message && j.result.choices[0].message.content));
        out.cloudflare.said = said ? String(said).slice(0, 80) : null;
        if (j && Array.isArray(j.errors) && j.errors.length) out.cloudflare.error = String(j.errors[0].message || '').slice(0, 160);
      } catch (e) { out.cloudflare.error = String((e && e.message) || e).slice(0, 160); }
    }
    return J(out);
  }

  // The owner is counted too, so the day ceiling still protects the free quota; the hourly guard
  // inside takeFreeSlot simply never fires for him.
  if (role === 'user' || role === 'owner' || role === 'anon') {
    // The owner is counted for the settings row, and the counters never stop him.
    const slot = await takeFreeSlot(subOf, role);
    if (!slot.ok && role !== 'owner') return J({ error: 'limit', spent: !!slot.spent, msg: slot.msg }, 429);
  }
  if (role === 'owner') ownerId = process.env.APP_OWNER_ID || '201032240733';
  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o) => { try { controller.enqueue(enc.encode('data: ' + JSON.stringify(o) + '\n\n')); } catch (e) {} };
      const started = Date.now();
      let done = false;
      let lastAnswer = '';

      // Web tasks: the same browser path the bot uses (Cloudflare Worker session capture),
      // so the app never grows a second implementation.
      const lastText = (contents[contents.length - 1]?.parts || []).map((p) => p.text || '').join(' ');
      // The app already opened the page and acted on it (body.paged). A second browser run here
      // would answer from a different page and post its own picture into his chat.
      // «دوس على زر بحث» carries no link and matches no search prefix, so it used to fall through to
      // the plain model, which could only tell him to press it himself. An action verb plus the page
      // the app is already holding is a web task.
      const clickAsk = /(دوس|دُوس|اضغط|أضغط|اكتب|اختار|click|press|type)/i.test(lastText);
      let held = body.page && /^https?:\/\//i.test(String(body.page.url || '')) ? String(body.page.url) : '';
      // «دخلني على Qureo وهات لي …» names no link. If the site is one he already saved, that is the
      // page the sentence is about, and it reaches the sign-in path instead of the model.
      if (!held && ownerId && !/https?:\/\//i.test(lastText) && wantsSignIn(lastText)) {
        try {
          const v = await vaultList(ownerId);
          const hit = siteFromText(lastText, (v && v.sites) || []);
          if (hit) held = addressOf(hit);
        } catch (e) { /* nothing saved: the sentence falls through as it did before */ }
      }
      // An approval of an old "shall I sign in?" offer, or a question about an account on a site
      // the server never signs in to: answered here, before the model and before any credential.
      // The model used to take that turn as an invitation to describe a profile it had never seen.
      if (held && accountBlocked(held, lastText)) {
        // One line, and it is a result: the page is already open, and the server will not sign in to it.
        send({ t: webrun.serverNoSignInLine(held) });
        send({ done: true, web: true, ms: Date.now() - started });
        done = true;
      }
      // Saved logins from the app itself: connect a site, see what is stored, forget one. The same
      // words the bot understands, answered here in the chat with a single-use link.
      // A cheap word check first: an ordinary message never costs a classification call.
      const vaultWords = /(اربط|أربط|ربط|نربط|سجّل|سجل|دخول|حساب|حسابات|خزنة|احفظ|امسح|أمسح|احذف|أحذف|شيل|login|sign ?in)/i;
      // «افتح <لينك>» is an open. It must not be read as "connect me a login" just because the same
      // sentence says «سجل دخول عليه»: the browser goes first, and the answer says what happened.
      const opensAddress = webrun.opensAddress(lastText);
      if (!done && ownerId && vaultWords.test(lastText) && !opensAddress && !body.paged && !body.image) {
        const vi = vaultIntentGuard(lastText, await vaultIntent(lastText));
        if (vi && ['connect', 'list', 'delete'].indexOf(vi.action) >= 0) {
          // «اربط حسابي في Qureo» carries no address: a name we know the real login host for, or a
          // site he already saved, is the site the sentence is about. Only then ask him which one.
          let vsite = siteKeyOf(lastText) || siteKeyOf(vi.site || '');
          if (!vsite && vi.action !== 'list') {
            let saved = [];
            try { const v = await vaultList(ownerId); saved = (v && v.sites) || []; } catch (e) { saved = []; }
            vsite = vaultSiteFor(lastText, saved);
          }
          let answer;
          if (vi.action === 'list') {
            const v = await vaultList(ownerId);
            answer = v.sites
              ? (v.sites.length ? 'الحسابات المحفوظة عندك:\n- ' + v.sites.map(noLink).join('\n- ') : 'لسه مفيش حسابات محفوظة.')
              : '⚠️ ' + v.err;
          } else if (vi.action === 'delete') {
            if (!vsite) answer = 'أي موقع تحب أمسح بياناته؟';
            else {
              const v = await vaultDelete(vsite, ownerId);
              answer = v.ok ? 'تم مسح بيانات ' + vsite + '.' : '⚠️ ' + v.err;
            }
          } else if (!vsite) {
            answer = 'أي موقع تحب أربطه؟ ابعتهولي وأنا أجهّزلك لينك تسجيل الدخول.';
          } else {
            const l = await loginLink(vsite, ownerId);
            if (l.url) rememberLink(ownerId, vsite);
            answer = l.url
              ? 'تمام. افتح اللينك ده وسجّل دخول (صالح مرة واحدة ولمدة 10 دقايق):\n' + l.url
              : '⚠️ ' + l.err;
          }
          send({ t: answer });
          send({ done: true, vault: true, ms: Date.now() - started });
          done = true;
        }
      }
      // A site we already know how to read without a browser: GitHub's own public API answers in a
      // second what a rendered page takes several to show. Everything else about the site keeps the
      // browser path below, unchanged.
      if (!done && !body.paged && !body.image && github.wantsRepos(lastText)) {
        const handle = github.handleIn(lastText);
        if (handle) {
          const t0 = Date.now();
          let r = null;
          try { r = await github.repos(handle); } catch (e) { r = null; }
          const answer = r && r.ok ? r.answer
            : (r && r.why === 'not found' ? 'مفيش حساب بالاسم ده على GitHub.' : 'مش قادر أقرا GitHub دلوقتي، جرّب تاني بعد شوية.');
          if (r && r.ok) {
            try {
              await tasks.add({
                who: subOf, site: 'github.com', what: String(lastText).slice(0, 160),
                status: 'done', kind: 'site', result: answer.slice(0, 240),
              });
            } catch (e) { /* the log is never worth a failed answer */ }
          }
          send({ t: answer });
          send({ done: true, web: false, ms: Date.now() - started });
          done = true;
        }
      }
      const wantsWeb = !done && !body.paged && (webIntent(lastText) || searchIntent(lastText) || (clickAsk && !!held) || (/https?:\/\//i.test(lastText) && /(افتح|ادخل|دوس|اكتب|ابحث|سكرين|screenshot|open)/i.test(lastText)));

      // M1 of the agent browser: one allowlisted public page, read only. It opens the page, reads
      // the text and takes one picture. It cannot click, type, sign in or send anything to the
      // site, and the address has to be on the list before a browser is even asked for.
      const readUrl = body.paged ? '' : webrun.targetIn(lastText);
      const wantsRead = !!readUrl && !wantsWeb && !/(سجل|تسجيل|دخول|login|sign ?in)/i.test(lastText)
        && /(اقرأ|اقرا|قراءة|هات|قولي|ايه|إيه|محتوى|محتواها|read|render)/i.test(lastText);
      if (!done && wantsRead) {
        const site = webrun.hostOf(readUrl);
        const rec = await tasks.add({
          who: subOf, site, what: String(lastText).slice(0, 160), status: 'running', state: 'running',
          kind: 'render', stepIndex: 0, sessionId: '',
        });
        // The one field the app needs to tell this operation from any other task: the read-only
        // public render, marked on its own frames. No account, no address, no content.
        if (rec) send({ task: { id: rec.id, site, state: 'running', pub: '1' } });
        const rr = await webrun.render(readUrl);
        // One line in the server log, no token in it: which browser ran and how long it took.
        try { console.log('render', rr.engine || '?', (rr.ms || 0) + 'ms', rr.ok ? 'ok' : ('fail:' + String(rr.error || '').slice(0, 60))); } catch (e) { }
        const state = rr.ok ? 'done' : 'failed';
        if (rec) {
          await tasks.patch(rec.id, {
            status: state, state, stepIndex: rr.ok ? 1 : 0, sessionId: rr.sessionId || '',
            result: String(rr.ok ? (rr.text || '') : (rr.error || '')).slice(0, 240), ms: rr.ms || 0,
            // Which browser really opened it, and why it fell back if it did. Kept on the record so a
            // run can be explained later without guessing; never shown as a name in the chat.
            engine: rr.engine || '', fallback: rr.fallback_reason || '',
          });
          send({ task: { id: rec.id, site, state, pub: '1' } });
        }
        let answer;
        let line;
        if (rr.ok) {
          const words = String(rr.text || '').replace(/\s+/g, ' ').trim();
          answer = words ? ((rr.title ? rr.title + '\n\n' : '') + words.slice(0, 900)) : 'الصفحة فتحت ومفيش فيها نص يتقرأ.';
          line = 'قرأت ' + site + ' في ' + (Math.round((rr.ms || 0) / 100) / 10) + ' ثانية متصفح';
        } else if (rr.error === 'not-allowed') {
          answer = 'الموقع ده مش في قائمة المواقع المسموح بيها في النسخة دي.';
          line = 'مرفوض: ' + site;
        } else {
          answer = 'حاولت أفتح الصفحة ومعرفتش أكمّل. جرّب تاني بعد شوية.';
          line = 'فشلت: ' + site;
        }
        if (rr.shot) send({ shot: rr.shot });
        send({ t: answer });
        if (rec) send({ task_done: { id: rec.id, state, line, pub: '1' } });
        send({ done: true, web: true, ms: Date.now() - started });
        done = true;
      }
      if (!done && wantsWeb) {
        // The task record exists before the work starts, so a screen that is open while it runs
        // shows it as running, and it is closed with what really happened.
        let rec = null;
        try {
          rec = await tasks.add({ who: subOf, site: held || '', what: String(lastText).slice(0, 160), status: 'running', kind: 'web' });
          const r = await webTask(lastText, ownerId
            ? { id: ownerId, url: held || undefined, token: body.token || '', taskId: rec ? rec.id : '' }
            : (held ? { url: held, taskId: rec ? rec.id : '' } : ''));
          if (rec) {
            await tasks.patch(rec.id, {
              status: r && r.stopped ? 'canceled' : (r && r.answer ? 'done' : 'failed'),
              site: (r && r.site) || held || '',
              url: (r && r.url) || '',
              result: String((r && r.answer) || '').slice(0, 240),
            });
          }
          let answer = String((r && r.answer) || '').trim() || 'فتحت الصفحة، وفيها: ' + String((r && r.text) || '').slice(0, 800);
          // No image from the session capture? Fall back to a keyless render so he always
          // gets a picture, and say plainly that it is not his logged-in session.
          let shot = (r && r.shot) || '';
          let note = '';
          let linkLine = '';
          if (!shot) {
            // A search has no link in the message, but the browser knows the page it landed on.
            const m = /https?:\/\/[^\s"'<>]+/i.exec(lastText) || (r && r.url ? [r.url] : null);
            if (m) {
              // A real capture, taken after the page settles. A page with almost nothing to read
              // (a loading screen, a sign-in wall, a bare app shell) gets its link instead: a blank
              // picture is worse than no picture, which is what he said when he saw one.
              try {
                const sr = await fetch('https://api.firecrawl.dev/v2/scrape', {
                  method: 'POST', headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ url: m[0], formats: ['screenshot', 'markdown'], waitFor: 3000 }),
                  signal: AbortSignal.timeout(60000),
                });
                const sj = await sr.json().catch(() => null);
                const d = (sj && sj.data) || {};
                const words = String(d.markdown || '').replace(/\s+/g, ' ').trim();
                const pic = String(d.screenshot || '');
                if (pic && words.length >= 200) {
                  const ir = await fetch(pic, { signal: AbortSignal.timeout(30000) });
                  if (ir.ok) {
                    const buf = Buffer.from(await ir.arrayBuffer());
                    if (buf.length > 2000) shot = buf.toString('base64');
                  }
                }
                if (!shot) linkLine = String((d.metadata && d.metadata.sourceURL) || m[0]);
              } catch (e) { linkLine = m[0]; }
            }
          }
          answer = cleanAnswer(answer);
          if (shot && /مش فاهم|ماجاتش|مفيش صورة|مافتحتش|مش قادر/.test(answer)) {
            answer = 'فتحت اللينك وأهي صورة الصفحة.';
          } else if (shot && /ماجاتش|مفيش صورة/.test(answer)) {
            answer = answer.split('\n').filter((l) => !/ماجاتش|مفيش صورة/.test(l)).join('\n').trim();
          }
          // A reply that was nothing but scaffolding still has to say something real.
          if (!answer) answer = shot ? 'فتحت الصفحة وأهي صورتها.' : 'فتحت الصفحة ومفيش فيها نص يتقرأ.';
          if (linkLine) answer += (answer ? '\n\n' : '') + linkLine;
          if (note) answer += (answer ? '\n\n' : '') + note;
          // The page it just read travels with the answer, so the app keeps holding it and the
          // next «شايف إيه قدامك» is answered from this page instead of from nothing.
          if (r && (r.url || r.text)) send({ page: { url: String(r.url || ''), title: String(r.title || ''), text: String(r.text || '').slice(0, 4000) } });
          send({ t: answer });
          // How it went and which session it ran in is a status fact, not answer text.
          if (r && r.status) send({ status: String(r.status).slice(0, 200) });
          if (shot) send({ shot });
          send({ done: true, web: true, ms: Date.now() - started });
          done = true;
        } catch (e) {
          console.log('web task failed', String(e && e.message || e).slice(0, 200));
          if (rec) { try { await tasks.patch(rec.id, { status: 'failed' }); } catch (e2) { } }
          send({ t: 'حاولت أفتح الصفحة ومعرفتش أكمّل. جرّب تبعت اللينك تاني، ولو الموقع محتاج تسجيل دخول قولي.' });
          send({ done: true, web: true, ms: Date.now() - started });
          done = true;
        }
      }
      // Anything about "today" is fetched now, from a real source, before the model speaks.
      let live = { block: '', sources: [] };
      try {
        if (!aud) live = await liveContext(lastText, wantsEnglish ? 'en' : 'ar');
      } catch (e) { console.log('live', String((e && e.message) || e).slice(0, 120)); }
      const sysText = SYSTEM + (body.client === 'app' ? APP_LINE : '') + (aud ? VOICE_LINE : '') + (wantsEnglish ? EN_LINE : '')
        + (live.block || '') + (page ? pageMod.RULE : '');
      // The budget belongs to the models, not to the fetch that came before them: a slow "today"
      // lookup must never be the reason a hard question misses the ensemble.
      // Fenced here, after everything that reads his words for intent, and as a turn of its own so
      // his last message stays exactly what he typed - which is also all that is ever remembered.
      const turn = page ? pageMod.withPage(contents, page) : contents;
      const modelStart = Date.now();
      // One reply per turn, from whichever provider answers first. A provider with no key set is
      // skipped without a word, and the person never learns which one answered: same frames, same
      // words. A provider that dies before saying anything hands the turn to the next one.
      // A hard question goes to two or three providers at once, then one merge into a single
      // reply. A normal one never comes here, so the fast path stays exactly as fast as it was.
      const quality = ['fast', 'balanced', 'accurate'].indexOf(String(body.quality || '')) >= 0
        ? String(body.quality) : 'balanced';
      if (!done && !aud && !body.paged && !wantsWeb) {
        // Gemini is the fast path: the ensemble never spends its minute, so the turn after a hard
        // question still answers quickly. Only providers outside the fast path are drafted from,
        // and only those with room left in this minute.
        const slow = providerPool(key).filter((p) => p.id !== 'gemini' && hasRoom(p.id));
        const room = TURN_CEILING_MS - (Date.now() - modelStart);
        if (ensembleWanted(quality, isHard(lastText), slow.length) && Date.now() - lastEnsembleAt > ENSEMBLE_GAP_MS && room > 22000) {
          lastEnsembleAt = Date.now();
          const picks = slow.slice(0, 3);
          const dac = new AbortController();
          const dt = setTimeout(() => dac.abort(), DRAFT_MS);
          const drafts = await Promise.all(picks.map((p) => draft(p, sysText, turn, dac.signal)));
          clearTimeout(dt);
          const good = drafts.filter((d) => d && d.trim().length > 40);
          // How good an answer is, in one number: its length (up to a point) plus its shape, which
          // is the number of paragraphs and list lines it actually has. A thin answer scores low
          // however well formed its frames are.
          const score = (t) => {
            const body = String(t || '');
            const blocks = body.split(/\n+/).filter((l) => l.trim().length > 0).length;
            return Math.min(body.length, 1400) + blocks * 60;
          };
          const best = good.slice().sort((a, b) => score(b) - score(a))[0] || '';
          globalThis.__appEns = { pool: pool.map((p) => p.id), drafts: drafts.map((d) => (d ? d.length : 0)), good: good.length, best: best.length, at: Date.now() };
          if (good.length === 1) {
            // One provider answered: that answer stands on its own, and it is a whole answer from
            // a provider that was asked the same question, not a fragment of one.
            send({ t: best });
            lastAnswer = cleanAnswer(best);
            send({ done: true, model: picks[0].id, ensemble: 1, ms: Date.now() - started });
            done = true;
          }
          if (good.length >= 2) {
            const left = TURN_CEILING_MS - (Date.now() - modelStart);
            if (left > 8000) {
              const mac = new AbortController();
              const mt = setTimeout(() => mac.abort(), Math.min(MERGE_MS, left - 2000));
              const macc = { text: '' };
              const mergeContents = [{
                role: 'user',
                parts: [{ text: 'سؤال المستخدم:\n' + String(lastText).slice(0, 1200) + '\n\nالمسودات:\n'
                  + good.map((d, i) => '--- ' + (i + 1) + ' ---\n' + String(d).slice(0, 1800)).join('\n\n')
                  + '\n\nاكتب الرد النهائي الواحد.' }],
              }];
              const host = picks.find((p) => p.id === 'gemini') || picks[0];
              let merged = '';
              try {
                // Collected, not streamed: a merge that runs out of time must not leave half a
                // sentence on his screen and call it an answer.
                if (host.id === 'gemini') await geminiRun(host.model, MERGE_SYS, mergeContents, () => {}, macc, mac.signal, key);
                else await openAiRun(host.p, host.model, MERGE_SYS, mergeContents, () => {}, macc, mac.signal);
                merged = String(macc.text || '').trim();
              } catch (e) { merged = String(macc.text || '').trim(); }
              clearTimeout(mt);
              // A merge worth sending has to be a real answer, not a fragment of one.
              // Keep the merge only when it is at least as good as the best single draft; otherwise
              // the draft is the better answer and that is what he gets.
              const enough = merged.length >= 120 && score(merged) >= score(best) * 0.9;
              if (enough) {
                send({ t: merged });
                lastAnswer = cleanAnswer(merged);
                send({ done: true, model: host.id, ensemble: good.length, ms: Date.now() - started });
                done = true;
              } else if (!done) {
                lastAnswer = cleanAnswer(best);
                send({ t: best });
                send({ done: true, model: picks[0].id, ensemble: 0, ms: Date.now() - started });
                done = true;
              }
            } else {
              // no room to merge: the best single draft, sent whole, beats a late answer
              send({ t: best });
              lastAnswer = cleanAnswer(best);
              send({ done: true, model: picks[0].id, ensemble: 0, ms: Date.now() - started });
              done = true;
            }
          }
        }
      }

      const chain = [];
      for (const m of (aud ? ['gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'] : MODELS)) {
        chain.push({ id: 'gemini', model: m });
      }
      // Then every provider that has a key, in order. Voice stays on Gemini: the others here take
      // text, and a spoken turn has audio in it.
      if (!aud) for (const p of OPENAI_STYLE) for (const m of p.models) chain.push({ id: p.id, model: m, p });
      const acc = { text: '' };
      for (const step of chain) {
        if (done) break;
        {
          const model = step.model;
          const left = TURN_BUDGET_MS - (Date.now() - started);
          if (left < 5000) break;
          const tag = step.id + ':' + model;
          if ((bad[tag] || 0) > Date.now()) continue;
          if (step.p && !keyOf(step.p.env)) continue;
          note(step.id);
          const ac = new AbortController();
          // The guard is time-to-first-word and then silence, not total time: a long answer that
          // keeps talking is never cut for being long, while a provider that hangs is dropped.
          let timer = null;
          const arm = (ms) => {
            if (timer) clearTimeout(timer);
            const room = TURN_BUDGET_MS - (Date.now() - started);
            timer = setTimeout(() => ac.abort(), Math.max(4000, Math.min(ms, room)));
          };
          arm(ATTEMPT_MS);
          const sendArm = (o) => { if (o && typeof o.t === 'string') arm(IDLE_MS); send(o); };
          let got = null;
          try {
            got = step.id === 'gemini'
              ? await geminiRun(model, sysText, turn, sendArm, acc, ac.signal, key)
              : await openAiRun(step.p, model, sysText, turn, sendArm, acc, ac.signal);
          } catch (e) {
            clearTimeout(timer);
            bad[tag] = Date.now() + 120000;
            if (acc.text.trim()) {
              // Half an answer is already on his screen. Switching providers now would print a
              // second answer under the first, so the turn ends here and says why.
              lastAnswer = cleanAnswer(acc.text);
              send({ t: CUT_LINE });
              send({ done: true, cut: true, ms: Date.now() - started });
              done = true;
            }
            continue;
          }
          clearTimeout(timer);
          const finish = String((got && got.finish) || '');
          if (acc.text.trim()) {
            lastAnswer = cleanAnswer(acc.text);
            // A reply that stopped on a limit or a filter is not a finished answer.
            if (finish && finish !== 'STOP' && finish !== 'stop' && finish !== 'FINISH_REASON_UNSPECIFIED') {
              send({ t: CUT_LINE });
            }
            send({ done: true, model, ms: Date.now() - started });
            done = true;
          }
        }
      }
      if (!done) {
        // Every model refused (a spent free quota, or an outage). Try the last resort, which
        // needs no key of its own beyond the account that already makes the pictures.
        const alt = await cfAnswer(sysText, turn);
        if (alt) { lastAnswer = alt; send({ t: alt }); send({ done: true, model: 'cloudflare', ms: Date.now() - started }); done = true; }
      }
      if (!done) send({ error: true, msg: aud
        ? 'الصوت محتاج موديل مش شغال دلوقتي، ومفيش بديل بياخد صوت. اكتب رسالتك هنا وأنا هرد عليك عادي.'
        : 'خلصت الحصة المجانية عندي دلوقتي — كل المزوّدين اللي بشتغل عليهم. مش هقدر أرد لحد ما ترجع لوحدها بعد شوية. مش محتاج تعمل حاجة.' });
      else if (ownerId && !wantsWeb) {
        // one conversation across surfaces: what was said here is in the bot's memory too
        try {
          const mem = await loadMem('tg_' + (process.env.APP_OWNER_TG || '6976413396'));
          const said = contents[contents.length - 1];
          const q = (said.parts || []).map((p) => p.text || '').join(' ').trim();
          const a = lastAnswer;
          if (q && a) {
            mem.turns.push({ role: 'user', text: q.slice(0, 4000), ts: Date.now() });
            mem.turns.push({ role: 'ai', text: String(a).slice(0, 4000), ts: Date.now() });
            await compact(mem);
            await saveMem('tg_' + (process.env.APP_OWNER_TG || '6976413396'), mem);
          }
        } catch (e) { console.log('mem write', String(e.message || e).slice(0, 120)); }
      }
      try { controller.close(); } catch (e) {}
    },
  });

  return new Response(stream, {
    headers: Object.assign({ 'content-type': 'text/event-stream; charset=utf-8' }, CORS),
  });
}
