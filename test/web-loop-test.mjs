// The step-by-step browsing loop, proved without a live session.
//
// The shipped webLoop is imported and run with its two edges replaced: the browser (run) and the
// decision (decide). Everything else — the order of actions, what is fed back, when it stops — is
// the code that ships. Each case is a thing that went wrong in the app before: a click that
// changed nothing counted as success, a loop that never stopped, a goal reported done with no
// evidence.
process.env.WEB_LOOP = '1';

const { webLoop } = await import('../lib/web.js');

const cases = [];
const check = (n, ok, extra) => cases.push([n, ok, extra]);
const page = (url, title, text, els) => ({ url, title, text, els, shot: '', trace: [] });

// 1. It reads first, then acts, and stops when the model says done — with the model's sentence.
{
  const calls = [];
  const decisions = [
    { done: false, a: 'clicki', i: 3 },
    { done: true, say: 'دخلت على حساب المدرسة وفتحت الفصل الأول.' }
  ];
  const run = async (url, steps) => {
    calls.push(steps.length ? 'act:' + JSON.stringify(steps[0]) : 'read');
    if (!steps.length) return page(url, 'Learning Portal', 'Where would you like to go?', [{ i: 3, t: 'Go to Learning Login', tag: 'button' }]);
    return page('https://x/learning', 'Learning Login', 'Login ID Password Login', [{ i: 0, t: 'Login', tag: 'button' }]);
  };
  let n = 0;
  const decide = async () => decisions[n++];
  const out = await webLoop('https://x/login', 'سجل دخول', 'u1', 4, { run, decide });
  check('it reads the page before acting', calls[0] === 'read', JSON.stringify(calls));
  check('it performs the one action the model chose', calls[1] === 'act:{"a":"clicki","i":3}', JSON.stringify(calls));
  check('it reads again after acting', calls[2] === 'read', JSON.stringify(calls));
  check('it stops when the model says done', calls.length === 3, JSON.stringify(calls));
  check('and reports the model\'s own sentence', out && /دخلت على حساب المدرسة/.test(out.answer), JSON.stringify(out));
  check('with the number of actions it took', out && out.steps === 1, JSON.stringify(out));
}

// 2. A click that changed nothing is passed to the next decision as a fact, not a success.
{
  const seen = [];
  let n = 0;
  const run = async (url, steps) => {
    if (!steps.length) return page('https://x/a', 'A', 'text text text', [{ i: 1, t: 'Go', tag: 'button' }]);
    return { url: 'https://x/a', title: 'A', text: 'text text text', els: [], shot: '', trace: [{ a: 'clicki', i: 1, changed: false }] };
  };
  const decide = async (goal, obs) => {
    seen.push(obs.last);
    n++;
    return n === 1 ? { done: false, a: 'clicki', i: 1 } : { done: true, say: 'الزرار مش بيغير الصفحة.' };
  };
  const out = await webLoop('https://x/a', 'دوس', 'u1', 3, { run, decide });
  check('the unchanged click reaches the next decision', seen[1] && /الصفحة مغيرتش/.test(seen[1]), JSON.stringify(seen));
  check('and the loop still finishes honestly', out && /مش بيغير/.test(out.answer), JSON.stringify(out));
}

// 3. It never runs past its cap, and it says where it stopped.
{
  let n = 0;
  const run = async (url, steps) => page('https://x/a', 'A', 'x'.repeat(200), []);
  const decide = async () => { n++; return { done: false, a: 'scroll' }; };
  const out = await webLoop('https://x/a', 'انزل', 'u1', 2, { run, decide });
  check('it stops at the cap instead of looping forever', n === 2, String(n));
  check('and says where it stopped', out && /وقفت بعد 2 خطوات/.test(out.answer), JSON.stringify(out));
}

// 4. A model that cannot decide, or a page that cannot be read, ends the loop rather than
//    pretending something happened.
{
  const run = async () => null;
  const out = await webLoop('https://x/a', 'دوس', 'u1', 3, { run, decide: async () => ({ done: false, a: 'clicki', i: 1 }) });
  check('an unreadable page returns nothing instead of a fake answer', out === null, JSON.stringify(out));
}

let fail = 0;
// 5. A coordinate click is what the model chooses now: it must reach the browser as x,y, and the
//    element list it decided from must carry the coordinates it used.
{
  const calls = [];
  let seen = null;
  const decisions = [
    { done: false, a: 'clickxy', x: 640, y: 749 },
    { done: true, say: 'فتحت صفحة الأمثلة.' }
  ];
  const run = async (url, steps) => {
    calls.push(steps.length ? 'act:' + JSON.stringify(steps[0]) : 'read');
    if (!steps.length) return { ...page(url, 'Example Domain', 'This domain is for use in examples.', [{ i: 0, t: 'Learn more', tag: 'a', x: 640, y: 749 }]), viewport: { w: 1280, h: 800 } };
    return page('https://www.iana.org/help/example-domains', 'Example Domains', 'Example Domains', []);
  };
  let n = 0;
  const decide = async (goal, obs) => { seen = obs; return decisions[n++]; };
  const out = await webLoop('https://example.org', 'افتح صفحة الأمثلة', 'u1', 3, { run, decide });
  check('a coordinate click reaches the browser as x,y', calls[1] === 'act:{"a":"clickxy","x":640,"y":749}', JSON.stringify(calls));
  check('the decision sees the coordinates of each element', !!(seen && seen.els[0] && seen.els[0].x === 640 && seen.els[0].y === 749), JSON.stringify(seen && seen.els));
  check('the decision sees the page size', !!(seen && seen.viewport && seen.viewport.w === 1280), JSON.stringify(seen && seen.viewport));
  check('it still stops when the model says done', out && out.steps === 1, JSON.stringify(out));
}

for (const [n, ok, extra] of cases) {
  if (ok) console.log('PASS', n);
  else { fail++; console.log('FAIL', n, extra || ''); }
}
console.log(fail ? `\n${fail} failed` : `\nall ${cases.length} loop cases passed`);
process.exit(fail ? 1 : 0);
