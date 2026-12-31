// The phone's own work belongs to the owner: no other account can claim his tasks or report on them.
// Run: node test/phone-owner.mjs
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

// The two actions are guarded at the top of their block, before anything is read or claimed. This is a
// check of the shipped source: the route needs a real signed-in session to exercise end to end, and the
// guard has to be there for every caller, so it is asserted where it lives.
const src = readFileSync(new URL('../lib/routes/appchat.js', import.meta.url), 'utf8');

for (const action of ['taskclaim', 'taskresult']) {
  const at = src.indexOf(`if (body.action === '${action}') {`);
  ok(`${action} is handled`, at > 0);
  const block = src.slice(at, at + 700);
  const guard = block.indexOf("if (role !== 'owner') return J({ error: 'forbidden' }, 403);");
  ok(`${action} refuses anyone but the owner`, guard > 0);
  const firstWork = Math.min(
    ...['tasks.claimLocal', 'tasks.finish'].map((x) => {
      const i = block.indexOf(x);
      return i < 0 ? Number.MAX_SAFE_INTEGER : i;
    }));
  ok(`${action} checks the owner before it does any work`, guard > 0 && guard < firstWork);
}

if (fail) { console.log(`\n${pass} passed, ${fail} failed`); process.exit(1); }
console.log(`\n${pass} passed, 0 failed`);
