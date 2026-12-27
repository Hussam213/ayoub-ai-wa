// GitHub, read without a browser: the site's own public API answers in milliseconds what a page
// takes seconds to render. Public data only, no credential involved — a private repository still
// needs the browser path, which stays exactly as it is.
const UA = 'Aybo/1.0 (+https://ayoub-ai-wa.vercel.app)';

/** The account a sentence is about: an @handle or a github.com/<handle> address. */
export function handleIn(text) {
  const t = String(text || '');
  const at = /(?:^|\s)@([A-Za-z0-9-]{2,39})/.exec(t);
  if (at) return at[1];
  const url = /github\.com\/([A-Za-z0-9-]{2,39})/i.exec(t);
  if (url) return url[1];
  return '';
}

/** Is this sentence asking for an account's repositories? */
export function wantsRepos(text) {
  const t = String(text || '');
  return /(github|جيت\s*هاب|جيتهاب)/i.test(t)
    && /(ريبو|ريبوز|repos?|repositories|مستودع|مشاريع|projects)/i.test(t);
}

async function api(path) {
  const r = await fetch('https://api.github.com' + path, {
    headers: { 'user-agent': UA, accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) return { error: r.status === 404 ? 'not found' : 'status ' + r.status };
  return { json: await r.json() };
}

/** The account and its newest repositories, as one short answer. */
export async function repos(handle) {
  const user = await api('/users/' + encodeURIComponent(handle));
  if (user.error) return { ok: false, why: user.error };
  const list = await api('/users/' + encodeURIComponent(handle) + '/repos?per_page=6&sort=updated');
  const rows = Array.isArray(list.json) ? list.json : [];
  const lines = rows.map((r) => '- ' + r.name + (r.language ? ' · ' + r.language : '')
    + (r.stargazers_count ? ' · ★' + r.stargazers_count : '')
    + (r.private ? ' · خاص' : ''));
  return {
    ok: true,
    site: 'github.com',
    answer: 'حساب ' + (user.json.name || handle) + ' على GitHub فيه '
      + (typeof user.json.public_repos === 'number' ? user.json.public_repos + ' مستودع عام' : 'مستودعات')
      + (lines.length ? '، وآخرهم:\n' + lines.join('\n') : '، ومفيش مستودعات ظاهرة.'),
    ms: 0,
  };
}

export const adapter = {
  name: 'github',
  hosts: ['github.com'],
  login: null,                 // public reads need no session
  read: { repos },
};
