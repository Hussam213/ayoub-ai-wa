// The code handoff, as it is wired into the saved-login path.
// Rule: a page that asks for a verification code becomes a question to him in chat, with the
// session kept at the Worker; a page that does not ask is never turned into one, and nothing
// about a code is stored or repeated back.
import assert from 'node:assert/strict';
import * as web from '../../lib/web.js';

const ASKS = [
  'Verify it is you\nEnter the verification code we sent to your phone\nCode [input]',
  'التحقق من الحساب\nاكتب كود التحقق اللي وصلك في الرسالة\nتأكيد',
  'Two-factor authentication\nEnter the code from your authenticator app',
];
const NOT_ASKS = [
  'Sign in\nEmail\nPassword [input type=password]\nContinue',
  'Your account\nSign out\nPrivacy\nTerms',
  'كلمة المرور\nتسجيل الدخول\nتسجيل الخروج',
  '',
];

let pass = 0, fail = 0;
for (const page of ASKS) {
  try { assert.equal(web.asksForCode(page), true); pass++; }
  catch (e) { fail++; console.log('FAIL should ask:', page.slice(0, 40)); }
}
for (const page of NOT_ASKS) {
  try { assert.equal(web.asksForCode(page), false); pass++; }
  catch (e) { fail++; console.log('FAIL should not ask:', JSON.stringify(page.slice(0, 40))); }
}

// The line he actually reads names the site, and never invites a code we cannot use: nothing keeps
// that browser session open between two messages, so it says what he can really do instead.
const line = web.codeHandoff({ needsCode: web.asksForCode(ASKS[1]), site: 'github.com' }).line;
assert.match(line, /كود تحقق/);
assert.match(line, /github\.com/);
assert.doesNotMatch(line, /ابعتلي الكود/);
assert.doesNotMatch(line, /الجلسة مفتوحة/);
assert.match(line, /سجّل دخول/);
pass += 5;

// With nothing asked, the handoff stays silent and the login path carries on as before.
const none = web.codeHandoff({ needsCode: web.asksForCode(NOT_ASKS[0]), site: 'github.com' });
assert.deepEqual(none, { needsCode: false, line: '' });
pass++;

console.log(pass + ' passed, ' + fail + ' failed, ' + (pass + fail) + ' total');
if (fail) process.exit(1);
