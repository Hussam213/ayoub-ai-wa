// What the phone reports comes back to the queue once, then becomes a real answer.
// Run: node test/tasks-phone.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const blob = await import('@vercel/blob');
const tasks = await import('../lib/tasks.js');

async function seed(rows) {
  blob.__reset();
  blob.__seed('wa/tasks.json', JSON.stringify({ tasks: rows }));
}

console.log('the phone takes only work on a site it learned');
{
  await seed([
    { id: 'q1', who: 'me', status: 'queued', site: 'github.com/x', at: 1 },
    { id: 'q2', who: 'me', status: 'queued', site: 'other.test/y', at: 2 },
  ]);
  const c = await tasks.claimLocal('me', ['github.com']);
  ok('it claimed the learned site', c.task && c.task.id === 'q1', JSON.stringify(c));
  ok('and marked it as the phone\'s work', c.task && c.task.by === 'app');
  const again = await tasks.claimLocal('me', ['github.com']);
  ok('the same task is never claimed twice', again.task === null);
}

console.log('a failure the phone reports is not the end of the work');
{
  await seed([{ id: 'q1', who: 'me', status: 'running', site: 'github.com', at: 1, by: 'app' }]);
  const r = await tasks.finish('q1', 'me', { ok: false, result: 'الموقع رد على الدخول بـ403.' });
  ok('it went back to the queue', r.task.status === 'queued', r.task.status);
  ok('with the reason kept for later', String(r.task.note || '').includes('403'));
  ok('and no answer claimed', r.task.result === '');
  ok('the caller is told it was requeued', r.requeued === true);
  const next = tasks.pickNext([r.task], 'me');
  ok('so the server runner can pick it up', next && next.id === 'q1');
}

console.log('a second failure is a real answer, not a loop');
{
  await seed([{ id: 'q2', who: 'me', status: 'running', site: 'github.com', at: 1, by: 'app', tries: 1 }]);
  const r = await tasks.finish('q2', 'me', { ok: false, result: 'مفيش رد من الموقع.' });
  ok('it is finished as failed', r.task.status === 'failed', r.task.status);
  ok('with the reason on the record', r.task.result.length > 0);
  ok('and it is not requeued', !r.requeued);
}

console.log('a success is said once, with the site\'s answer');
{
  await seed([{ id: 'q3', who: 'me', status: 'running', site: 'github.com', at: 1, by: 'app' }]);
  const r = await tasks.finish('q3', 'me', { ok: true, result: '{"name":"Hussam"}', url: 'https://github.com/api' });
  ok('done', r.task.status === 'done');
  ok('the answer is kept', r.task.result.includes('Hussam'));
  ok('with the address it came from', r.task.url === 'https://github.com/api');
}

console.log('the phone cannot finish someone else\'s task');
{
  await seed([{ id: 'q4', who: 'other', status: 'running', site: 'github.com', at: 1 }]);
  const r = await tasks.finish('q4', 'me', { ok: true, result: 'x' });
  ok('not found for this account', r.error === 'not found', JSON.stringify(r));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
