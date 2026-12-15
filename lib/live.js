// Current facts, free and keyless, from sources that answer a server without a key:
//   * exchange rates  - api.frankfurter.dev (European Central Bank data, daily)
//   * weather         - open-meteo.com (geocoding + forecast)
//   * news            - Google News RSS (search across Arabic and English news)
//   * background      - Wikipedia REST summary
//
// The point is that an answer about "today" comes from a source fetched now, with the link, not
// from what a model remembers. Every function returns the source it used, and nothing here is
// called unless the question actually needs it.

const UA = 'Aybo/1.0 (personal assistant; +https://hussam213.github.io/ayoub-ai/)';

async function jget(url, ms) {
  const r = await fetch(url, { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(ms || 9000) });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return await r.json();
}

const CUR = {
  'دولار': 'USD', 'dollar': 'USD', 'usd': 'USD',
  'يورو': 'EUR', 'euro': 'EUR', 'eur': 'EUR',
  'جنيه': 'EGP', 'جنيه مصري': 'EGP', 'egp': 'EGP', 'pound': 'EGP',
  'ريال': 'SAR', 'sar': 'SAR', 'درهم': 'AED', 'aed': 'AED',
  'دينار': 'KWD', 'kwd': 'KWD', 'ريال سعودي': 'SAR',
};

/** Exchange rates, with the date they are for. */
export async function fx(base, symbols) {
  // open.er-api.com covers the Egyptian pound and needs no key; the ECB feed is the fallback.
  try {
    const b = base || 'USD';
    const j = await jget('https://open.er-api.com/v6/latest/' + encodeURIComponent(b));
    if (j && j.rates) {
      const pick = (symbols && symbols.length ? symbols : Object.keys(j.rates)).filter((s) => j.rates[s]);
      return {
        source: 'https://open.er-api.com/v6/latest/' + b,
        date: String(j.time_last_update_utc || '').slice(0, 16),
        base: b,
        rates: Object.fromEntries(pick.map((s) => [s, j.rates[s]])),
      };
    }
  } catch (e) { }
  try {
    const q = 'base=' + encodeURIComponent(base || 'USD');
    const j = await jget('https://api.frankfurter.dev/v1/latest?' + q);
    if (!j || !j.rates) return null;
    return {
      source: 'https://api.frankfurter.dev/v1/latest?' + q,
      date: j.date,
      base: j.base,
      rates: symbols && symbols.length ? Object.fromEntries(symbols.filter((s) => j.rates[s]).map((s) => [s, j.rates[s]])) : j.rates,
    };
  } catch (e) { return null; }
}

/** Weather now, for a city name in Arabic or English. */
export async function weather(city) {
  try {
    const g = await jget('https://geocoding-api.open-meteo.com/v1/search?count=1&language=ar&name=' + encodeURIComponent(city || 'Cairo'));
    const hit = g && g.results && g.results[0];
    if (!hit) return null;
    const url = 'https://api.open-meteo.com/v1/forecast?latitude=' + hit.latitude + '&longitude=' + hit.longitude +
      '&current=temperature_2m,relative_humidity_2m,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto&forecast_days=1';
    const w = await jget(url);
    if (!w || !w.current) return null;
    return {
      source: 'https://open-meteo.com/',
      place: hit.name + (hit.country_code ? ' (' + hit.country_code + ')' : ''),
      temp: w.current.temperature_2m,
      humidity: w.current.relative_humidity_2m,
      wind: w.current.wind_speed_10m,
      max: w.daily && w.daily.temperature_2m_max ? w.daily.temperature_2m_max[0] : null,
      min: w.daily && w.daily.temperature_2m_min ? w.daily.temperature_2m_min[0] : null,
    };
  } catch (e) { return null; }
}

function xmlPick(block, tag) {
  const m = new RegExp('<' + tag + '[^>]*>([\\s\\S]*?)</' + tag + '>').exec(block);
  if (!m) return '';
  return m[1].replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
}

