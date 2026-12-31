// The owner is one person under more than one name: his queue must be reachable from both.
// Run: node test/tasks-owner.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

const tasks = await import('../lib/tasks.js');
const now = Date.now();

console.log('ownership is a set, not one string');
{
  const owners = tasks.ownersOf(['201032240733', 'uid-owner-1', '']);
  ok('both names are kept', owners.size === 2, JSON.stringify([...owners]));
  ok('an empty name is not an owner', !owners.has(''));
  ok('his record under the uid is his', tasks.mine({ who: 'uid-owner-1' }, owners));
  ok('and under the phone too', tasks.mine({ who: '201032240733' }, owners));
  ok('someone else is not', !tasks.mine({ who: 'other' }, owners));
  ok('no set means no filtering', tasks.mine({ who: 'anyone' }, tasks.ownersOf([])));
}

console.log('a queued task under his uid is picked up by the pump');
{
  const rows = [
    { id: 'a', who: 'uid-owner-1', status: 'queued', at: now - 100 },
    { id: 'b', who: 'someone-else', status: 'queued', at: now - 200 },
  ];
  const owners = tasks.ownersOf(['201032240733', 'uid-owner-1']);
  const next = tasks.pickNext(rows, owners);
  ok('the owner\'s own task is next', next && next.id === 'a', JSON.stringify(next));
  ok('another account\'s work is not taken', !tasks.pickNext([rows[1]], owners));
}

console.log('the phone claims and finishes work under his uid too');
{
  const rows = [
    { id: 'a', who: 'uid-owner-1', status: 'queued', site: 'github.com/x', at: now - 100 },
    { id: 'c', who: 'other', status: 'queued', site: 'github.com/y', at: now - 200 },
  ];
  const owners = tasks.ownersOf(['201032240733', 'uid-owner-1']);
  const pick = tasks.pickLocal(rows, owners, ['github.com']);
  ok('it claims the owner\'s learned-site task', pick && pick.id === 'a', JSON.stringify(pick));
  ok('never the other account\'s', !tasks.pickLocal([rows[1]], owners, ['github.com']));
}

console.log('the old single-name comparison is gone from the queue');
{
  const rows = [{ id: 'a', who: 'uid-owner-1', status: 'queued', at: now - 100 }];
  ok('claiming by phone alone finds nothing (this was the bug)',
    tasks.pickNext(rows, tasks.ownersOf(['201032240733'])) === null);
  ok('claiming by the owner set finds it',
    tasks.pickNext(rows, tasks.ownersOf(['201032240733', 'uid-owner-1'])).id === 'a');
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);

console.log('the tasks screen sees work recorded under either name');
{
  const rows = [
    { id: 'a', who: 'uid-owner-1', status: 'done', at: 3 },
    { id: 'b', who: '201032240733', status: 'done', at: 2 },
    { id: 'c', who: 'someone-else', status: 'done', at: 1 },
  ];
  const owners = tasks.ownersOf(['201032240733', 'uid-owner-1']);
  const seen = rows.filter((t) => tasks.mine(t, owners)).map((t) => t.id);
  ok('both of his records are listed', seen.length === 2 && seen.includes('a') && seen.includes('b'), JSON.stringify(seen));
  ok('and nobody else\'s', !seen.includes('c'));
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
