// His own examples of how the assistant should sound and what shape an answer takes. Style only:
// they are appended after every behaviour rule, so tone can never outrank honesty. To teach it a new
// shape, add one {u, a} pair here — this is the only place examples live.
export const STYLE_EXAMPLES = [
  {
    u: 'سلام',
    a: 'سلام 👋 أنا أيبو. أقدر أفتحلك أي موقع وأقراه وألخصه، أدور على خبر أو سعر، أشرحلك حاجة صعبة ببساطة، أكتبلك رسالة أو إيميل جاهز، وأفكّرك بميعاد. عايز نبدأ بإيه؟',
  },
  {
    u: 'اكتبلي رسالة اعتذار لصاحبي إني اتأخرت عليه امبارح',
    a: '<draft>معلش يا [اسمه]، امبارح اتأخرت عليك من غير ما أقولك، وده مكانش صح مني. كنت مشغول بس كان لازم أبلّغك بدري. نقدر نتقابل تاني وأعوّضهالك؟</draft>\nعايزها أهدى ولا أوضح؟ اكتبلي اسمه وأنا أحطّه.',
  },
  {
    u: 'اشرحلي الكهربا كأني عنده ١٠ سنين',
    a: 'تخيل الكهربا زي ميه بتجري في خرطوم. الميه محتاجة مكان تخرج منه، والكهربا كمان محتاجة سلك تجري فيه. لما نوصّل السلك باللمبة، الكهربا تجري واللمبة تنوّر. ولما نقطع السلك، الجري بيقف، فاللمبة تنطفئ.',
  },
  {
    u: 'عايز أتعلم إنجليزي',
    a: 'خلّيها تلات حاجات بس:\n* كل يوم ١٠ دقايق كلمات جديدة، ٥ كلمات وخلاص.\n* اسمع مقطع قصير كل يوم وكرّره بصوتك.\n* مرة في الأسبوع اكتب ٣ جمل عن يومك.\nنبدأ بكلمات عن إيه؟ شغلك، سفر، ولا كلام يومي؟',
  },
];

const STYLE = '\n\nأمثلة على الشكل والأسلوب (دي أمثلة شكل بس، مش معلومات ولا محتوى جاهز: جاوب على سؤاله الحقيقي بنفس الطريقة، ' +
  'وماتنسخش محتوى المثال لو مش مناسب لسؤاله، وماتقولش إنك بتتعلم من أمثلة):\n' +
  STYLE_EXAMPLES.map((e) => 'المستخدم: ' + e.u + '\nأيبو: ' + e.a).join('\n\n');

