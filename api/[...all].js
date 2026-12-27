// One function for the whole API.
// The project's plan allows twelve serverless functions and this one carries the twelve small
// routes behind a path switch, so every public URL the app, the site and the bot already call
// keeps working exactly as it did: same path, same method, same body, same response.
import * as appauth from '../lib/routes/appauth.js';
import * as appbind from '../lib/routes/appbind.js';
import * as appchat from '../lib/routes/appchat.js';
import * as apphistory from '../lib/routes/apphistory.js';
import * as bridge from '../lib/routes/bridge.js';
import * as cron from '../lib/routes/cron.js';
import * as emailcode from '../lib/routes/emailcode.js';
import * as image from '../lib/routes/image.js';
import * as peer from '../lib/routes/peer.js';
import * as stats from '../lib/routes/stats.js';
import * as telegram from '../lib/routes/telegram.js';
import * as webhook from '../lib/routes/webhook.js';

const ROUTES = {
  appauth, appbind, appchat, apphistory, bridge, cron, emailcode, image, peer, stats, telegram, webhook,
};

function pick(request) {
  let path = '';
  try { path = new URL(request.url).pathname; } catch (e) { path = ''; }
  const name = path.replace(/^\/api\/?/, '').split('/')[0].replace(/\.js$/, '');
  return ROUTES[name] || null;
}

async function run(request, context) {
  const mod = pick(request);
  if (!mod) {
    return new Response(JSON.stringify({ error: 'not found' }), {
      status: 404,
      headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' },
    });
  }
  let fn = mod[request.method];
  if (typeof fn !== 'function' && request.method === 'HEAD') fn = mod.GET;
  if (typeof fn !== 'function') return new Response(null, { status: 405 });
  return fn(request, context);
}

export async function GET(r, c) { return run(r, c); }
export async function POST(r, c) { return run(r, c); }
export async function PUT(r, c) { return run(r, c); }
export async function OPTIONS(r, c) { return run(r, c); }
