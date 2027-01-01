// Obscura: a headless browser that speaks Chrome's protocol, running on its own free host. It is tried
// first because it opens a page in about a fifth of a second; Cloudflare stays behind it as the path that
// already worked. Nothing here can break a render: every failure is a reason, and the caller falls back.
//
// The token lives in the environment only. It is never returned, never logged, and any text that could
// carry it is passed through redact() before it leaves this file.
const HOST = () => String(process.env.OBSCURA_CDP_HOST || '').trim();
const TOKEN = () => String(process.env.OBSCURA_CDP_TOKEN || '').trim();

/** Configured means both halves are there: a host and the token that opens it. */
export function available() {
  return Boolean(HOST() && TOKEN());
}

/** Anything that could carry the token, with the token taken out. */
export function redact(v) {
  const s = String(v == null ? '' : v);
  const t = TOKEN();
  return t ? s.split(t).join('[redacted]') : s;
}

/** The steps that read one page the same way the Cloudflare path does. */
export function stepsFor(url) {
  return [
    { type: 'goto', url: String(url) },
    { type: 'title' },
    { type: 'text' },
    { type: 'screenshot' },
  ];
}

let cached = null;

/** puppeteer-core is loaded only when it is really used, so a missing module is a fallback, not a crash. */
async function puppeteer() {
  if (cached) return cached;
  const mod = await import('puppeteer-core');
  cached = mod && mod.default && mod.default.connect ? mod.default : mod;
  return cached;
}

/** One browser, one page, the steps in order. Throws; browse() is what turns that into a fallback. */
export async function runOnObscura(steps, opts = {}) {
  const timeoutMs = opts.timeoutMs || 25000;
  const pptr = await puppeteer();
  const browser = await pptr.connect({
    browserWSEndpoint: 'wss://' + HOST() + '/devtools/browser',
    headers: { Authorization: 'Bearer ' + TOKEN() },
    protocolTimeout: timeoutMs,
  });
  const out = { engine: 'obscura', steps: [] };
  try {
    const page = await browser.newPage();
    if (page.setViewport) await page.setViewport(opts.viewport || { width: 1280, height: 900 });
    for (const s of steps) {
      const t0 = Date.now();
      if (s.type === 'goto') {
        await page.goto(s.url, { waitUntil: s.waitUntil || 'load', timeout: s.timeoutMs || timeoutMs });
        out.steps.push({ step: 'goto', url: page.url(), ms: Date.now() - t0 });
      } else if (s.type === 'title') {
        out.title = await page.title();
      } else if (s.type === 'text') {
        out.text = String(await page.evaluate(() => (document.body ? document.body.innerText : ''))).slice(0, 8000);
      } else if (s.type === 'eval') {
        out.result = await page.evaluate(s.script);
      } else if (s.type === 'click') {
        await page.click(s.selector);
        out.steps.push({ step: 'click', selector: s.selector, ms: Date.now() - t0 });
      } else if (s.type === 'type') {
        await page.type(s.selector, s.text, { delay: s.delay || 15 });
        out.steps.push({ step: 'type', selector: s.selector });
      } else if (s.type === 'key') {
        await page.keyboard.press(s.key);
      } else if (s.type === 'wait') {
        await new Promise((r) => setTimeout(r, s.ms || 500));
      } else if (s.type === 'waitFor') {
        await page.waitForSelector(s.selector, { timeout: s.timeoutMs || 10000 });
      } else if (s.type === 'screenshot') {
        out.screenshot = (await page.screenshot({ type: 'png' })).toString('base64');
      } else {
        throw new Error('unknown step: ' + s.type);
      }
    }
    out.url = page.url();
    return out;
  } finally {
    try { await browser.disconnect(); } catch (e) { /* the browser is not ours to close */ }
  }
}

/**
 * Obscura first, the fallback second, and the answer always says which one ran. When Obscura is not
 * configured at all the fallback is used with the reason `obscura_not_configured`, so an install without
 * the environment variables behaves exactly as it did before.
 */
export async function browse(steps, fallback, opts = {}) {
  const started = Date.now();
  const canFallBack = typeof fallback === 'function';
  if (!available()) {
    if (!canFallBack) return { engine: 'none', ok: false, error: 'obscura_not_configured', fallback_used: false, ms: Date.now() - started };
    return { ...((await fallback()) || {}), fallback_used: true, fallback_reason: 'obscura_not_configured', ms: Date.now() - started };
  }
  try {
    const r = await runOnObscura(steps, opts);
    return { ...r, ok: true, fallback_used: false, ms: Date.now() - started };
  } catch (err) {
    const reason = redact(err && err.message ? err.message : err).slice(0, 200);
    if (typeof opts.onFallback === 'function') { try { opts.onFallback(reason); } catch (e) { } }
    if (!canFallBack) return { engine: 'none', ok: false, error: reason, fallback_used: false, ms: Date.now() - started };
    return { ...((await fallback()) || {}), fallback_used: true, fallback_reason: reason, ms: Date.now() - started };
  }
}

/** Is it reachable right now, and does it answer with the page it should? Never carries the token. */
export async function probe() {
  if (!available()) return { ok: false, configured: false };
  const t0 = Date.now();
  try {
    const r = await runOnObscura([{ type: 'goto', url: 'https://example.com' }, { type: 'title' }], { timeoutMs: 15000 });
    return { ok: r.title === 'Example Domain', configured: true, ms: Date.now() - t0, title: r.title };
  } catch (err) {
    return { ok: false, configured: true, ms: Date.now() - t0, error: redact(err && err.message).slice(0, 160) };
  }
}
