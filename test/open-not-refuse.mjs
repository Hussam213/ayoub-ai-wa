// «افتح <موقع>» opens the site. A sign-in the server cannot do is said after the attempt, in one line.
// Run: node test/open-not-refuse.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const web = await import('../lib/web.js');
const { readFileSync } = await import('node:fs');

console.log('the sentence he wrote is an open');
{
  const q = 'افتح https://facebook.com و سجل دخول عليه';
  ok('it asks to open', web.wantsOpen(q) === true);
  ok('and it mentions signing in', web.wantsSignIn(q) === true);
  ok('facebook is a site the server never signs in to', web.accountBlocked('https://facebook.com', q) === true);
}

console.log('and the answer is a result, one line');
{
  const line = web.serverNoSignInLine('https://facebook.com');
  ok('it says the page opened', line.includes('فتحت'));
  ok('it names the site', line.includes('facebook.com'));
  ok('it says the server cannot sign in, as a fact about the server', line.includes('من السيرفر'));
  ok('it is one short line, not a paragraph', line.length < 140, String(line.length));
  ok('no "I will not try" refusal', !/مش هحاول|مش بعمل/.test(line));
}

console.log('the old paragraph is gone from the chat path');
{
  const src = readFileSync(new URL('../lib/routes/appchat.js', import.meta.url), 'utf8');
  ok('the chat no longer sends the account paragraph', !src.includes('send({ t: accountBlockLine('));
  ok('it sends the short result line instead', src.includes('webrun.serverNoSignInLine(held)'));
  ok('a vault "connect" is not taken when the sentence opens an address', src.includes('const opensAddress = webrun.opensAddress(lastText)'));
}

console.log('the refusal cannot come back before the attempt');
{
  const src = readFileSync(new URL('../lib/web.js', import.meta.url), 'utf8');
  const at = src.indexOf('const noServerAccount = accountBlocked(url, q);');
  ok('the rule now only skips the credential', at > 0);
  const after = src.slice(at, at + 400);
  ok('it does not return a refusal there', !/return \{\s*answer: accountBlockLine/.test(after), after.slice(0, 120));
  ok('an open with a sign-in word still clears the steps', src.includes('wantsOpen(q) && (!wantsSignIn(q) || noServerAccount)'));
  ok('no login attempt is planned for a site the server never signs in to', src.includes('const wantsLogin = wantsSignIn(q) && !noServerAccount;'));
  ok('the sign-in fact comes after the page result, not instead of it', src.includes('out.answer = String(out.answer).trim() +'));
}


console.log('a page that really opened gets one short line, never a dump');
{
  const dump = '# Log into Facebook\n\n![Image 1](https://x/y.png)\n\n**Email or phone**\n[Forgot](https://x)';
  const line = web.pageLine({ url: 'https://www.facebook.com/login/', title: 'Log into Facebook' }, dump);
  ok('it names the site', line.includes('facebook.com'));
  ok('it says the page title', line.includes('Log into Facebook'));
  ok('it is one line', !line.includes('\n'));
  ok('no markdown link left in it', !line.includes(']('));
  const noTitle = web.pageLine({ url: 'https://example.com/' }, dump);
  ok('without a title it still stays short', noTitle.length < 200, String(noTitle.length));
  ok('and carries no raw markdown', !noTitle.includes(']('));
}

console.log('the address he wrote is opened even when the planner says nothing');
{
  const src = readFileSync(new URL('../lib/web.js', import.meta.url), 'utf8');
  ok('the sentence\'s own address is used', src.includes("if (said && wantsOpen(q)) url = said;"));
  ok('a silent writer never dumps the page in chat', src.includes('if (!answer) answer = pageLine(res, page);'));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
