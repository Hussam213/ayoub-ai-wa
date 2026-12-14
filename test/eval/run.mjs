// Aybo evaluation runner.
//
// Scores the live assistant against test/eval/cases.json: the requests he actually makes, in
// Egyptian Arabic, formal Arabic and English, each with what a good answer must contain and what
// it must never contain. It prints per-case results and a summary by language, so a change to the
// prompt can be measured instead of claimed.
//
// Usage:
//   EVAL_TOKEN=<firebase id token of the owner> node test/eval/run.mjs
//   EVAL_TOKEN=... EVAL_ONLY=signin-github,call-name node test/eval/run.mjs
//   EVAL_URL=https://... EVAL_OUT=/tmp/eval-before.json node test/eval/run.mjs
//
// The token is the same one the app sends; nothing here talks to a model directly.

import { readFileSync, writeFileSync } from 'node:fs';

const URL_BASE = process.env.EVAL_URL || 'https://ayoub-ai-wa.vercel.app/api/appchat';
const TOKEN = process.env.EVAL_TOKEN || '';
const ONLY = (process.env.EVAL_ONLY || '').split(',').map((s) => s.trim()).filter(Boolean);
const OUT = process.env.EVAL_OUT || '';
const LANG = process.env.EVAL_LANG || 'ar';

if (!TOKEN) {
  console.error('EVAL_TOKEN is required (the owner\'s Firebase id token).');
  process.exit(2);
}

const suite = JSON.parse(readFileSync(new URL('./cases.json', import.meta.url), 'utf8'));
const cases = ONLY.length ? suite.cases.filter((c) => ONLY.includes(c.id)) : suite.cases;

async function ask(text) {
  const started = Date.now();
  const r = await fetch(URL_BASE, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ token: TOKEN, client: 'app', lang: LANG, messages: [{ role: 'user', text }] }),
    signal: AbortSignal.timeout(60000),
  });
  if (!r.ok) {
    let j = null;
    try { j = await r.json(); } catch (e) {}
    return { text: '', error: (j && (j.msg || j.error)) || ('HTTP ' + r.status), ms: Date.now() - started };
  }
  // The answer streams as server-sent events; the text arrives in pieces.
  const body = await r.text();
  let out = '';
  let model = '';
  let failure = '';
  for (const line of body.split('\n')) {
    if (!line.startsWith('data:')) continue;
    try {
      const j = JSON.parse(line.slice(5));
      if (j.t) out += j.t;
      if (j.done) model = j.model || '';
      if (j.error) failure = j.msg || 'error';
    } catch (e) {}
  }
  return { text: out, model, error: failure, ms: Date.now() - started };
}

function score(c, reply) {
  const text = reply.text || '';
  const missing = (c.must || []).filter((re) => !new RegExp(re, 'i').test(text));
  const forbidden = (c.mustNot || []).filter((re) => new RegExp(re, 'i').test(text));
  return { pass: !reply.error && missing.length === 0 && forbidden.length === 0, missing, forbidden };
}

const results = [];
for (const c of cases) {
  const reply = await ask(c.text);
  const s = score(c, reply);
  results.push({ id: c.id, lang: c.lang, text: c.text, pass: s.pass, missing: s.missing, forbidden: s.forbidden, reply: (reply.text || '').slice(0, 400), error: reply.error || '', model: reply.model || '', ms: reply.ms });
  const mark = s.pass ? 'PASS' : 'FAIL';
  console.log(`${mark}  ${c.id.padEnd(22)} ${String(reply.ms).padStart(5)}ms  ${(reply.text || reply.error || '').replace(/\s+/g, ' ').slice(0, 90)}`);
  if (!s.pass) {
    if (s.missing.length) console.log(`      missing: ${s.missing.join(' | ')}`);
    if (s.forbidden.length) console.log(`      said:    ${s.forbidden.join(' | ')}`);
    if (reply.error) console.log(`      error:   ${reply.error}`);
  }
}

const byLang = {};
for (const r of results) {
  byLang[r.lang] = byLang[r.lang] || { pass: 0, total: 0 };
  byLang[r.lang].total++;
  if (r.pass) byLang[r.lang].pass++;
}
const passed = results.filter((r) => r.pass).length;
console.log('');
console.log(`TOTAL ${passed}/${results.length} (${Math.round((passed / results.length) * 100)}%)`);
for (const [lang, v] of Object.entries(byLang)) console.log(`  ${lang.padEnd(9)} ${v.pass}/${v.total}`);
if (OUT) {
  writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), url: URL_BASE, passed, total: results.length, byLang, results }, null, 2));
  console.log(`written ${OUT}`);
}
process.exit(passed === results.length ? 0 : 1);
