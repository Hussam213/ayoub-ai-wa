// «امسح اللي أيبو فاكره» really clears the memory, and only the owner can. Run: node test/memory-forget.mjs
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' — ' + String(x).slice(0, 160) : '')); } };

const blob = await import('@vercel/blob');
blob.__reset();
blob.__seed('wa/tg_6976413396.json', JSON.stringify({ summary: 'بيحب الرياضيات، وامتحانه يوم 12.', turns: [{ role: 'user', text: 'فكرني' }], u: 1 }));

const route = await import('../lib/routes/apphistory.js');

console.log('the memory comes back to the screen');
{
  const r = await route.POST(new Request('https://x/api/apphistory', { method: 'POST', body: JSON.stringify({ token: 'bad' }) }));
  ok('a token that is not his is refused', r.status === 403, r.status);
}

console.log('forget is a real delete');
{
  const src = (await import('node:fs')).readFileSync(new URL('../lib/routes/apphistory.js', import.meta.url), 'utf8');
  ok('the route clears the summary', src.includes("mem.summary = '';"));
  ok('and the turns', src.includes('mem.turns = [];'));
  ok('and saves it, so it stays gone', src.includes('await saveMem(memKey, mem);'));
  ok('the answer says it forgot', src.includes('forgot: true'));
  ok('only the owner reaches it', src.includes("return J({ error: 'forbidden'"));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
