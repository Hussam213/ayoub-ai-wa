// temporary diagnostics (removed after use)
const G = 'https://graph.facebook.com/v21.0/';
const W = '1395983595738747';
export async function GET(request) {
  const u = new URL(request.url);
  if (u.searchParams.get('k') !== process.env.VERIFY_TOKEN) return new Response('forbidden', { status: 403 });
  const h = { Authorization: 'Bearer ' + process.env.WA_TOKEN };
  const call = async (path, method) => {
    const r = await fetch(G + path, { method: method || 'GET', headers: h });
    return { status: r.status, body: await r.text() };
  };
  const out = {};
  out.subscribed_before = await call(W + '/subscribed_apps');
  if (u.searchParams.get('subscribe') === '1') out.subscribe = await call(W + '/subscribed_apps', 'POST');
  out.subscribed_after = await call(W + '/subscribed_apps');
  out.phone = await call('1445870068614601?fields=display_phone_number,verified_name,status,quality_rating,platform_type,throughput,webhook_configuration,account_mode,code_verification_status,name_status');
  return new Response(JSON.stringify(out, null, 1), { status: 200, headers: { 'content-type': 'application/json' } });
}
