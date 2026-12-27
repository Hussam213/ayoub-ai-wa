// The form engine: read the fields the page really has, post them, and judge the answer honestly.
// Run: node test/sites-form.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const form = await import('../lib/sites/form.js');
const sites = await import('../lib/sites/index.js');

const page = '<form method="POST" action="/auth/login"><label>User</label>'
  + '<input name="username" type="text"><input type="password" name="pass"><button type="submit">Go</button></form>';

console.log('the fields come from the page, not from a guess');
{
  const f = form.fieldsOf(page);
  ok('the user field is the one the page names', f.user === 'username', JSON.stringify(f));
  ok('the password field too', f.pass === 'pass', JSON.stringify(f));
  ok('the form action is kept', f.action === '/auth/login', f.action);
  ok('a page with no form gives no fields', form.fieldsOf('<p>hello</p>').user === '');
  ok('an email input counts as the user field', form.fieldsOf('<form><input type="email" name="mail"><input type="password" name="pw"></form>').user === 'mail');
}

console.log('signed in is three things, never one');
{
  ok('a page with a password field is not signed in', form.signedIn('<input type="password">').ok === false);
  ok('and it says why', form.signedIn('<input type="password">').why === 'password field');
  ok('a page with no signed-in control is not signed in', form.signedIn('<p>hello</p>').why === 'no authenticated control');
  ok('a page with a way out is', form.signedIn('<a>Sign out</a><p>my account</p>').ok === true);
}

console.log('the cookie jar keeps what the site set and drops what it cleared');
{
  const jar = form.jarFrom(['sid=abc; Path=/; HttpOnly', 'theme=dark; Path=/'], {});
  ok('two cookies kept', Object.keys(jar).length === 2, JSON.stringify(jar));
  const after = form.jarFrom(['sid=; Max-Age=0; Path=/'], jar);
  ok('a cleared cookie is gone', !('sid' in after), JSON.stringify(after));
  ok('the rest stay', after.theme === 'dark', JSON.stringify(after));
  ok('the header is what a browser would send', form.cookieHeader({ a: '1', b: '2' }) === 'a=1; b=2');
}

console.log('no site is registered until one is proven');
{
  ok('an unknown site gets no adapter', sites.adapterFor('me-portal.qureo.education/login') === null);
  ok('a site we never checked keeps the browser', sites.adapterFor('github.com') === null);
}

console.log('\n' + (fail === 0 ? 'ALL PASS ' + pass + '/' + (pass + fail) : 'FAILURES ' + fail + ' of ' + (pass + fail)));
process.exit(fail ? 1 : 0);
