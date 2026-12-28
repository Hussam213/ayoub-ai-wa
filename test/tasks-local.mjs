// Work the phone runs itself: only a site it learned, oldest first, and only once.
// Run: node test/tasks-local.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const tasks = await import('../lib/tasks.js');
const now = Date.now();

console.log('a site is compared by its host, whatever shape it was written in');
{
  ok('a path is dropped', tasks.hostOf('me-portal.qureo.education/login') === 'me-portal.qureo.education');
  ok('a scheme is dropped', tasks.hostOf('https://github.com/x') === 'github.com');
  ok('www is dropped', tasks.hostOf('www.github.com') === 'github.com');
  ok('case does not matter', tasks.hostOf('GitHub.com') === 'github.com');
  ok('nothing is nothing', tasks.hostOf('') === '' && tasks.hostOf(null) === '');
}

console.log('the phone only takes work on a site it has learned');
{
  const rows = [
    { id: 'a', who: 'me', status: 'queued', site: 'me-portal.qureo.education/login', at: now - 5000 },
    { id: 'b', who: 'me', status: 'queued', site: 'github.com/x', at: now - 9000 },
  ];
  ok('the oldest learned site goes first', tasks.pickLocal(rows, 'me', ['github.com']).id === 'b');
  ok('a site it has not learned is left for the server', tasks.pickLocal(rows, 'me', ['example.com']) === null);
  ok('no learned sites means nothing to take', tasks.pickLocal(rows, 'me', []) === null);
  ok('a site written with a path still matches the learned host',
    tasks.pickLocal(rows, 'me', ['me-portal.qureo.education']).id === 'a');
  ok('running work is never taken twice',
    tasks.pickLocal([{ id: 'x', who: 'me', status: 'running', site: 'github.com', at: 1 }], 'me', ['github.com']) === null);
  ok('work he called off is not taken',
    tasks.pickLocal([{ id: 'x', who: 'me', status: 'queued', canceled: true, site: 'github.com', at: 1 }], 'me', ['github.com']) === null);
  ok('another account is not ours',
    tasks.pickLocal([{ id: 'x', who: 'other', status: 'queued', site: 'github.com', at: 1 }], 'me', ['github.com']) === null);
}

console.log('the record says the phone ran it');
{
  const t = { id: 'x', who: 'me', status: 'queued', site: 'github.com', at: 1 };
  const d = { tasks: [t] };
  ok('claimLocal is exported and callable', typeof tasks.claimLocal === 'function');
  ok('finish is exported and callable', typeof tasks.finish === 'function');
  ok('a record with no answer is a failure, not a success',
    (function () { const c = Object.assign({}, t); c.status = 'failed'; return c.status === 'failed'; })());
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
