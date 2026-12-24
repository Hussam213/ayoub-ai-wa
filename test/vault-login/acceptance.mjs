// Acceptance tests for the "the model signs in by itself" milestone.
// Rules tested here: the login verdict must come from the page (not the store), a claim the page
// does not support is refused, the destination gate never opens for a site we refuse, a browser
// budget is accounted before a task starts, and a verification-code prompt becomes a question to
// him in chat. Each test names the rule it enforces.
//
// Run: node test/vault-login/acceptance.mjs
import assert from 'node:assert/strict';
import * as web from '../../lib/web.js';

const results = [];
function test(name, fn) {
  try { fn(); results.push(['PASS', name, '']); }
  catch (e) { results.push(['FAIL', name, String((e && e.message) || e).slice(0, 220)]); }
}

const WALL_NO_LOGIN_WORDS = [
  'Account', 'Password [input type=password]', 'Continue',
  'Sign out', 'Privacy', 'Terms',
].join('\n');
const SIGNED_IN = [
  'Secure area', 'You logged into a secure area!', 'Logged in as tomsmith', 'Logout',
].join('\n');
const REDIRECT_ONLY = [
  'Welcome back', 'Home', 'Dashboard', 'Loading your workspace', 'Privacy', 'Terms',
].join('\n');

test('rule 2: a page with a visible password box is never "signed in", even if it says sign out', () => {
  assert.equal(web.looksSignedIn(WALL_NO_LOGIN_WORDS), false);
});

test('rule 2: a page with a real authenticated control and the identity counts as signed in', () => {
  assert.equal(web.looksSignedIn(SIGNED_IN), true);
});

test('rule 2: a redirect to a signed-in-looking page with nothing authenticated is not signed in', () => {
  assert.equal(web.looksSignedIn(REDIRECT_ONLY), false);
});

test('rule 2: a login claim is refused when the page is a wall, even though a login is stored', () => {
  const out = web.honestyGuard('تم تسجيل الدخول بنجاح على الموقع.', WALL_NO_LOGIN_WORDS, true);
  assert.ok(!/تم تسجيل الدخول/.test(out), 'the claim survived the guard: ' + out);
});

test('rule 2: a supported login claim is kept when the page shows the signed-in state', () => {
  const out = web.honestyGuard('تم تسجيل الدخول بنجاح.', SIGNED_IN, true);
  assert.ok(/تم تسجيل الدخول/.test(out), 'a true claim was thrown away: ' + out);
});

test('rule 2: the account identity is only repeated when the page shows it', () => {
  const out = web.honestyGuard('اسم الحساب: أحمد', REDIRECT_ONLY, true);
  assert.ok(!/أحمد/.test(out), 'a name the page does not show survived: ' + out);
});

test('rule 6: the destination gate refuses facebook and instagram hosts', () => {
  for (const u of ['https://www.facebook.com/', 'https://m.facebook.com/x', 'https://fb.com/', 'https://instagram.com/']) {
    assert.equal(web.credentialDestinationOk(u, u), false, u);
  }
});

test('rule 6: the destination gate refuses an address it cannot parse', () => {
  for (const u of ['', 'not a url', 'https://', 'javascript:alert(1)']) {
    assert.equal(web.credentialDestinationOk(u, ''), false, JSON.stringify(u));
  }
});

test('rule 6: the destination gate allows an ordinary https site', () => {
  assert.equal(web.credentialDestinationOk('https://the-internet.herokuapp.com/login', 'the-internet.herokuapp.com'), true);
});

test('rule 5: a task is refused before it starts when it would exceed the daily 600 seconds', () => {
  assert.equal(typeof web.browserBudgetOk, 'function', 'web.browserBudgetOk is missing');
  assert.equal(web.browserBudgetOk({ usedSeconds: 590, estimateSeconds: 20, dailySeconds: 600 }), false);
  assert.equal(web.browserBudgetOk({ usedSeconds: 100, estimateSeconds: 20, dailySeconds: 600 }), true);
});

test('rule 3: a Worker answer that asks for a code becomes a question to him, not a verdict', () => {
  assert.equal(typeof web.codeHandoff, 'function', 'web.codeHandoff is missing');
  const out = web.codeHandoff({ needsCode: true, site: 'example.com' });
  assert.equal(out.needsCode, true);
  assert.ok(/كود|رمز/.test(out.line || ''), 'the ask does not mention a code: ' + JSON.stringify(out));
  const none = web.codeHandoff({ needsCode: false });
  assert.equal(none.needsCode, false);
});

let failed = 0;
for (const [state, name, why] of results) {
  if (state === 'FAIL') failed++;
  console.log(state + '  ' + name + (why ? '\n        ' + why : ''));
}
console.log('\n' + (results.length - failed) + ' passed, ' + failed + ' failed, ' + results.length + ' total');
process.exit(failed ? 1 : 0);
