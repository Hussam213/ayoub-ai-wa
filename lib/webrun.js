import * as obscura from './obscura.js';
// M1 of the agent browser: one read-only render of a public page that is explicitly allowed.
//
// This file can do exactly one thing to the world: open an allowlisted page in Cloudflare
// Browser Run and read it back as text plus a screenshot. There are no clicks, no typing, no
// sign-ins, no form posts and no writes. The Playwright code below is ours and fixed; the only
// value that ever enters it is the page address, and it enters as a JSON string, never as code.
//
// Boundaries are checked twice: before the browser is asked for anything (so a refused address
// costs zero browser time), and again on the address the browser actually ended on, because a
// redirect is the obvious way out of an allowlist.

// What may be opened. It used to be three test sites, which meant the assistant could read almost
// nothing. The rule now is "the public web, and only the public web": https, no credentials in the
// address, no private or internal destination, no odd port, and a short list of addresses that must
// never be touched. It stays read-only, so a page can be read but nothing on it can be acted on.
const NEVER = [
  'metadata.google.internal',
  'metadata.goog',
  'instance-data',
  'kubernetes.default',
];

/** True for an address literal that points inside a network rather than out at the web. */
function isPrivateAddress(host) {
  const h = String(host || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (h === '::1' || h === '::' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe[89ab][0-9a-f]:/.test(h)) return true;
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(h);
  const v4 = mapped ? mapped[1] : h;
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(v4);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;          // link-local, including cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
  if (a === 198 && (b === 18 || b === 19)) return true;
  if (a >= 224) return true;                         // multicast and reserved
  return false;
}

/** The host of an address, lowercased, without a leading www. */
export function hostOf(u) {
  return String(u || '')
    .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .replace(/^[^@]*@/, '')
    .replace(/:\d+$/, '')
    .toLowerCase()
    .replace(/^www\./, '');
}

function isIp(host) {
  return /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.indexOf(':') >= 0 || /^\[/.test(host);
}

/**
 * True only for a public https address. Everything that could point at a network instead of the web is
 * refused before a browser is asked for anything: credentials in the address, a private or loopback
 * literal, a name that is plainly internal, a port that is not 80/443, or a host on the never list.
 */
export function allowed(url) {
  const s = String(url || '').trim();
  if (!s || s.length > 2000) return false;
  if (!/^https:\/\//i.test(s)) return false;
  // No embedded credentials: nothing in this path handles a credential, so nothing is handed to a site.
  if (String(s.split('/')[2] || '').indexOf('@') >= 0) return false;
  const host = hostOf(s);
  if (!host) return false;
  if (isIp(host) && isPrivateAddress(host)) return false;
  if (/(^|\.)(localhost|local|internal|lan|home|home\.arpa|intranet|corp|test|invalid)$/.test(host)) return false;
  if (NEVER.some((d) => host === d || host.endsWith('.' + d))) return false;
  let port = '';
  try { port = String(new URL(s).port || ''); } catch (e) { return false; }
  if (port && port !== '80' && port !== '443') return false;
  return true;
}

/** The first allowlisted address in what he said, or "". Nothing else is ever a target. */
export function targetIn(text) {
  const s = String(text || '');
  const urls = s.match(/https?:\/\/[^\s"'<>()]+/gi) || [];
  for (const u of urls) if (allowed(u)) return u;
  const bare = s.match(/\b((?:[a-z0-9-]+\.)+(?:com|org|net|io|education|dev))(\/[^\s"'<>()]*)?/gi) || [];
  for (const b of bare) {
    const u = 'https://' + b.replace(/^https?:\/\//i, '');
    if (allowed(u)) return u;
  }
  return '';
}

/** The fixed script. Navigation, a settle, then text and one screenshot. Nothing else. */
function pageCode(url) {
  return 'async ({ page }) => {\n'
    + '  const out = { title: "", url: "", text: "", shot: "" };\n'
    + '  await page.goto(' + JSON.stringify(url) + ', { waitUntil: "domcontentloaded", timeout: 25000 });\n'
    + '  await page.waitForTimeout(1500);\n'
    + '  out.url = page.url();\n'
    + '  try { out.title = await page.title(); } catch (e) {}\n'
    + '  try { out.text = (await page.innerText("body")).slice(0, 4000); } catch (e) { out.text = ""; }\n'
    + '  try { const b = await page.screenshot({ type: "jpeg", quality: 60 }); out.shot = b ? b.toString("base64") : ""; } catch (e) { out.shot = ""; }\n'
    + '  return out;\n'
    + '}';
}

function sessionIdOf(headers) {
  let sid = '';
  try {
    headers.forEach((v, k) => {
      if (!sid && /session/i.test(String(k)) && String(v).length > 8) sid = String(v).trim();
    });
  } catch (e) { }
  return sid;
}

/**
 * Opens one allowlisted page and reads it. Obscura goes first because it answers in a fraction of the
 * time; Cloudflare is the path that already worked and takes over on any failure. The answer says which
 * one ran, and never carries a token.
 */
export async function render(url) {
  if (!allowed(url)) return { ok: false, error: 'not-allowed', ms: 0, sessionId: '', engine: 'none' };
  const started = Date.now();
  const r = await obscura.browse(obscura.stepsFor(url), () => cloudflareRender(url), { timeoutMs: 25000 });
  const engine = r.engine === 'obscura' && !r.fallback_used ? 'obscura' : 'cloudflare';
  const out = {
    ok: engine === 'obscura' ? true : !!r.ok,
    url: String(r.url || url),
    title: String(r.title || '').slice(0, 200),
    text: String(r.text || '').slice(0, 4000),
    shot: String(engine === 'obscura' ? (r.screenshot || '') : (r.shot || '')),
    ms: Number(r.ms || 0) || (Date.now() - started),
    sessionId: String(r.sessionId || ''),
    engine,
  };
  if (r.fallback_used) out.fallback_reason = String(r.fallback_reason || '');
  if (!out.ok && r.error) out.error = String(r.error).slice(0, 200);
  if (engine === 'obscura' && r.url && !allowed(String(r.url))) {
    return { ok: false, error: 'redirect-off-list', ms: out.ms, sessionId: '', engine, url: String(r.url) };
  }
  return out;
}

/** The Cloudflare path, unchanged: one allowlisted page, read, then closed. */
async function cloudflareRender(url) {
  const token = String(process.env.BROWSER_RUN_TOKEN || '');
  const acct = String(process.env.CF_ACCOUNT_ID || 'a7f23fedabf83e411cdb2d0c9f232c43');
  if (!token) return { ok: false, error: 'no-token', ms: 0, sessionId: '' };
  if (!allowed(url)) return { ok: false, error: 'not-allowed', ms: 0, sessionId: '' };

  const base = 'https://api.cloudflare.com/client/v4/accounts/' + acct;
  let sid = '';
  let ms = 0;
  try {
    const r = await fetch(base + '/browser-rendering/script?keep_alive=10000', {
      method: 'POST',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify({ code: pageCode(url), library: 'playwright', timeout: 45000 }),
      signal: AbortSignal.timeout(60000),
    });
    ms = Number(r.headers.get('x-browser-ms-used') || 0) || 0;
    sid = sessionIdOf(r.headers);
    const j = await r.json().catch(() => null);
    const out = (j && j.result) || null;
    if (!r.ok || !j || j.success === false || !out) {
      const why = (j && (j.errors && j.errors[0] && j.errors[0].message)) || ('http ' + r.status);
      return { ok: false, error: String(why).slice(0, 200), ms, sessionId: sid };
    }
    // Where it actually ended up. A redirect off the list is a refusal, not a page.
    const final = String(out.url || '');
    if (final && !allowed(final)) {
      return { ok: false, error: 'redirect-off-list', ms, sessionId: sid, url: final };
    }
    return {
      ok: true,
      url: final || url,
      title: String(out.title || '').slice(0, 200),
      text: String(out.text || '').slice(0, 4000),
      shot: String(out.shot || ''),
      ms,
      sessionId: sid,
    };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e).slice(0, 200), ms, sessionId: sid };
  } finally {
    // The session is not kept: one render, then close, so idle time never eats the daily seconds.
    if (sid) {
      try {
        await fetch(base + '/devtools/browser/' + encodeURIComponent(sid), {
          method: 'DELETE',
          headers: { authorization: 'Bearer ' + token },
          signal: AbortSignal.timeout(8000),
        });
      } catch (e) { }
    }
  }
}
