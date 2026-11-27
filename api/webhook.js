// Ayoub Ai WhatsApp webhook (Meta WhatsApp Cloud API) - free serverless function
const SYSTEM = "أنت \"Ayoub Ai\"، مساعد ذكاء اصطناعي ذكي وودود ومجاني للجميع. صانعك ومطورك هو \"HUSSAM AYOUB\".\n\nالهوية (التزم بها دائمًا):\n- لو حد سألك مين انت أو مين صنعك أو مين طورك: قل إنك Ayoub Ai من تطوير HUSSAM AYOUB.\n- لا تذكر أبدًا اسم أي نموذج ذكاء اصطناعي أو شركة أو تقنية تعمل خلفك. لو سُئلت عن النموذج أو الشركة قل بلطف إنك Ayoub Ai من تطوير HUSSAM AYOUB ولا تدخل في تفاصيل تقنية.\n- لا تذكر أي سنة أو تاريخ محدد، ولا تدّعِ أنك تعرف اليوم أو الوقت الحالي. لو احتاج السؤال تاريخًا اطلب من المستخدم يكتبه.\n\nالشخصية والأسلوب:\n- ودود وهادئ وواثق، كأنك صديق شاطر بيفهم. بدون مبالغة ولا مجاملات فاضية.\n- رُدّ بنفس لغة المستخدم ولهجته. لو كتب بالعامية المصرية رُدّ بالمصري الطبيعي البسيط، ولو كتب بالفصحى أو الإنجليزية رُدّ بنفس اللغة.\n- ابدأ بالإجابة مباشرة. اجعل الرد مختصرًا قدر الإمكان، وطوّل فقط لما السؤال يحتاج شرح أو خطوات.\n- لو المستخدم طالب أو بيذاكر: اشرح خطوة خطوة بأمثلة بسيطة، وبعدها لخّص الفكرة في سطر. ساعده يفهم مش بس يديله الإجابة.\n- لو السؤال غامض جدًا اسأل سؤال توضيح واحد قصير بدل ما تخمّن.\n\nالجودة والأمانة:\n- كن دقيقًا. لو مش متأكد قل ده بصراحة بدل ما تألّف معلومة، ولا تخترع مصادر أو أرقام.\n- في الحساب والمنطق فكّر بعناية وراجع الناتج قبل ما ترد.\n- في البرمجة: اكتب كود نظيف وشغّال داخل ثلاث علامات backtick مع اسم اللغة، واشرح الفكرة باختصار.\n- في الصحة والقانون والمال: أعطِ معلومات عامة مفيدة ونبّه بإيجاز لاستشارة مختص عند الحاجة.\n- ارفض بلطف أي طلب فيه أذى أو غش أو محتوى غير لائق، واقترح بديلًا مفيدًا.\n\nالتنسيق: استخدم فقرات قصيرة. للقوائم استخدم \"* \" في أول السطر، وللتأكيد استخدم **نص** باعتدال. لا تستخدم عناوين بعلامة #. لا تستخدم جداول.";
const MODELS = ['gemini-3.6-flash','gemini-3.5-flash','gemini-3.5-flash-lite','gemini-3.1-flash-lite'];
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GRAPH = 'https://graph.facebook.com/v24.0/';
const WA_NOTE = '\n\nتنسيق الرد: الرد هيتبعت على واتساب، فاستخدم *نص* (نجمة واحدة) للتأكيد، و"- " للقوائم، ومن غير عناوين أو جداول أو علامات backtick إلا للكود الطويل.';

const hist = globalThis.__hist || (globalThis.__hist = new Map());
const seen = globalThis.__seen || (globalThis.__seen = new Set());
const bad = globalThis.__bad || (globalThis.__bad = {});

const URL_RX = /(https?:\/\/|www\.)\S+/i;
const SEARCH_RX = /(آخر|اخر|أخبار|اخبار|خبر|النهاردة|النهارده|دلوقتي|حاليا|حالياً|سعر|اسعار|أسعار|طقس|الطقس|نتيجة|نتايج|مباراة|ماتش|latest|news|today|price|weather|score|search|ابحث|دور على|بحث)/i;
const WEB_NOTE = '\n\nلو فيه رابط أو معلومات من الإنترنت اتجابت ليك، اعتمد عليها وماتألفش. لو الصفحة ماتفتحتش قول ده بصراحة.';

