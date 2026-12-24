// The browser budget at the door of a web task.
// Rule: a task that cannot fit in what is left of today's 600 seconds is refused before a page is
// opened, and a budget read that fails never blocks the task.
import assert from 'node:assert/strict';
import * as web from '../../lib/web.js';

const realFetch = globalThis.fetch;
const FIELD = 'browserSeconds_' + new Date().toISOString().slice(0, 10);

function stubFirestore(seconds) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = String(url);
    calls.push(u);
    if (u.includes('firestore.googleapis.com')) {
      const body = seconds === null
        ? { name: 'projects/x/databases/(default)/documents/users/u1/chats/app' }
        : { fields: { [FIELD]: { integerValue: String(seconds) } } };
      return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    throw new Error('no network in this test: ' + u.slice(0, 60));
  };
  return calls;
}

// 590 of 600 used: one more cycle cannot fit, so the task is refused and nothing is opened.
let calls = stubFirestore(590);
let out = await web.webTask('افتح https://example.com واقرأ العنوان', { id: 'u1', token: 'tok' });
assert.match(out.answer, /ميزانية المتصفح اليومية/);
assert.ok(!calls.some((u) => /firecrawl|browserless|generativelanguage/.test(u)), 'no page or model was called');

// A read that fails (no field, or an error) never blocks: the task carries on to planning.
calls = stubFirestore(null);
out = await web.webTask('افتح https://example.com واقرأ العنوان', { id: 'u1', token: 'tok' });
assert.ok(!/ميزانية المتصفح اليومية/.test(String(out.answer || '')), 'a failed read must not refuse');

// No token, no counter, no refusal: the bot paths keep working exactly as before.
globalThis.fetch = async () => { throw new Error('nothing should be called'); };
out = await web.webTask('اقرأ https://example.com', { id: 'u1' });
assert.ok(!/ميزانية المتصفح/.test(String(out.answer || '')));

globalThis.fetch = realFetch;
console.log('3 passed, 0 failed, 3 total');
