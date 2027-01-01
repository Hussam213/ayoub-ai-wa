// An empty reminders list says why it is empty: they belong to the account he signed in with.
// Run: node test/reminders-empty.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const feats = await import('../lib/feats.js');

console.log('the empty answer names the reason');
{
  const list = await feats.listReminders('nobody-here');
  ok('it does not say a blank "nothing"', !/^مفيش تذكيرات شغالة\.?$/.test(list.trim()));
  ok('it says reminders are tied to the account', list.includes('الحساب اللي داخل بيه'));
  ok('and that another account has its own list', list.includes('حساب تاني'));
  ok('and still tells him how to add one', list.includes('فكرني'));
}

console.log('and so does the delete answer');
{
  const del = await feats.delReminder('nobody-here', 'all');
  ok('the reason is named there too', del.includes('الحساب اللي داخل بيه'));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
