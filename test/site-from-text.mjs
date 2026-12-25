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

console.log(fail === 0 ? '\nALL PASS ' + pass + '/' + (pass + fail) : '\nFAILURES ' + fail + ' of ' + (pass + fail));
process.exit(fail === 0 ? 0 : 1);
