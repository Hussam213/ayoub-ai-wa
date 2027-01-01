// The password never reaches the model, the server's own logs, or any request the server makes.
// Run: node test/password-never-leaves.mjs
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' — ' + String(x).slice(0, 200) : '')); } };

const SENTINEL = 'Zx9-sentinel-pw-7712';   // exists nowhere but the vault worker's own storage

process.env.VAULT_BOT_KEY = process.env.VAULT_BOT_KEY || 'test-bot-key';
process.env.VAULT_URL = 'https://vault.test';

const sent = [];
const logs = [];
const realLog = console.log;
console.log = (...a) => { logs.push(a.map(String).join(' ')); };

globalThis.fetch = async (url, opts = {}) => {
  const u = String(url && url.url ? url.url : url);
  const body = opts && opts.body ? String(opts.body) : '';
  sent.push({ url: u, body });
  const json = (o) => ({ ok: true, status: 200, json: async () => o, text: async () => JSON.stringify(o) });
  if (u.startsWith('https://vault.test/vault')) return json({ ok: true, sites: [{ site: 'example.com', user: 'hussam' }], used: {} });
  if (u.startsWith('https://vault.test/use')) return json({ ok: true, url: 'https://example.com/home', text: 'Welcome back. <input type="password" value="' + SENTINEL + '">', title: 'Home' });
  if (/openai|anthropic|openrouter|generativelanguage/.test(u)) return json({ choices: [{ message: { content: 'دخلت على example.com.' } }], content: [{ text: 'دخلت على example.com.' }] });
  if (u.startsWith('https://api.firecrawl.dev')) return json({ ok: true, data: { markdown: 'Example Domain', metadata: { title: 'Example Domain' } }, markdown: 'Example Domain', metadata: { title: 'Example Domain' } });
  return json({ ok: true, success: true, url: u, title: 'Example Domain', markdown: 'Example Domain', text: 'Example Domain',
    data: { markdown: 'Example Domain', metadata: { title: 'Example Domain' } } });
};

const web = await import('../lib/web.js');

const out = await web.webTask('سجل دخول على https://example.com بحسابي', { id: '201032240733', token: 't' });
console.log = realLog;

console.log('what the server actually sent while signing in with a saved account');
ok('a saved account was used (the vault /use was called)', sent.some((s) => s.url.startsWith('https://vault.test/use')), JSON.stringify(sent.map((s) => s.url)));
ok('the /use request names the site and the address only', (() => {
  const u = sent.find((s) => s.url.startsWith('https://vault.test/use'));
  if (!u) return false;
  const j = JSON.parse(u.body || '{}');
  return Object.keys(j).sort().join(',') === 'site,url' && !/pass|secret|token/i.test(u.body);
})(), (sent.find((s) => s.url.startsWith('https://vault.test/use')) || {}).body);

console.log('the password is nowhere in what left the server');
ok('no outbound request body carries a password field', !sent.some((s) => /"(password|pass|secret|cvv|pin)"\s*:/i.test(s.body)));
ok('no outbound request body contains the sentinel', !sent.some((s) => s.body.includes(SENTINEL)), sent.filter((s) => s.body.includes(SENTINEL)).map((s) => s.url).join(','));
ok('the model prompt contains no password field and no sentinel', (() => {
  const model = sent.filter((s) => /openai|anthropic|openrouter|generativelanguage/.test(s.url));
  return model.length > 0 && !model.some((s) => s.body.includes(SENTINEL) || /"(password|pass)"\s*:/i.test(s.body));
})(), sent.filter((s) => /openai|anthropic|openrouter|generativelanguage/.test(s.url)).map((s) => s.body.slice(0, 120)).join(' | '));

console.log('and nothing about it was printed to the server log');
ok('no log line contains the sentinel', !logs.some((l) => l.includes(SENTINEL)), logs.filter((l) => l.includes(SENTINEL)).join(' | '));
ok('no log line mentions a password at all', !logs.some((l) => /password|passwd|باسورد|كلمة السر/i.test(l)), logs.filter((l) => /password|passwd|باسورد|كلمة السر/i.test(l)).join(' | '));
ok('the answer itself carries no secret', !String(out.answer || '').includes(SENTINEL), out.answer);

console.log('a site the server never signs in to is never asked for a credential');
{
  sent.length = 0; logs.length = 0;
  console.log = (...a) => { logs.push(a.map(String).join(' ')); };
  await web.webTask('افتح https://facebook.com و سجل دخول عليه', { id: '201032240733', token: 't' });
  console.log = realLog;
  ok('the vault was not asked to fill anything', !sent.some((s) => s.url.startsWith('https://vault.test/use')), JSON.stringify(sent.map((s) => s.url)));
  ok('and the vault was not even read for a login', !sent.some((s) => s.url.startsWith('https://vault.test/vault')));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