/** The publisher's own address, hidden inside Bing's click link. */
function directFromBing(link) {
  try {
    const m = /[?&]url=([^&]+)/.exec(String(link || ''));
    if (m) return decodeURIComponent(m[1].replace(/&amp;/g, '&'));
  } catch (e) {}
  return '';
}
function hostOf(u) {
  try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
}

/** Headlines for a query, newest first, each with a link a person can open and read.
 *  A feed address is not a source: Google's search feed only gives its own encoded query, so the
 *  publisher links come from Bing's feed (which carries them) and Google is only a fallback. */
export async function news(query, lang) {
  const q = query || (lang === 'en' ? 'world news' : 'أخبار مصر');
  try {
    // Bing answers a mobile user agent with no items at all, so this one call asks as a desktop.
    const r = await fetch('https://www.bing.com/news/search?q=' + encodeURIComponent(q) + '&format=RSS&setlang=' + (lang === 'en' ? 'en' : 'ar'),
      { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' }, signal: AbortSignal.timeout(9000) });
    if (r.ok) {
      const xml = await r.text();
      const items = xml.split('<item>').slice(1, 7).map((b) => {
        const direct = directFromBing(xmlPick(b, 'link'));
        return { title: xmlPick(b, 'title'), link: direct, date: xmlPick(b, 'pubDate'), source: hostOf(direct) };
      }).filter((x) => x.title && /^https?:/.test(x.link));
      // A link with no encoded characters in it reads as a source at a glance, so those come first.
      items.sort((a, b) => (a.link.includes('%') ? 1 : 0) - (b.link.includes('%') ? 1 : 0));
      if (items.length) return { source: items[0].link, items };
    }
  } catch (e) { console.log('news bing', String(e.message || e).slice(0, 80)); }
  // Two Arabic news feeds that carry the publisher's own article links, used when a search
  // engine gives us nothing usable. A feed address is never cited; only the article links are.
  try {
    const FEEDS = lang === 'en'
      ? ['https://feeds.bbci.co.uk/news/world/rss.xml']
      : ['https://www.aljazeera.net/aljazeerarss/a7c186be-1baa-4bd4-9d80-a84db769f779/41e8b2ba-0b4b-4a24-a5a1-0f3e4b1e2e15', 'https://feeds.bbci.co.uk/arabic/rss.xml'];
    const got = [];
    for (const f of FEEDS) {
      try {
        const fr = await fetch(f, { headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36' }, signal: AbortSignal.timeout(8000) });
        if (!fr.ok) continue;
        const fx = await fr.text();
        for (const b of fx.split('<item>').slice(1, 7)) {
          const link = xmlPick(b, 'link');
          const title = xmlPick(b, 'title');
          if (title && /^https?:/.test(link)) got.push({ title, link, date: xmlPick(b, 'pubDate'), source: hostOf(link) });
        }
      } catch (e) {}
      if (got.length >= 6) break;
    }
    if (got.length) return { source: got[0].link, items: got.slice(0, 6) };
  } catch (e) {}
  try {
    const hl = lang === 'en' ? 'en-US&gl=US&ceid=US:en' : 'ar&gl=EG&ceid=EG:ar';
    const r = await fetch('https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=' + hl,
      { headers: { 'user-agent': UA }, signal: AbortSignal.timeout(9000) });
    if (!r.ok) return null;
    const xml = await r.text();
    const items = xml.split('<item>').slice(1, 7).map((b) => ({
      title: xmlPick(b, 'title'),
      link: xmlPick(b, 'link'),
      date: xmlPick(b, 'pubDate'),
      source: xmlPick(b, 'source'),
    })).filter((x) => x.title && x.link);
    if (!items.length) return null;
    return { source: items[0].link, items };
  } catch (e) { return null; }
}

/** A short factual background from Wikipedia. */
export async function wiki(query, lang) {
  try {
    const host = lang === 'en' ? 'en.wikipedia.org' : 'ar.wikipedia.org';
    const j = await jget('https://' + host + '/api/rest_v1/page/summary/' + encodeURIComponent(query));
    if (!j || !j.extract) return null;
    return { source: (j.content_urls && j.content_urls.desktop && j.content_urls.desktop.page) || ('https://' + host + '/wiki/' + encodeURIComponent(query)), extract: j.extract };
  } catch (e) { return null; }
}

const RX = {
  price: /(سعر|أسعار|اسعار|بكام|كام دلوقتي|price|rate|exchange)/i,
  weather: /(طقس|الجو|حرارة|مطرة|weather|temperature|forecast)/i,
  news: /(أخبار|اخبار|آخر|اخر|النهاردة|النهارده|news|latest|headlines)/i,
  fxWord: /(دولار|يورو|جنيه|ريال|درهم|دينار|dollar|euro|pound|usd|eur|egp|sar|aed)/i,
};

/**
 * What the question needs fetched, if anything. Returns { block, sources } where block is a short
 * plain-text set of facts the model must use instead of memory.
 */
export async function liveContext(text, lang) {
  const t = String(text || '');
  const out = { block: '', sources: [] };
  const add = (s) => { if (s && !out.sources.includes(s)) out.sources.push(s); };

  if (RX.weather.test(t)) {
    const city = (/(?:في|فى|ب|in)\s+([\u0600-\u06FFa-zA-Z ]{2,24})/.exec(t) || [])[1] || 'Cairo';
    const w = await weather(city.trim());
    if (w) {
      out.block += '\n[طقس ' + w.place + ' الآن] ' + w.temp + '°م، رطوبة ' + w.humidity + '٪، ريح ' + w.wind + ' كم/س، والعظمى النهاردة ' + w.max + ' والصغرى ' + w.min + '. المصدر: ' + w.source;
      add(w.source);
    }
  }

  if (RX.price.test(t) && (RX.fxWord.test(t) || /سعر|rate/i.test(t))) {
    const base = /(دولار|dollar|usd)/i.test(t) ? 'USD' : /(يورو|euro|eur)/i.test(t) ? 'EUR' : /(ريال|sar)/i.test(t) ? 'SAR' : 'USD';
    const f = await fx(base, ['EGP', 'USD', 'EUR', 'SAR', 'AED']);
    if (f) {
      const parts = Object.entries(f.rates).map(([k, v]) => k + '=' + v).join('، ');
      out.block += '\n[أسعار الصرف بتاريخ ' + f.date + ' من البنك المركزي الأوروبي، أساس ' + f.base + '] ' + parts + '. المصدر: ' + f.source;
      add(f.source);
    }
  }

  if (RX.news.test(t) && !RX.price.test(t)) {
    const q = t.replace(/^(ايه|إيه|قولي|قول لي|what|whats|what's)\s+/i, '').slice(0, 80);
    const n = await news(q, lang === 'en' ? 'en' : 'ar');
    if (n) {
      out.block += '\n[عناوين الأخبار دلوقتي، وكل عنوان معاه اسم الموقع ولينك مقاله]\n' + n.items.map((x) => '- ' + x.title + ' — الموقع: ' + (x.source || '') + ' — ' + x.link).join('\n') +
        '\n(المصدر اللي تكتبه لازم يكون لينك المقال نفسه زي اللي فوق — ماتكتبش لينك بحث ولا لينك RSS ولا لينك فيه رموز زي %).';
      for (const x of n.items.slice(0, 3)) add(x.link);
    }
  }

  if (out.block) {
    out.block = '\n\nمعلومات حالية اتجابت دلوقتي من الإنترنت (استخدمها هي، واذكر المصدر والرابط اللي تحت، وماتقولش إنك مش عارف):' + out.block;
  }
  return out;
}