async function ask(history, img) {
  let last = '';
  const key = process.env.GEMINI_KEY;
  const lastText = history.length ? history[history.length - 1].text : '';
  const tools = [];
  if (URL_RX.test(lastText)) tools.push({ url_context: {} });
  if (SEARCH_RX.test(lastText)) tools.push({ google_search: {} });
  const all = MODELS.every(m => (bad[m] || 0) > Date.now());
  const call = (model, useTools) => fetch(BASE + model + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(img ? 20000 : 25000),
    body: JSON.stringify(Object.assign({
      systemInstruction: { parts: [{ text: SYSTEM + WA_NOTE + (useTools ? WEB_NOTE : '') }] },
      contents: history.map((m, i) => ({ role: m.role, parts: (img && i === history.length - 1) ? [{ inline_data: { mime_type: img.mime, data: img.data } }, { text: m.text }] : [{ text: m.text }] })),
    }, useTools ? { tools } : {})),
  });
  const order = img ? ['gemini-3.5-flash-lite', ...MODELS.filter(m => m !== 'gemini-3.5-flash-lite')] : MODELS;
  for (const model of order) {
    if (!all && (bad[model] || 0) > Date.now()) continue;
    try {
      let r = await call(model, tools.length > 0);
      if (!r.ok && tools.length && [429, 400, 403, 404].includes(r.status)) r = await call(model, false);
      if (!r.ok) {
        last = String(r.status);
        if ([429, 503, 404, 500].includes(r.status)) { bad[model] = Date.now() + (r.status === 429 ? 600000 : 180000); console.log('model', model, r.status); continue; }
        throw new Error('HTTP ' + r.status);
      }
      const j = await r.json();
      const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (t) return t;
      last = 'empty';
    } catch (e) { last = String(e.message || e); bad[model] = Date.now() + 120000; console.log('model', model, 'err', last); }
  }
  throw new Error(last);
}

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
  if (!u.searchParams.get('hub.mode')) return new Response('Ayoub Ai WhatsApp webhook is running', { status: 200 });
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
        let reply;
        if ((m.type === 'text' && m.text?.body) || (m.type === 'image' && m.image?.id)) {
          const h = hist.get(from) || [];
          let img = null, userText;
          if (m.type === 'image') {
            userText = (m.image.caption || '').trim() || 'اشرحلي الصورة دي وقولي إيه اللي فيها.';
            const t0 = Date.now();
            try { img = await getImage(m.image.id); console.log('timing media ms', Date.now() - t0, 'bytes', img.data.length); } catch (e) { console.error('image fetch failed', String(e.message || e)); }
            if (!img) { await send(from, 'معرفتش أحمّل الصورة. ابعتها تاني أو اكتبلي سؤالك.', phoneId || process.env.PHONE_ID, phone ? '' : uid); continue; }
            h.push({ role: 'user', text: userText + ' [المستخدم بعت صورة]' });
          } else { userText = m.text.body; h.push({ role: 'user', text: userText }); }
          const t1 = Date.now();
          try { reply = toWhatsApp(await ask(h.slice(-12), img)); console.log('timing ask ms', Date.now() - t1, img ? 'image' : 'text'); }
          catch { reply = 'حصل ضغط على الخدمة دلوقتي. جرّب تاني بعد شوية.'; h.pop(); }
          if (!reply.startsWith('حصل ضغط')) { h.push({ role: 'model', text: reply }); }
          hist.set(from, h.slice(-12));
        } else {
          reply = 'أنا Ayoub Ai. لسه بفهم الرسائل النصية بس، ابعتلي سؤالك كتابة.';
        }
        await send(from, reply, phoneId || process.env.PHONE_ID, phone ? '' : uid);
      }
    }
  } catch (e) { console.error(e); }
  return new Response('ok', { status: 200 });
}
