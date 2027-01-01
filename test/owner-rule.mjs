// One owner rule for every route: the address he signs in with must not change what he can reach.
// Run: node test/owner-rule.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const owner = await import('../lib/owner.js');

console.log('his own addresses are his');
{
  ok('the first address', owner.isOwnerPayload({ email: 'ayophussam@gmail.com', email_verified: true }));
  ok('the second address', owner.isOwnerPayload({ email: 'ayophussam21@gmail.com', email_verified: true }));
  ok('an address typed in capitals', owner.isOwnerPayload({ email: 'AyoPhussam21@Gmail.com', email_verified: true }));
  ok('his account id, even with no address', owner.isOwnerPayload({ sub: 'xZZqLBGE7wZs6L1tEl7I284wNmW2' }));
}

console.log('and nobody else');
{
  ok('a stranger\'s address', !owner.isOwnerPayload({ email: 'someone@example.com', email_verified: true }));
  ok('an unverified address', !owner.isOwnerPayload({ email: 'ayophussam@gmail.com', email_verified: false }));
  ok('no session at all', !owner.isOwnerPayload(null));
  ok('an empty session', !owner.isOwnerPayload({}));
}

console.log('the chat and the vault answer the same way');
{
  const chat = await import('../lib/routes/appchat.js');
  const vault = await import('../api/vault.js');
  ok('both routes load', !!chat.POST && !!vault.default);
  const src = (await import('node:fs')).readFileSync(new URL('../lib/routes/appchat.js', import.meta.url), 'utf8');
  ok('the chat takes the owner lists from the one place', src.includes("const OWNER_MAILS = owner.OWNER_MAILS;"));
  const vsrc = (await import('node:fs')).readFileSync(new URL('../api/vault.js', import.meta.url), 'utf8');
  ok('and the vault asks the one rule', vsrc.includes('return isOwnerPayload(payload);'));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