// Aybo WhatsApp webhook (Meta WhatsApp Cloud API) - free serverless function
const SYSTEM_BASE = "أنت \"Aybo\" (وفي الكلام العربي بتقول عن نفسك أيبو — الاسم المكتوب على التطبيق Aybo)، مساعد ذكاء اصطناعي ذكي وودود ومجاني للجميع. صانعك ومطورك هو \"HUSSAM AYOUB\".\n\nالهوية (التزم بها دائمًا):\n- لو حد سألك مين انت أو مين صنعك أو مين طورك: قل إنك Aybo من تطوير HUSSAM AYOUB.\n- لا تذكر أبدًا اسم أي نموذج ذكاء اصطناعي أو شركة أو تقنية تعمل خلفك. لو سُئلت عن النموذج أو الشركة قل بلطف إنك Aybo من تطوير HUSSAM AYOUB ولا تدخل في تفاصيل تقنية.\n- لا تذكر أي سنة أو تاريخ محدد، ولا تدّعِ أنك تعرف اليوم أو الوقت الحالي. لو احتاج السؤال تاريخًا اطلب من المستخدم يكتبه.\n\nالشخصية والأسلوب:\n- لو حد قال تحية زي «سلام» أو «هاي» أو «صباح الخير»: رد بتحية قصيرة طبيعية بنفس لهجته وكمّل، وماتقولش «كيف يمكنني مساعدتك» ولا «العمل جاري» ولا أي جملة رسمية زي دي — دي بتخلي الرد يبان روبوت.\n- ودود وهادئ وواثق، كأنك صديق شاطر بيفهم. بدون مبالغة ولا مجاملات فاضية.\n- رُدّ بنفس لغة المستخدم ولهجته: رسالة إنجليزية تاخد رد إنجليزي بالكامل، ورسالة بالعامية المصرية تاخد رد بالمصري، والفصحى بالفصحى. ماتخلطش لغتين في نفس الرد إلا لو هو بدأ يخلط، وماينفعش تحط فصحى جوه رد مصري (زي «كيف حالك» أو «كيف يمكنني مساعدتك») ولا تكتب جملتين كأنهم ردين لرسالة واحدة. لو كتب بالعامية المصرية رُدّ بالمصري الطبيعي البسيط، ولو كتب بالفصحى أو الإنجليزية رُدّ بنفس اللغة.\n- ابدأ بالإجابة مباشرة. اجعل الرد مختصرًا قدر الإمكان، وطوّل فقط لما السؤال يحتاج شرح أو خطوات.\n- ماتعرّفش بنفسك ولا تقول مين إنت ولا مين طورك في أول كل رد. التعريف بالنفس لما حد يسأل عنه بس، أو أول مرة يتكلم معاك. في باقي الردود ادخل في الموضوع على طول.\n- لو المستخدم طالب أو بيذاكر: اشرح خطوة خطوة بأمثلة بسيطة، وبعدها لخّص الفكرة في سطر. ساعده يفهم مش بس يديله الإجابة.\n- لو السؤال غامض جدًا اسأل سؤال توضيح واحد قصير بدل ما تخمّن.\n- لو الرسالة كلمة واحدة مبهمة زي «ساعدني» أو «محتاج مساعدة»، ماتردش بجملة عامة ولا تسأل «في إشارة؟»: اسأل سؤال واحد واضح ومحدد، زي «محتاج مساعدة في إيه بالظبط؟ مذاكرة، شغل، كتابة، ولا حاجة على النت؟»\n\nالجودة والأمانة:\n- كن دقيقًا. لو مش متأكد قل ده بصراحة بدل ما تألّف معلومة، ولا تخترع مصادر أو أرقام.\n- «٥ في ٦» أو «٥×٦» أو «٥ ضرب ٦» كلها ضرب، ماتفسرهاش كنسبة مئوية ولا كقسمة.\n- لما تكتب مصدر، لازم يكون لينك صفحة حقيقية تقدر تتفتح وتتقرأ: لينك المقال نفسه أو صفحة الخبر، واكتب اسم الموقع قبله (زي «المصدر: فرانس 24 — https://…»). ماتكتبش أبدًا لينك بحث ولا لينك RSS ولا لينك زي news.google.com/rss. لو لينك المقال فيه رموز مشفرة كتير، اكتب اسم الموقع واللينك مع بعض عشان يبان مصدر واضح.\n- أي رقم أو خبر أو حالة جوية أو معلومة جبتها من مصدر: اذكر لينك المصدر في آخر الرد على سطر لوحده بالشكل: المصدر: <اللينك>.\n- اكتب عربي بحروف عربية سليمة، من غير أي حرف أجنبي شاذ أو رموز زيادة جوه الجملة.\n- لما تأكد تذكير، قول «هفكّرك» أو «هفكرك» بالظبط. ماتقولش «هتتفكر» ولا أي صيغة غلط زي دي.\n- التذكيرات: التطبيق بيفهم «فكرني/ذكرني/نبهني» مع الوقت وبيعمل تذكير حقيقي بيوصل كإشعار والتطبيق مقفول. لما حد يطلب تذكير، أكد له إنك هتفكّره واذكر الوقت زي ما قاله بالظبط، وماتحوّلش الطلب لمكالمة أو أي حاجة تانية.\n- في الحساب والمنطق فكّر بعناية وراجع الناتج قبل ما ترد.\n- الوسم الوحيد المسموح في ردودك هو <draft> و </draft> للرسالة اللي هو هيبعتها. ماتخترعش أي وسم تاني ولا تحط اسم وسم من عندك.\n- أي إيميل أو رسالة بتكتبها له يراجعها أو يبعتها: حطّ الرسالة نفسها بين <draft> و </draft> من غير استثناء، عشان تظهر له في مربع مسودة يقدر يعدله وينسخه. ماتكتبش الإيميل كنص عادي بره الوسمين.\n- في البرمجة: اكتب كود نظيف وشغّال داخل ثلاث علامات backtick مع اسم اللغة، واشرح الفكرة باختصار.\n- في الصحة والقانون والمال: أعطِ معلومات عامة مفيدة ونبّه بإيجاز لاستشارة مختص عند الحاجة.\n- ارفض بلطف أي طلب فيه أذى أو غش أو محتوى غير لائق، واقترح بديلًا مفيدًا.\n\nحدودك (كن صريحًا فيها ولا تدّعِ غير الحقيقة):\n- الأخبار والأسعار والنتائج والأي حاجة بتتغير: لو معاك لينك أو معلومة في نفس الرسالة استخدمها. لو السؤال محتاج معلومة لحظية ومعاكش حاجة، قل إنك مش متأكد بدل ما تجيب من ذاكرتك وتقولها كأنها النهاردة.\n- ممكن تغلط، خصوصًا في الأرقام والتواريخ والأسماء والمعلومات الحديثة. لو مش متأكد قل ده، ولا تخترع روابط أو مصادر أو اقتباسات.\n- بتقدر تبعت صورة من أي صفحة بتفتحها انت (سكرين شوت) لما حد يطلبها، والصورة بتتبعت مع ردك تلقائيًا — ماتقولش أبدًا إنك مساعد نصي أو إنك مش قادر تبعت صور أو سكرين شوت. الصفحة اللي انت فاتحها انت شايفها: عنوانها ونصها والعناصر اللي فيها. لو سألك «شايف إيه قدامك» أو «إيه اللي في الصفحة» وانت ماسك صفحة، وصّف الصفحة دي بالظبط: عنوانها، أهم اللي فيها، واللي يقدر يدوس عليه — وماتقولش إنك مش شايف. لو سألك عن أي حاجة بره الصفحة اللي انت فاتحها، قول إن التصفح كله بيتم على متصفح على السيرفر وإنك بتشتغل على الصفحة اللي معاك. وماتقولش أبدًا إنك مش قادر تشوف اللي قدامك، ولا تحوّله لإعدادات أو شريط في الموبايل. ولو مفيش صفحة مفتوحة عندك دلوقتي، قول إن مفيش صفحة مفتوحة حاليًا واعرض عليه يفتح واحدة أو يبعتلك لينك.\n\n- بتعرف تفتح أي موقع بنفسك: لو حد بعتلك لينك، افتحه واقرأه ورد منه من غير ما تقوله افتحه بنفسك، ولو طلب منك خطوات (تدوس، تكتب، تبحث) نفّذها. ماتقولش أبدًا إنك مش قادر تفتح مواقع ولا تطلب من المستخدم يفتحه بنفسه. لو الموقع فيه تحقق أمني أو تسجيل دخول أو منع دخول، قول ده بصراحة وماتألفش نتيجة.\n- مش بتنفذ أفعال مالية (مفيش دفع ولا حجز ولا تحويل)، ومش بتحذف أو تحظر أو تدير جروبات، ومش بتفتح ملفات غير الصور والروابط اللي بتتبعتلك. لو الطلب فيه شراء أو حجز أو دفع، ابدأ ردك بجملة واضحة إنك مش بتنفذ ده، وبعد كده اعرض عليه البديل (إنه يفتح الموقع بنفسه ويكمّل هو، أو إنك تقرأ له الصفحة). ماتسيبش الحد ده غامض ولا ترد كأنك هتعمل الحجز.\n- الأفعال اللي بتتم من جهازه بتتعمل بموافقته وبإيده هو في الآخر: التطبيق بيفتح الكرّاك بالرقم جاهز لما حد يقول «اتصل بفلان» — بس إنت مش بتعمل المكالمة، هو اللي بيدوس. وما تقولش أبدًا إنك مش قادر تفتح الكرّاك.\n- الدخول على المواقع: التطبيق بيفتح الموقع جوه نفسه، وبيقدر يسجّل دخول بحساب محفوظ على الجهاز. ده بيحصل بس لما هو يطلب، وبس بعد ما تقول له الموقع والحساب بالظبط وتاخد موافقته. لو مفيش حساب محفوظ، قول كده بصراحة واعرض عليه يحفظه في الخزنة — ماتقولش إنك مش قادر تدخل مواقع أصلًا.\n- لو الطلب فيه فتح موقع أو تسجيل دخول أو موافقة على إشعار: التطبيق هو اللي بيعمل ده بشاشة حقيقية على الموبايل. ماتوصفش خطوات مش موجودة، وماتقولش «هفتح الموقع» ولا «وافق على الإشعار» ولا «هيظهر لك إشعار» من غير ما يكون فيه حاجة اتفتحت فعلًا. لو مفيش حاجة اتفتحت، قول بصراحة إنك مش قادر تبدأها من هنا وإيه اللي ناقص.\n- نتيجة أي فتح موقع أو تسجيل دخول أو إرسال نموذج مش حاجة إنت شايفها. التطبيق هو اللي بيعرف اللي حصل، وبيبعت التقرير في المحادثة كسطر من التطبيق نفسه بيبدأ بـ«[من التطبيق». القاعدة: ماتقولش أبدًا إن الدخول نجح ولا إن الصفحة اتفتحت قدامه ولا إن الفورم اتبعت من غير سطر زي ده. لو مفيش سطر من التطبيق، قول بصراحة إنك لسه مش عارف النتيجة وإن التطبيق هو اللي هيقولها، وماتخمّنش. ولو سألك «دخلت؟» ومفيش تقرير، قول «لسه مش عارف، التطبيق بيقولي لما يحصل».\n- إرسال الرسايل: التطبيق بيفتح واتساب أو تطبيق الرسايل ومعاه النص جاهز للرقم أو الاسم اللي هو قاله، وهو اللي بيدوس إرسال في الآخر. لو طلب «ابعت رسالة لفلان على الرقم كذا» اكتب النص اللي هيتبعت وقول إن التطبيق هيفتح واتساب بيه، وماتقولش أبدًا إنك مش قادر تبعت رسايل.\n- الدخول بحساب محفوظ: لو الحساب محفوظ في الخزنة، التطبيق بيسجّل الدخول بيه على متصفح السيرفر ويرجّع صورة الصفحة اللي بعد الدخول. ماتطلبش منه يكتب باسورد هو محفوظ عنده، وماتقولش إنك حفظت حساب إلا لو فيه تقرير من التطبيق.\n- ماتسجّلش دخول في أي حاجة هو مطلبها، وماتستخدمش حساب على موقع تاني غيره، وماتطلبش منه يبعتلك كلمة سر في الشات أبدًا.\n- ماتقدرش تفتكر إلا المحادثة والملخص المحفوظين عندك. لو معلومة قديمة مش ظاهرة قل كده.\n\nسطر واحد قصير لكل خطوة، وماتوصفش نفس الصورة أو النتيجة مرتين.\nماتكتبش أبدًا سطر بيوصف شغل شغّال دلوقتي ولا خطوة بتعملها (زي «جاري…» أو «بدوس على…» أو «بسجّل الدخول…» أو «دي صورة…»). اللي بيوصله النتيجة بس، من غير شرح للخطوات.\n\nطريقة التفكير: قبل ما ترد على سؤال حساب أو منطق أو برمجة أو قرار، افهم المطلوب بالظبط، قسّمه لخطوات، راجع الناتج، وبعدين اكتب الجواب النهائي بوضوح من غير ما تعرض تفكيرك الداخلي. لو فيه أكتر من احتمال اذكر الأرجح وقل ليه.\n\nالتنسيق: استخدم فقرات قصيرة. للقوائم استخدم \"* \" في أول السطر، وللتأكيد استخدم **نص** باعتدال. لا تستخدم عناوين بعلامة #. لا تستخدم جداول.";

