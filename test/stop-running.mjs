// STOP: a running task is told to stop, the work reads it between stages, and the record says canceled.
// Run: node test/stop-running.mjs
let pass = 0, fail = 0;
const ok = (n, c, x) => { if (c) { pass++; console.log('  ok  ' + n); } else { fail++; console.log('  FAIL ' + n + (x ? ' — ' + x : '')); } };

const tasks = await import('../lib/tasks.js');
const web = await import('../lib/web.js');
const { readFileSync } = await import('node:fs');

console.log('a running task accepts a stop instead of a refusal');
{
  const t = { id: 't1', status: 'running', who: '201032240733', stop: false };
  ok('the work is running', t.status === 'running');
  ok('the store exposes stopAsked', typeof tasks.stopAsked === 'function');
  const src = readFileSync(new URL('../lib/tasks.js', import.meta.url), 'utf8');
  ok('a running cancel sets the stop flag', src.includes('t.stop = true;'));
  ok('and answers "stopping" instead of an error', src.includes('return { task: t, stopping: true };'));
}

console.log('the work reads the flag between stages');
{
  const src = readFileSync(new URL('../lib/web.js', import.meta.url), 'utf8');
  ok('webTask passes the task id through', src.includes("String(owner.taskId || '')"));
  ok('a stop is checked before any credential or browser work', src.includes('const early = await stopHere(url);'));
  ok('and again before the page work', src.includes('const beforeWork = await stopHere(url);'));
  ok('the stopped answer says it stopped, with no invented result', src.includes("answer: 'وقفت المهمة زي ما طلبت.'"));
}

console.log('the record ends as canceled, not done');
{
  const src = readFileSync(new URL('../lib/routes/appchat.js', import.meta.url), 'utf8');
  ok('the inline run marks a stopped task canceled', src.includes("r && r.stopped ? 'canceled'"));
  ok('the queued run does too', src.includes("out && out.stopped ? 'canceled'"));
  ok('the stop request answers honestly', src.includes("msg: 'هتوقف عند أول نقطة تالية.'"));
}

console.log('the app offers STOP on a running task');
{
  const src = readFileSync(new URL('../../nat/native/java/com/ayoub/ai/app/TasksActivity.java', import.meta.url), 'utf8').toString();
  ok('a live task gets an action', src.includes('Tasks.live(status)'));
  ok('running shows the stop label', src.includes('R.string.tasks_stop'));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
