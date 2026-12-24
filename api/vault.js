// What the app is allowed to see about its saved logins: the sites, and nothing else.
// The sealed records live in the Worker's KV and are never returned by any route; this one only
// repeats the list the Worker already gives the owner, so the phone and the AI agree on what exists.
import { checkAnyToken, getJwks } from '../lib/img.js';
import { vaultList } from '../lib/web.js';

// The owner's own account, and nobody else.
function isOwner(payload) {
  return !!(payload && String(payload.email || '').toLowerCase() === 'ayophussam21@gmail.com'
    && payload.email_verified === true);
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'authorization, content-type');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok: false, error: 'GET only' });
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  let payload = null;
  try { payload = token ? checkAnyToken(token, await getJwks()) : null; } catch (e) { payload = null; }
  if (!isOwner(payload)) return res.status(403).json({ ok: false, error: 'forbidden' });
  // The vault is keyed by the owner the server signs in as, not by the Firebase uid.
  const owner = process.env.APP_OWNER_ID || '201032240733';
  const v = await vaultList(owner);
  if (v && v.sites) return res.status(200).json({ ok: true, sites: v.sites });
  return res.status(200).json({ ok: false, error: (v && v.err) || 'مش قادر أقرأ الحسابات دلوقتي.' });
}
