// STOP, end to end on the store: a running task is told to stop, and the work ends at the next
// checkpoint instead of finishing anyway. Run: node test/stop-behavior.mjs
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' — ' + x : '')); } };

const blob = await import('@vercel/blob');
const tasks = await import('../lib/tasks.js');
const web = await import('../lib/web.js');

async function seed(rows) {
  blob.__reset();
  blob.__seed('wa/tasks.json', JSON.stringify({ tasks: rows }));
}

console.log('stopping a running task is a request the work can see');
{
  await seed([{ id: 'r1', who: '201032240733', status: 'running', at: 1, what: 'افتح https://example.com' }]);
  ok('before the stop, the work sees nothing', (await tasks.stopAsked('r1', '201032240733')) === false);
  const c = await tasks.cancel('r1', '201032240733');
  ok('the cancel is accepted, not refused', !c.error, JSON.stringify(c));
  ok('it answers that it is stopping', c.stopping === true);
  ok('and the work now sees the stop', (await tasks.stopAsked('r1', '201032240733')) === true);
}

console.log('another owner cannot stop his work, and an unknown id stops nothing');
{
  ok('a stranger cannot see the flag', (await tasks.stopAsked('r1', '999')) === false);
  ok('an unknown id is not a stop', (await tasks.stopAsked('nope', '201032240733')) === false);
}

console.log('the work itself ends at the checkpoint, with a plain answer');
{
  await seed([{ id: 'r2', who: '201032240733', status: 'running', at: 1, what: 'افتح https://example.com' }]);
  await tasks.cancel('r2', '201032240733');
  const out = await web.webTask('افتح https://example.com', { id: '201032240733', taskId: 'r2' });
  ok('the answer says it stopped', String(out.answer || '').includes('وقفت المهمة'), out.answer);
  ok('the result is marked stopped', out.stopped === true);
  ok('and nothing was invented about the page', !out.text && !out.shot);
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
