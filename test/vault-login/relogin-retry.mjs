// The expiry re-login, as a decision.
// Rule: a stored login plus a sign-in wall on the page we came back with is the one case where the
// session is signed in again, once. Everything else is left to the site's own answer.
import assert from 'node:assert/strict';
import * as web from '../../lib/web.js';

const saved = { site: 'github.com' };
const cases = [
  ['stored login, wall on the page, owner present', { ownerId: 'u1', saved, stored: true, gate: 'password' }, true],
  ['no wall: the page is signed in or public', { ownerId: 'u1', saved, stored: true, gate: '' }, false],
  ['nothing stored: nothing to retry', { ownerId: 'u1', saved, stored: false, gate: 'password' }, false],
  ['no saved login for this site', { ownerId: 'u1', saved: null, stored: true, gate: 'password' }, false],
  ['not the owner: anonymous browsing never signs in', { ownerId: '', saved, stored: true, gate: 'password' }, false],
];
let pass = 0;
for (const [name, input, want] of cases) {
  try { assert.equal(web.shouldRetryLogin(input), want, name); pass++; }
  catch (e) { console.log('FAIL', name); }
}
console.log(pass + ' passed, ' + (cases.length - pass) + ' failed, ' + cases.length + ' total');
if (pass !== cases.length) process.exit(1);
