// Site image generation proxy: keeps the Cloudflare token on the server. Requires a signed-in site user.
import { checkAnyToken, getJwks, generateImage, qualityRequest, generateQuality, editImage } from '../../lib/img.js';

const CORS = {
  'Access-Control-Allow-Origin': 'https://hussam213.github.io',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Vary': 'Origin',
  'Cache-Control': 'no-store',
};
const J = (o, s) => new Response(JSON.stringify(o), { status: s || 200, headers: Object.assign({ 'content-type': 'application/json' }, CORS) });

export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

export async function POST(request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  let p = null;
  try { p = checkAnyToken(token, await getJwks()); } catch (e) { return J({ error: 'verify unavailable', msg: 'الخدمة مش متاحة دلوقتي، جرّب تاني.' }, 503); }
  if (!p) return J({ error: 'forbidden', msg: 'سجّل دخولك الأول.' }, 403);
  let body = {};
  try { body = await request.json(); } catch { return J({ error: 'bad request' }, 400); }
  const prompt = String(body.prompt || '').trim().slice(0, 600);
  if (prompt.length < 2) return J({ error: 'bad request', msg: 'اكتب وصف الصورة.' }, 400);
  const qmark = qualityRequest(prompt);
  const wantQuality = body.quality === true || !!qmark;
  const qprompt = qmark || prompt;
  const owner = String(p.email || '').toLowerCase() === 'ayophussam21@gmail.com' && p.email_verified === true;
  const photo = typeof body.photo === 'string' ? body.photo.replace(/^data:[^,]*,/, '') : '';
  if (photo && photo.length > 3500000) return J({ error: 'bad request', msg: 'الصورة كبيرة، جرّب صورة أصغر.' }, 400);
  const g = photo ? await editImage('web_' + p.sub, prompt, photo, 'image/jpeg', owner) : (wantQuality ? await generateQuality('web_' + p.sub, qprompt, owner) : await generateImage('web_' + p.sub, prompt, owner));
  // upstream: the provider's own status, for telling an outage from a bad request. The app shows msg only.
  if (g.err) return J({ error: 'failed', msg: g.err, upstream: g.status || null, why: g.why || null }, 200);
  return J({ image: g.b64 });
}
