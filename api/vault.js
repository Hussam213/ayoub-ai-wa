// What the app is allowed to see about its saved logins: the sites, and nothing else.
// The sealed records live in the Worker's KV and are never returned by any route; this one only
// repeats the list the Worker already gives the owner, so the phone and the AI agree on what exists.
import { checkAnyToken, getJwks } from '../lib/img.js';
import { vaultList, vaultDelete, vaultCheck } from '../lib/web.js';

// The owner's own account, and nobody else.
function isOwner(payload) {
  return !!(payload && String(payload.email || '').toLowerCase() === 'ayophussam21@gmail.com'
    && payload.email_verified === true);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'GET or POST' });
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  let payload = null;
  try { payload = token ? checkAnyToken(token, await getJwks()) : null; } catch (e) { payload = null; }
  if (!isOwner(payload)) return res.status(403).json({ ok: false, error: 'forbidden' });
  // The vault is keyed by the owner the server signs in as, not by the Firebase uid.
  const owner = process.env.APP_OWNER_ID || '201032240733';
  // POST is one thing only: forget a site. Nothing here ever reads a password back.
  if (req.method === 'POST') {
    let body = req.body;
    try { if (typeof body === 'string') body = JSON.parse(body); } catch (e) { body = {}; }
    const action = String((body && body.action) || '');
    const site = String((body && body.site) || '').trim();
    if (action !== 'delete' && action !== 'check') return res.status(400).json({ ok: false, error: 'unknown action' });
    if (!site) return res.status(400).json({ ok: false, error: 'site is required' });
    if (action === 'check') {
      // Try the saved login now and say whether it still gets in. No credential in the answer.
      const c = await vaultCheck(site, owner);
      if (c && c.err) return res.status(200).json({ ok: false, error: c.err });
      return res.status(200).json({ ok: true, site, in: !!c.ok, why: (c && c.why) || '' });
    }
    const del = await vaultDelete(site, owner);
    if (del && del.ok) return res.status(200).json({ ok: true, site });
    return res.status(200).json({ ok: false, error: (del && del.err) || 'مش قادر أمسح دلوقتي.' });
  }
  const v = await vaultList(owner);
  // Names, plus when each was last tried and whether it got in. Still nothing that could open a
  // login: the sealed records never leave the Worker.
  if (v && v.sites) return res.status(200).json({ ok: true, sites: v.sites, used: v.used || {}, users: v.users || {} });
  return res.status(200).json({ ok: false, error: (v && v.err) || 'مش قادر أقرأ الحسابات دلوقتي.' });
}
