// The queue: work he asked to try again waits its turn, drains oldest first, and never starts twice.
// Run: node test/tasks-queue.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const tasks = await import('../lib/tasks.js');
const now = Date.now();

console.log('the queue drains in the order he asked');
{
  const rows = [
    { id: 'c', who: 'me', status: 'queued', at: now - 1000 },
    { id: 'a', who: 'me', status: 'queued', at: now - 5000 },
    { id: 'b', who: 'me', status: 'queued', at: now - 3000 },
  ];
  ok('the oldest waiting task goes first', tasks.pickNext(rows, 'me').id === 'a', JSON.stringify(tasks.pickNext(rows, 'me')));
  ok('a queue with nothing waiting is empty', tasks.pickNext([], 'me') === null);
  ok('running work is not picked again', tasks.pickNext([{ id: 'x', who: 'me', status: 'running', at: 1 }], 'me') === null);
  ok('finished work is not picked again', tasks.pickNext([{ id: 'x', who: 'me', status: 'done', at: 1 }], 'me') === null);
  ok('work he called off is never started', tasks.pickNext([{ id: 'x', who: 'me', status: 'queued', canceled: true, at: 1 }], 'me') === null);
  ok('another account queues are not ours', tasks.pickNext([{ id: 'x', who: 'other', status: 'queued', at: 1 }], 'me') === null);
}

console.log('trying again makes a new record, not a rewrite of the old one');
{
  const old = { id: 'old', who: 'me', site: 'me-portal.qureo.education/login', what: 'دخلني على Qureo وهات لي الدرجات', status: 'failed', result: 'وقفت من غير رد.', url: 'https://x', canceled: true, at: 1 };
  const copy = tasks.requeueCopy(old, now, 'new');
  ok('it has its own id', copy.id === 'new');
  ok('it is waiting', copy.status === 'queued');
  ok('it keeps the site and the sentence', copy.site === old.site && copy.what === old.what);
  ok('the old result is not carried over as if it were new', copy.result === '');
  ok('a cancelled task comes back alive', copy.canceled === false);
  ok('it points at the record it came from', copy.from === 'old');
  ok('the old record is left as it was', old.status === 'failed' && old.result !== '');
}

console.log('running work cannot be queued again');
{
  ok('running is refused', tasks.cancelRefused({ status: 'running' }) === true);
  ok('queued is fine', tasks.cancelRefused({ status: 'queued' }) === false);
}

console.log('\n' + (fail === 0 ? 'ALL PASS ' + pass + '/' + (pass + fail) : 'FAILURES ' + fail + ' of ' + (pass + fail)));
process.exit(fail ? 1 : 0);
