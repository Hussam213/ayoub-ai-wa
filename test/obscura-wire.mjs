// Obscura in front, Cloudflare behind: the working path can never be lost.
// Run: node test/obscura-wire.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

delete process.env.OBSCURA_CDP_HOST;
delete process.env.OBSCURA_CDP_TOKEN;
delete process.env.BROWSER_RUN_TOKEN;

const obscura = await import('../lib/obscura.js');
const webrun = await import('../lib/webrun.js');

console.log('without the environment it is simply not configured');
{
  ok('available() is false', obscura.available() === false);
  const r = await obscura.browse(obscura.stepsFor('https://example.com'), async () => ({ ok: true, engine: 'cloudflare', text: 'hello' }));
  ok('the fallback ran', r.fallback_used === true);
  ok('and it says why', r.fallback_reason === 'obscura_not_configured', r.fallback_reason);
  ok('the fallback answer survives', r.text === 'hello' && r.ok === true);
}

console.log('a render never throws, and never loses the working path');
{
  const r = await webrun.render('https://example.com');
  ok('a page not on the list is refused before any browser', (await webrun.render('https://not-on-the-list.test/x')).error === 'not-allowed');
  ok('an allowed page answers with an engine named', typeof r.engine === 'string' && r.engine.length > 0, JSON.stringify(r).slice(0, 160));
  ok('and with no Cloudflare token it is an honest failure, not a crash', r.ok === false);
}

console.log('the token can never come out');
{
  process.env.OBSCURA_CDP_TOKEN = 'secret-token-abc';
  process.env.OBSCURA_CDP_HOST = 'example.invalid';
  ok('configured now', obscura.available() === true);
  ok('redact takes it out', obscura.redact('auth secret-token-abc failed').indexOf('secret-token-abc') === -1);
  ok('and leaves other text alone', obscura.redact('plain words') === 'plain words');
  const r = await obscura.browse(obscura.stepsFor('https://example.com'), async () => ({ ok: true, engine: 'cloudflare', text: 'cf' }));
  ok('an unreachable host falls back', r.fallback_used === true && r.engine === 'cloudflare');
  ok('and the reason carries no token', String(r.fallback_reason || '').indexOf('secret-token-abc') === -1, r.fallback_reason);
  delete process.env.OBSCURA_CDP_TOKEN;
  delete process.env.OBSCURA_CDP_HOST;
}

console.log('the steps read a page the way the old path did');
{
  const steps = obscura.stepsFor('https://example.com/a');
  ok('goto first', steps[0].type === 'goto' && steps[0].url === 'https://example.com/a');
  ok('then title, text, screenshot', steps.slice(1).map((s) => s.type).join(',') === 'title,text,screenshot');
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
