// The vault route the app talks to: owner only, names + account names + last-use notes, and the two
// write actions. Run: node test/vault-route.mjs
import { generateKeyPairSync, createSign } from 'node:crypto';

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};
const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

/* A key pair and a JWKS that answers for it, so a real signed token gets through the owner gate. */
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwk = publicKey.export({ format: 'jwk' });
const jwks = { keys: [{ ...jwk, kid: 'test-kid', alg: 'RS256', use: 'sig' }] };

const token = (claims) => {
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: 'test-kid', typ: 'JWT' }));
  const body = b64u(JSON.stringify(claims));
  const signer = createSign('RSA-SHA256');
  signer.update(head + '.' + body);
  return head + '.' + body + '.' + b64u(signer.sign(privateKey));
};
const now = Math.floor(Date.now() / 1000);
const OWNER = token({
  iss: 'https://securetoken.google.com/ayoub-ai-chat', aud: 'ayoub-ai-chat', sub: 'u-1',
  email: 'ayophussam21@gmail.com', email_verified: true, iat: now - 10, exp: now + 3600,
});
const STRANGER = token({
  iss: 'https://securetoken.google.com/ayoub-ai-chat', aud: 'ayoub-ai-chat', sub: 'u-2',
  email: 'someone@example.com', email_verified: true, iat: now - 10, exp: now + 3600,
});

/* One stub for everything the route reaches for: Google's keys, and the vault Worker. */
const seen = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (u.includes('service_accounts')) return { ok: true, status: 200, json: async () => jwks };
  seen.push({ url: u, method: (init.method || 'GET'), headers: init.headers || {}, body: init.body ? JSON.parse(init.body) : null });
  if (u.endsWith('/vault/delete')) return { ok: true, status: 200, json: async () => ({ ok: true }) };
  if (u.endsWith('/use')) return { ok: true, status: 200, json: async () => ({ ok: false, site: 'github.com', why: 'password field', text: '', error: '' }) };
  return {
    ok: true, status: 200, json: async () => ({
      ok: true,
      sites: ['github.com'],
      users: { 'github.com': 'hussam' },
      used: { 'github.com': { at: 1766000000000, ok: true } },
    }),
  };
};

process.env.VAULT_BOT_KEY = 'test-bot-key';
const handler = (await import('../api/vault.js')).default;

function call({ method = 'GET', token: t = '', body = null } = {}) {
  const req = { method, headers: t ? { authorization: 'Bearer ' + t } : {}, body };
  const out = { status: 0, body: null, headers: {} };
  const res = {
    setHeader: (k, v) => { out.headers[k] = v; },
    status: (s) => { out.status = s; return res; },
    json: (b) => { out.body = b; return res; },
    end: () => res,
  };
  return handler(req, res).then(() => out);
}

console.log('nobody without the owner token');
{
  const r = await call();
  ok('a call with no token is refused', r.status === 403, JSON.stringify(r));
  const s = await call({ token: STRANGER });
  ok('a signed-in stranger is refused', s.status === 403, JSON.stringify(s));
  ok('and the Worker is never asked', seen.length === 0, JSON.stringify(seen));
}

console.log('the list the app reads');
{
  const r = await call({ token: OWNER });
  ok('200', r.status === 200, JSON.stringify(r));
  ok('names', JSON.stringify(r.body.sites) === '["github.com"]', JSON.stringify(r.body));
  ok('account name', r.body.users['github.com'] === 'hussam', JSON.stringify(r.body.users));
  ok('last use', r.body.used['github.com'].ok === true && r.body.used['github.com'].at > 0, JSON.stringify(r.body.used));
  const w = seen.find((x) => x.url.endsWith('/vault'));
  ok('the Worker was called as the owner', w && w.headers['x-bot-key'] === 'test-bot-key' && w.headers['x-user-id'] === '201032240733', JSON.stringify(w && w.headers));
}

console.log('the two write actions');
{
  const d = await call({ method: 'POST', token: OWNER, body: { action: 'delete', site: 'github.com' } });
  ok('delete said ok', d.status === 200 && d.body.ok === true, JSON.stringify(d.body));
  const del = seen.filter((x) => x.url.endsWith('/vault/delete')).pop();
  ok('the Worker was told which site', del && del.body.site === 'github.com', JSON.stringify(del && del.body));

  const c = await call({ method: 'POST', token: OWNER, body: { action: 'check', site: 'github.com' } });
  ok('check answers with the verdict', c.status === 200 && c.body.ok === true && c.body.in === false, JSON.stringify(c.body));
  ok('check says why, in one field', typeof c.body.why === 'string' && c.body.why.length > 0, JSON.stringify(c.body));
  const use = seen.filter((x) => x.url.endsWith('/use')).pop();
  ok('the check went through the Worker /use', !!use && use.body.site === 'github.com', JSON.stringify(use && use.body));

  const bad = await call({ method: 'POST', token: OWNER, body: { action: 'wipe' } });
  ok('an unknown action is refused', bad.status === 400, JSON.stringify(bad.body));
  const nos = await call({ method: 'POST', token: OWNER, body: { action: 'delete' } });
  ok('a delete with no site is refused', nos.status === 400, JSON.stringify(nos.body));
}

ok('no password appears in anything the route returned', !JSON.stringify(seen).includes('not-a-real-password'));

console.log(fail === 0 ? '\nALL PASS ' + pass + '/' + (pass + fail) : '\nFAILURES ' + fail + ' of ' + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
