// Runs the vault intent classifier over a corpus and reports accuracy.
//   GEMINI_KEY=... node test/vault-intent/run.mjs --file handcrafted.json
//   GEMINI_KEY=... node test/vault-intent/run.mjs --file generated.json --sample 500
//   GEMINI_KEY=... node test/vault-intent/run.mjs --file generated.json --all --concurrency 6
// Results append to the --out file as JSONL so a long run can be split across calls
// with --offset/--limit.
import fs from 'node:fs';
import path from 'node:path';
import { vaultIntent, vaultIntentGuard, siteKeyOf } from '../../lib/web.js';

const args = process.argv.slice(2);
const arg = (n, d) => { const i = args.indexOf('--' + n); return i >= 0 ? args[i + 1] : d; };
const has = (n) => args.includes('--' + n);
const dir = path.dirname(new URL(import.meta.url).pathname);
const FILE = arg('file', 'handcrafted.json');
const OUT = arg('out', path.join(dir, 'results-' + FILE.replace(/\.json$/, '') + '.jsonl'));
const CONC = Number(arg('concurrency', 6));
const OFFSET = Number(arg('offset', 0));
const LIMIT = Number(arg('limit', 0));
const SAMPLE = Number(arg('sample', 0));

let corpus = JSON.parse(fs.readFileSync(path.join(dir, FILE), 'utf8'));
if (SAMPLE && SAMPLE < corpus.length) {
  // stratified sample: proportional per action, deterministic
  const by = {};
  corpus.forEach((c) => (by[c.action] = by[c.action] || []).push(c));
  const picked = [];
  for (const k of Object.keys(by)) {
    const want = Math.max(1, Math.round((by[k].length / corpus.length) * SAMPLE));
    picked.push(...by[k].slice(0, want));
  }
  corpus = picked;
}
const slice = corpus.slice(OFFSET, LIMIT ? OFFSET + LIMIT : undefined);

const norm = (s) => siteKeyOf(String(s || ''));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function one(c) {
  let vi = null;
  const tries = Number(arg('retries', 4));
  for (let attempt = 0; attempt < tries; attempt++) {
    try { vi = await vaultIntent(c.text); } catch (e) { vi = null; }
    if (vi) break;
    await sleep(1500 * (attempt + 1));   // free-tier rate limits: back off and retry
  }
  vi = vaultIntentGuard(c.text, vi);
  const got = vi && vi.action ? vi.action : 'null';
  const gotSite = vi && vi.site ? norm(vi.site) : '';
  const actionOk = got === c.action;
  const siteOk = c.site == null || c.site === '' ? true : gotSite === norm(c.site);
  return { text: c.text, want: c.action, got, wantSite: c.site, gotSite, actionOk, siteOk, ok: actionOk && siteOk };
}

const results = [];
let i = 0;
async function worker() {
  while (i < slice.length) {
    const c = slice[i++];
    results.push(await one(c));
  }
}
await Promise.all(Array.from({ length: Math.min(CONC, slice.length) }, worker));

const fd = fs.openSync(OUT, 'a');
for (const r of results) fs.writeSync(fd, JSON.stringify(r) + '\n');
fs.closeSync(fd);

const by = {};
for (const r of results) {
  by[r.want] = by[r.want] || { n: 0, ok: 0 };
  by[r.want].n++;
  if (r.ok) by[r.want].ok++;
}
const okAll = results.filter((r) => r.ok).length;
console.log('file', FILE, 'ran', results.length, 'overall', (100 * okAll / results.length).toFixed(1) + '%');
for (const k of Object.keys(by)) console.log('  ', k.padEnd(8), by[k].ok + '/' + by[k].n, (100 * by[k].ok / by[k].n).toFixed(1) + '%');
const fails = results.filter((r) => !r.ok);
const pat = {};
for (const f of fails) {
  const key = f.want + ' -> ' + f.got + (f.actionOk && !f.siteOk ? ' (site ' + JSON.stringify(f.gotSite) + ' vs ' + JSON.stringify(f.wantSite) + ')' : '');
  pat[key] = (pat[key] || 0) + 1;
}
console.log('failures', fails.length);
for (const [k, v] of Object.entries(pat).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log('  ', v, k);
for (const f of fails.slice(0, 15)) console.log('   x', JSON.stringify(f.text), 'want', f.want, JSON.stringify(f.wantSite), 'got', f.got, JSON.stringify(f.gotSite));