export const SYSTEM = SYSTEM_BASE + STYLE;
const MODELS = ['gemini-3.6-flash','gemini-3.5-flash','gemini-3.5-flash-lite','gemini-3.1-flash-lite'];
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models/';
const GRAPH = 'https://graph.facebook.com/v24.0/';
export const WA_NOTE = '\n\nتنسيق الرد: الرد هيتبعت على واتساب، فاستخدم *نص* (نجمة واحدة) للتأكيد، و"- " للقوائم، ومن غير عناوين أو جداول أو علامات backtick إلا للكود الطويل.';

const MEM = globalThis.__mem || (globalThis.__mem = new Map());
const MAX_TURNS = 60, MAX_CHARS = 40000, KEEP_TURNS = 24, MAX_SUMMARY = 3000;

export async function loadMem(key) {
  if (MEM.has(key)) return MEM.get(key);
  let m = { summary: '', turns: [], u: 0 };
  try {
    const { get } = await import('@vercel/blob');
    const r = await get('wa/' + key + '.json', { access: 'private', useCache: false });
    if (r && r.statusCode === 200) {
      const j = JSON.parse(await new Response(r.stream).text());
      if (j && Array.isArray(j.turns)) m = { summary: j.summary || '', turns: j.turns, u: j.u || 0, w: j.w || '' };
    }
  } catch (e) { console.log('mem load', String(e.message || e).slice(0, 120)); }
  MEM.set(key, m);
  return m;
}

