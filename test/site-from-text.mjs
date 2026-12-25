// «دخلني على Qureo وهات لي …» names no link: the saved site is what the sentence is about.
// Run: node test/site-from-text.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};
const web = await import('../lib/web.js');
const sites = ['me-portal.qureo.education', 's82461363-glitch.github.io/elite-center', 'github.com'];

ok('the Qureo sentence finds Qureo', web.siteFromText('دخلني على Qureo وهات لي الدرجات', sites) === 'me-portal.qureo.education', web.siteFromText('دخلني على Qureo وهات لي الدرجات', sites));
ok('lower case too', web.siteFromText('دخلني على qureo', sites) === 'me-portal.qureo.education');
ok('the full host works', web.siteFromText('ادخل me-portal.qureo.education', sites) === 'me-portal.qureo.education');
ok('a different saved site is found', web.siteFromText('دخلني على github واقرا الإشعارات', sites) === 'github.com');
ok('the path site keeps its path', web.siteFromText('دخلني على elite-center', sites) === 's82461363-glitch.github.io/elite-center');
ok('a site he never saved finds nothing', web.siteFromText('دخلني على facebook', sites) === '');
ok('a two-letter label never matches by accident', web.siteFromText('ابعت رسالة', ['a.io']) === '');
ok('no sites at all is empty', web.siteFromText('دخلني على Qureo', []) === '');

// «اربط حسابي في Qureo» names no address: the connect flow must still know which site he means.
ok('a known name becomes the login page we recorded', web.knownSite('اربط حسابي في Qureo') === 'me-portal.qureo.education/login', web.knownSite('اربط حسابي في Qureo'));
ok('the Arabic name works too', web.knownSite('عايز أربط كيريو') === 'me-portal.qureo.education/login');
ok('a name it does not know is not guessed', web.knownSite('اربط حسابي في موقع كذا') === '');
ok('the connect sentence resolves to Qureo with nothing saved', web.vaultSiteFor('اربط حسابي في Qureo', []) === 'me-portal.qureo.education/login', web.vaultSiteFor('اربط حسابي في Qureo', []));
ok('a host gets one slash, a host with a path keeps it exact', web.addressOf('qureo.education') === 'https://qureo.education/' && web.addressOf('me-portal.qureo.education/login') === 'https://me-portal.qureo.education/login', web.addressOf('me-portal.qureo.education/login'));
ok('the Qureo sentence now opens the exact login page', web.addressOf(web.vaultSiteFor('دخلني على Qureo', ['me-portal.qureo.education/login'])) === 'https://me-portal.qureo.education/login');
ok('an address in the sentence still wins', web.vaultSiteFor('اربط حسابي في github.com', ['me-portal.qureo.education']) === 'github.com');
ok('a saved site is found by its name', web.vaultSiteFor('اربط حسابي في Github', ['github.com']) === 'github.com', web.vaultSiteFor('اربط حسابي في Github', ['github.com']));
ok('nothing to go on stays empty, so he is asked', web.vaultSiteFor('اربط حسابي في موقع كذا', []) === '');

console.log(fail === 0 ? '\nALL PASS ' + pass + '/' + (pass + fail) : '\nFAILURES ' + fail + ' of ' + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
