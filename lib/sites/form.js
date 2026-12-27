// The plain form login, which most sites still are: one page with a username and a password field
// that posts back to the same place and answers with a cookie. This adapter reads the form the way a
// person would — the fields the page actually has — and keeps only the cookies, never the password.

const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125 Mobile Safari/537.36';

/** The fields a form page offers, so the login posts what the page asks for and nothing invented. */
export function fieldsOf(html) {
  const out = { user: '', pass: '', submit: '', action: '' };
  const form = /<form\b[^>]*>/i.exec(String(html || ''));
  if (form) {
    const a = /action\s*=\s*["']([^"']*)["']/i.exec(form[0]);
    if (a) out.action = a[1];
  }
  const inputs = String(html || '').match(/<input\b[^>]*>/gi) || [];
  for (const tag of inputs) {
    const name = /name\s*=\s*["']([^"']+)["']/i.exec(tag);
    if (!name) continue;
    const type = (/type\s*=\s*["']([^"']+)["']/i.exec(tag) || [, 'text'])[1].toLowerCase();
    if (type === 'password' && !out.pass) out.pass = name[1];
    else if ((type === 'text' || type === 'email' || type === 'tel') && !out.user) out.user = name[1];
    else if (type === 'submit' && !out.submit) out.submit = name[1];
  }
  return out;
}

/** Did this page come back signed in? Three things, the same three the browser path uses. */
export function signedIn(html) {
  const body = String(html || '');
  const hasPass = /<input\b[^>]*type\s*=\s*["']password["']/i.test(body);
  const authed = /(sign ?out|log ?out|تسجيل الخروج|my account|حسابي|dashboard|profile)/i.test(body);
  if (hasPass) return { ok: false, why: 'password field' };
  if (!authed) return { ok: false, why: 'no authenticated control' };
  return { ok: true, why: 'page shows a signed-in account' };
}

/** The cookie jar as one header value, from a response's set-cookie lines. */
export function jarFrom(setCookies, jar) {
  const out = Object.assign({}, jar || {});
  for (const line of setCookies || []) {
    const first = String(line).split(';')[0];
    const i = first.indexOf('=');
    if (i <= 0) continue;
    const name = first.slice(0, i).trim();
    const value = first.slice(i + 1).trim();
    if (!name) continue;
    if (/max-age\s*=\s*0/i.test(String(line))) delete out[name];
    else out[name] = value;
  }
  return out;
}

export function cookieHeader(jar) {
  return Object.keys(jar || {}).map((k) => k + '=' + jar[k]).join('; ');
}

export const adapter = {
  name: 'form',
  // Any site can use this one: it is the plain form, not a site's private API.
  hosts: ['*'],
  fieldsOf,
  signedIn,
  jarFrom,
  cookieHeader,
};