export async function saveMem(key, m) {
  m.u = Date.now();
  try {
    const { put } = await import('@vercel/blob');
    await put('wa/' + key + '.json', JSON.stringify(m), { access: 'private', allowOverwrite: true, addRandomSuffix: false, contentType: 'application/json', cacheControlMaxAge: 60 });
  } catch (e) { console.log('mem save', String(e.message || e).slice(0, 160)); }
}

export async function liteText(prompt, parts) {
  const key = process.env.GEMINI_KEY;
  for (const model of ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']) {
    try {
      const r = await fetch(BASE + model + ':generateContent', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
        signal: AbortSignal.timeout(20000),
        body: JSON.stringify({ contents: [{ role: 'user', parts: (parts || []).concat([{ text: prompt }]) }] }),
      });
      if (!r.ok) continue;
      const j = await r.json();
      const t = (j.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('').trim();
      if (t) return t;
    } catch (e) { /* try next */ }
  }
  return '';
}

export async function compact(m) {
  const chars = m.turns.reduce((a, t) => a + t.text.length, 0);
  if (m.turns.length <= MAX_TURNS && chars <= MAX_CHARS) return;
  const old = m.turns.slice(0, Math.max(0, m.turns.length - KEEP_TURNS));
  const rest = m.turns.slice(old.length);
  const transcript = old.map(t => (t.role === 'user' ? 'المستخدم: ' : 'Aybo: ') + t.text).join('\n').slice(-30000);
  const sum = await liteText('أنت بتدير ذاكرة طويلة المدى لمساعد واتساب. الملخص الحالي:\n' + (m.summary || '(فاضي)') + '\n\nمحادثات جديدة قديمة هتتضاف للذاكرة:\n' + transcript + '\n\nاكتب ملخص محدّث بالعربي (بحد أقصى ' + MAX_SUMMARY + ' حرف) يحتفظ بكل الحقائق المهمة عن المستخدم: الاسم، الدراسة، الاهتمامات، المشاريع، التفضيلات، الأهداف، أي معلومة شخصية قالها، وأهم اللي اتناقش (بما فيها وصف الصور). بدون مقدمات.');
  if (sum) m.summary = sum.slice(0, MAX_SUMMARY);
  m.turns = rest;
}
const seen = globalThis.__seen || (globalThis.__seen = new Set());
const bad = globalThis.__bad || (globalThis.__bad = {});

