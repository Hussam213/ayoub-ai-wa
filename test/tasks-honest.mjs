// The tasks screen may only say what is true: work that stopped is not still running, and a cancel that
// cannot stop anything is refused instead of relabelled. Run: node test/tasks-honest.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const tasks = await import('../lib/tasks.js');
const now = Date.now();
const min = 60 * 1000;

console.log('a row that stopped is not shown as still running');
{
  ok('fresh running work stays running', tasks.statusFor({ status: 'running', at: now - 5000 }, now) === null);
  ok('a running row two minutes old is still believed', tasks.statusFor({ status: 'running', updated: now - 2 * min }, now) === null);
  const dead = tasks.statusFor({ status: 'running', updated: now - 10 * min }, now);
  ok('a running row nobody touched for ten minutes is reported stopped', dead && dead.status === 'failed', JSON.stringify(dead));
  ok('and it says it stopped without an answer', dead && /وقفت/.test(dead.result || ''), JSON.stringify(dead));
  ok('finished work is never rewritten', tasks.statusFor({ status: 'done', at: now - 60 * min }, now) === null);
  ok('a row with no time at all is left alone', tasks.statusFor({ status: 'running' }, now) === null);
}

console.log('cancel is refused for work that cannot be stopped');
{
  // No blob store here, so the store read fails and every call answers null: that is the "not found"
  // path, which must not be confused with a refusal.
  const r = await tasks.cancel('no-such-task', 'someone');
  ok('an unknown task is not found', r === null, JSON.stringify(r));
  ok('running work is refused, not relabelled', tasks.cancelRefused({ status: 'running' }) === true);
  ok('work waiting for an approval is refused too', tasks.cancelRefused({ status: 'needs_approval' }) === true);
  ok('work that has not started can be called off', tasks.cancelRefused({ status: 'queued' }) === false);
  ok('finished work needs no refusal', tasks.cancelRefused({ status: 'done' }) === false);
}

console.log('\n' + (fail === 0 ? 'ALL PASS ' + pass + '/' + (pass + fail) : 'FAILURES ' + fail + ' of ' + (pass + fail)));
process.exit(fail ? 1 : 0);
