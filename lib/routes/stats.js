// Owner-only usage stats. Requires a Firebase ID token of the owner's Google account.
import { loadStats, checkToken, getJwks } from '../../lib/stats.js';

const CORS = {
  'Access-Control-Allow-Origin': 'https://hussam213.github.io',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Vary': 'Origin',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

export async function GET(request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  let ok = null;
  try { ok = checkToken(token, await getJwks()); } catch (e) { return J({ error: 'verify unavailable' }, 503); }
  if (!ok) return J({ error: 'forbidden' }, 403);
  const d = await loadStats();
  const users = Object.entries(d.users).map(([k, u]) => ({ id: k, tg: k.startsWith('tg_'), username: u.t || '', group: u.g || '', phone: u.p ? '+' + u.p : '', name: u.n || '', masked: u.m || '', first: u.f, last: u.l, count: u.c || 0 })).sort((a, b) => b.last - a.last);
  const days = Object.entries(d.days).sort().map(([day, x]) => ({ day, messages: x.m, newUsers: x.u, activeUsers: (x.k || []).length }));
  return J({ totalUsers: users.length, totalMessages: users.reduce((a, u) => a + u.count, 0), users, days });
}