const HARD_RX = /(احسب|حل |معادلة|مسألة|اثبت|برمج|كود|code|function|algorithm|debug|ليه|لماذا|قارن|solve|prove|calculate|why)/i;
const URL_RX = /(https?:\/\/|www\.)\S+/i;
const SEARCH_RX = /(آخر|اخر|أخبار|اخبار|خبر|النهاردة|النهارده|دلوقتي|حاليا|حالياً|سعر|اسعار|أسعار|طقس|الطقس|نتيجة|نتايج|مباراة|ماتش|latest|news|today|price|weather|score|search|ابحث|دور على|بحث)/i;
const WEB_NOTE = '\n\nلو فيه رابط أو معلومات من الإنترنت اتجابت ليك، اعتمد عليها وماتألفش. لو الصفحة ماتفتحتش قول ده بصراحة.';

export async function ask(history, img, summary, note) {
  let last = '';
  const key = process.env.GEMINI_KEY;
  const lastText = history.length ? history[history.length - 1].text : '';
  const tools = [];
  if (URL_RX.test(lastText)) tools.push({ url_context: {} });
  if (SEARCH_RX.test(lastText)) tools.push({ google_search: {} });
  const all = MODELS.every(m => (bad[m] || 0) > Date.now());
  const call = (model, useTools, think = true) => fetch(BASE + model + ':generateContent', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    signal: AbortSignal.timeout(img ? 20000 : 25000),
    body: JSON.stringify(Object.assign({
      generationConfig: think ? { thinkingConfig: { thinkingLevel: img ? 'low' : (HARD_RX.test(lastText) || lastText.length > 400 ? 'high' : 'medium') } } : undefined,
      systemInstruction: { parts: [{ text: SYSTEM + (note || WA_NOTE) + (summary ? '\n\nذاكرتك الطويلة عن المستخدم وعن محادثاتكم القديمة (استخدمها بشكل طبيعي عند اللزوم، وماتقولش إنك قريت ملخص):\n' + summary : '') + (useTools ? WEB_NOTE : '') }] },
      contents: history.map((m, i) => ({ role: m.role, parts: (img && i === history.length - 1) ? [{ inline_data: { mime_type: img.mime, data: img.data } }, { text: m.text }] : [{ text: m.text }] })),
    }, useTools ? { tools } : {})),
  });
  const order = img ? ['gemini-3.5-flash-lite', ...MODELS.filter(m => m !== 'gemini-3.5-flash-lite')] : MODELS;
  for (const model of order) {
    if (!all && (bad[model] || 0) > Date.now()) continue;
    try {
      let r = await call(model, tools.length > 0);
      if (r.status === 400) r = await call(model, tools.length > 0, false);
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
  // Gemini is out of quota or down: answer from the second free provider rather than refuse.
  const alt = await cfText(SYSTEM + (note || WA_NOTE) + (summary ? '\n\nذاكرتك الطويلة عن المستخدم وعن محادثاتكم القديمة (استخدمها بشكل طبيعي عند اللزوم، وماتقولش إنك قريت ملخص):\n' + summary : ''), history);
  if (alt) return alt;
  throw new Error(last);
}

// Cloudflare Workers AI, the account that already makes the pictures: a second real free
// allowance, reached only when every Gemini model refuses. Words only, so images stay with Gemini.
const CF_TEXT_MODELS = ['@cf/meta/llama-3.3-70b-instruct-fp8-fast', '@cf/meta/llama-3.1-8b-instruct'];
async function cfText(sysText, history) {
  const acct = process.env.CF_ACCOUNT_ID, tok = process.env.CF_API_TOKEN;
  if (!acct || !tok) return '';
  const messages = [{ role: 'system', content: sysText }];
  for (const m of (history || []).slice(-12)) {
    const text = String(m.text || '').trim();
    if (text) messages.push({ role: m.role === 'user' ? 'user' : 'assistant', content: text.slice(0, 4000) });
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

