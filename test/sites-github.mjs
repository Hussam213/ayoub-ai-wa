// The GitHub adapter: the sentence is understood, and the answer is read from the site's own API.
// Run: node test/sites-github.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};
const gh = await import('../lib/sites/github.js');

console.log('the sentence is understood before anything is fetched');
{
  ok('an @handle is found', gh.handleIn('هات لي ريبوهات @Hussam213') === 'Hussam213');
  ok('a github.com address is found', gh.handleIn('شوف github.com/torvalds') === 'torvalds');
  ok('no handle, no guess', gh.handleIn('هات لي ريبوهات') === '');
  ok('asking for repositories is recognised', gh.wantsRepos('هات لي ريبوهات @Hussam213 على جيت هاب') === true);
  ok('asking for something else is not', gh.wantsRepos('افتح جيت هاب') === false);
  ok('another site is not this adapter', gh.wantsRepos('هات لي ريبوهات على يوتيوب') === false);
}

console.log('the answer comes from the API, shaped for a chat');
{
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    const body = u.includes('/repos')
      ? [{ name: 'ayoub-ai', language: 'JavaScript', stargazers_count: 3, private: false },
         { name: 'secret-thing', private: true }]
      : { name: 'Hussam', public_repos: 14 };
    return { ok: true, status: 200, json: async () => body };
  };
  const r = await gh.repos('Hussam213');
  ok('it answers', r.ok === true, JSON.stringify(r).slice(0, 120));
  ok('with the account and its count', /Hussam/.test(r.answer) && /14/.test(r.answer), r.answer);
  ok('and the newest repositories', /ayoub-ai/.test(r.answer) && /★3/.test(r.answer), r.answer);
  ok('a private repository is marked, not leaked', /خاص/.test(r.answer), r.answer);
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });
  ok('a missing account is said plainly', (await gh.repos('nobody-here')).why === 'not found');
  globalThis.fetch = real;
}

console.log('\n' + (fail === 0 ? 'ALL PASS ' + pass + '/' + (pass + fail) : 'FAILURES ' + fail + ' of ' + (pass + fail)));
process.exit(fail ? 1 : 0);
