// The public web, and only the public web: a page can be read, a network cannot be reached.
// Run: node test/allowlist.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const w = await import('../lib/webrun.js');

console.log('real sites open now');
{
  for (const u of [
    'https://github.com/Hussam213',
    'https://ar.wikipedia.org/wiki/%D9%85%D8%B5%D8%B1',
    'https://www.google.com/search?q=test',
    'https://me-portal.qureo.education/login',
    'https://news.ycombinator.com/item?id=1',
    'https://example.com',
  ]) ok('opens ' + u, w.allowed(u) === true);
}

console.log('anything pointing inside a network is refused');
{
  for (const u of [
    'https://127.0.0.1/',
    'https://127.1.2.3/',
    'https://0.0.0.0/',
    'https://10.1.2.3/',
    'https://172.16.0.9/',
    'https://172.31.255.1/',
    'https://192.168.0.1/',
    'https://169.254.169.254/latest/meta-data/',
    'https://100.64.0.1/',
    'https://198.18.0.1/',
    'https://224.0.0.1/',
    'https://[::1]/',
    'https://[fd00::1]/',
    'https://[fe80::1]/',
    'https://[::ffff:10.0.0.1]/',
    'https://localhost/',
    'https://app.localhost/',
    'https://printer.local/',
    'https://api.internal/',
    'https://x.home.arpa/',
    'https://metadata.google.internal/',
    'https://metadata.goog/',
  ]) ok('refuses ' + u, w.allowed(u) === false);
}

console.log('and the shape of the address has to be plain');
{
  ok('no plain http', w.allowed('http://example.com/') === false);
  ok('no credentials in the address', w.allowed('https://user:pass@example.com/') === false);
  ok('no odd port', w.allowed('https://example.com:8080/') === false);
  ok('443 is fine', w.allowed('https://example.com:443/') === true);
  ok('nothing that is not a link', w.allowed('javascript:alert(1)') === false);
  ok('no file access', w.allowed('file:///etc/passwd') === false);
  ok('empty is refused', w.allowed('') === false);
  ok('an absurdly long address is refused', w.allowed('https://example.com/' + 'a'.repeat(3000)) === false);
}

console.log('a target in a sentence is found only when it is allowed');
{
  ok('a real link is taken', w.targetIn('اقرا https://ar.wikipedia.org/wiki/مصر وقولي') .startsWith('https://ar.wikipedia.org'));
  ok('a link to a private address is not', w.targetIn('افتح https://192.168.1.1/admin') === '');
  ok('a bare domain is taken', w.targetIn('اقرا github.com/Hussam213').includes('github.com'));
  ok('a bare private name is not', w.targetIn('افتح localhost:3000') === '');
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
