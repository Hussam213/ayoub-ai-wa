// What /use hands back, and what the app says about it. Run: node test/vault-use-contract.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

process.env.VAULT_BOT_KEY = 'test-bot-key';
process.env.VAULT_REMOTE_ACCOUNT = '1';

const answers = [];
globalThis.fetch = async (url) => {
  const u = String(url);
  answers.push(u);
  let body;
  if (u.endsWith('/use')) {
    body = { ok: true, site: 'me-portal.qureo.education', title: 'Qureo', url: 'https://me-portal.qureo.education/dashboard', text: 'مرحبا 475237066', why: 'page shows a signed-in account', shot: 'BASE64PICTURE', via: 'browser-rendering' };
  } else {
    body = { ok: true };
  }
  return { ok: true, status: 200, json: async () => body, text: async () => JSON.stringify(body) };
};

const web = await import('../lib/web.js');

console.log('a successful fill comes back with its picture');
{
  const r = await web.vaultUse('https://me-portal.qureo.education/login', '201032240733');
  ok('ok', r && r.ok === true, JSON.stringify(r));
  ok('the picture is carried', r && r.shot === 'BASE64PICTURE', JSON.stringify(r && r.shot));
  ok('the reason is carried', r && r.why === 'page shows a signed-in account', JSON.stringify(r && r.why));
  ok('no budget flag on a normal run', r && r.budget === false);
}

console.log('a spent budget comes back as a budget answer');
{
  globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ ok: false, budget: true, site: 'me-portal.qureo.education', used: 595, why: 'daily browser budget spent' }) });
  const r = await web.vaultUse('https://me-portal.qureo.education/login', '201032240733');
  ok('the budget flag survives the hop', r && r.budget === true, JSON.stringify(r));
  ok('and the app line is exactly the one he was promised', web.BUDGET_LINE === 'خلص رصيد التصفح النهاردة، هيرجع بكرة', web.BUDGET_LINE);
}

console.log('a refusal is said in his words, never as a success');
{
  ok('a wrong password names the wall', web.loginFailLine('password field').includes('رفض الباسورد'), web.loginFailLine('password field'));
  ok('a page with no signed-in control says so', web.loginFailLine('no authenticated control').includes('مردّتش'), web.loginFailLine('no authenticated control'));
  ok('no identity on the page says so', web.loginFailLine('no identity on the page').includes('اسم الحساب'));
  ok('a dead browser is named as the browser', web.loginFailLine('browser failed').includes('المتصفح'));
  ok('a page with no login form says that, not that the password was refused', web.loginFailLine('no login form').includes('خانة دخول') && !web.loginFailLine('no login form').includes('رفض الباسورد'), web.loginFailLine('no login form'));
  ok('an unknown reason still refuses to claim success', web.loginFailLine('') === 'حاولت أدخل، ومش متأكد إن الدخول نجح.');
  for (const w of ['password field', 'no authenticated control', 'no identity on the page', 'browser failed', '']) {
    const line = web.loginFailLine(w);
    ok('no success wording for "' + w + '"', !/دخلت|تم الدخول|نجحت/.test(line), line);
  }
}

console.log(fail === 0 ? '\nALL PASS ' + pass + '/' + (pass + fail) : '\nFAILURES ' + fail + ' of ' + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
