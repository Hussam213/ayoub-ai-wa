// «سريع / متوازن / أدق» changes how much work one answer gets, and nothing else.
// Run: node test/quality.mjs
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' — ' + x : '')); } };
const { ensembleWanted } = await import('../lib/routes/appchat.js');

ok('fast never asks a second source, even on a hard question', ensembleWanted('fast', true, 3) === false);
ok('fast with nothing else available is still fast', ensembleWanted('fast', false, 0) === false);
ok('balanced takes the second source only on a hard question', ensembleWanted('balanced', true, 2) === true);
ok('balanced stays quick on an ordinary one', ensembleWanted('balanced', false, 2) === false);
ok('accurate takes it on any question', ensembleWanted('accurate', false, 1) === true);
ok('but never invents a source that is not there', ensembleWanted('accurate', true, 0) === false);
ok('an unknown choice behaves like balanced', ensembleWanted('', true, 1) === true && ensembleWanted('', false, 1) === false);

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
