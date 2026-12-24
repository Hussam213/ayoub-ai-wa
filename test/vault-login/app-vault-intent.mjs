// Saved logins from the app's own chat.
// Rule: an ordinary message never costs a classification call; a message that does name an account
// or a site goes to the vault handler, and an acknowledgement ("تم") never does.
import assert from 'node:assert/strict';
import * as web from '../../lib/web.js';

const WORDS = /(اربط|أربط|ربط|نربط|سجّل|سجل|دخول|حساب|حسابات|خزنة|احفظ|امسح|أمسح|احذف|أحذف|شيل|login|sign ?in)/i;
const cases = [
  ['عايز أربط حسابي في جيت هاب', true],
  ['شوف الحسابات المحفوظة', true],
  ['امسح حساب جوجل', true],
  ['إيه أخبار النهاردة؟', false],
  ['اكتبلي خطة مذاكرة بكرة', false],
  ['تم، شكراً', false],
  ['اعمللي صورة قطة', false],
];
let pass = 0;
for (const [text, want] of cases) {
  const got = WORDS.test(text);
  try { assert.equal(got, want, text); pass++; } catch (e) { console.log('FAIL', text); }
}
// The guard keeps an acknowledgement out even when the classifier guesses "connect".
assert.equal(web.vaultIntentGuard('تم', { action: 'connect', site: 'github.com' }).action, 'none');
assert.equal(web.vaultIntentGuard('اربط github', { action: 'connect', site: 'github.com' }).action, 'connect');
assert.equal(web.siteKeyOf('اربط حسابي في github.com'), 'github.com');
pass += 3;
console.log(pass + ' passed, ' + (cases.length + 3 - pass) + ' failed, ' + (cases.length + 3) + ' total');
if (pass !== cases.length + 3) process.exit(1);
