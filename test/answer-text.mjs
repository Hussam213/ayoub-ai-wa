// The reply stream must never carry a progress annotation.
//
// Runs the real api/appchat.js handler with the network stubbed: a signed token the handler
// verifies against a JWKS we serve, and a model stream that opens with the exact lines the
// app used to print. What comes back through the stream is what the app would show.
import { generateKeyPairSync, createSign } from 'node:crypto';
import { POST } from '../api/appchat.js';

const b64u = (b) => Buffer.from(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const JWK = Object.assign(publicKey.export({ format: 'jwk' }), { kid: 'test-kid', alg: 'RS256', use: 'sig' });

function token() {
  const now = Math.floor(Date.now() / 1000);
  const head = b64u(JSON.stringify({ alg: 'RS256', kid: 'test-kid', typ: 'JWT' }));
  const body = b64u(JSON.stringify({
    iss: 'https://securetoken.google.com/ayoub-ai-chat', aud: 'ayoub-ai-chat',
    sub: 'xZZqLBGE7wZs6L1tEl7I284wNmW2', iat: now, exp: now + 3600,
  }));
  const s = createSign('RSA-SHA256'); s.update(head + '.' + body);
  return head + '.' + body + '.' + b64u(s.sign(privateKey));
}

// What the model writes, cut into the pieces a stream really delivers. The first two lines
// are the scaffolding the owner saw in his own chat.
const MODEL = 'جاري الضغط على زر ابدأ…\n\n🔐 دخلت بجلستك المحفوظة على GitHub\n\nالملف الشخصي فيه 3 مستودعات عامة.';
const PIECES = ['جاري الضغط', ' على زر ابدأ…\n\n🔐 دخلت بجلس', 'تك المحفوظة على GitHub\n\nالملف الشخصي فيه 3 مستودعات عامة.'];

globalThis.fetch = async (url, opts) => {
  const u = String(url);
  if (u.includes('securetoken@system.gserviceaccount.com')) return new Response(JSON.stringify({ keys: [JWK] }), { status: 200, headers: { 'content-type': 'application/json' } });
  if (u.includes(':streamGenerateContent')) {
    const frames = PIECES.map((t) => 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [{ text: t }] } }] }) + '\n\n').join('');
    return new Response(frames + 'data: ' + JSON.stringify({ candidates: [{ content: { parts: [] }, finishReason: 'STOP' }] }) + '\n\n', { status: 200, headers: { 'content-type': 'text/event-stream' } });
  }
  return new Response('no', { status: 404 });
};

process.env.GEMINI_KEY = 'test';

const req = new Request('http://local/api/appchat', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ client: 'app', token: token(), messages: [{ role: 'user', text: 'افتح github.com وشوف حسابي' }] }),
});
const res = await POST(req);
const raw = await res.text();
const frames = raw.split('\n').filter((l) => l.startsWith('data:')).map((l) => JSON.parse(l.slice(5)));
const shown = frames.filter((f) => typeof f.t === 'string').map((f) => f.t).join('');
const status = frames.filter((f) => typeof f.status === 'string').map((f) => f.status);

const bad = ['جاري', 'زر ابدأ', 'دخلت بجلستك', '🔐'].filter((w) => shown.includes(w));
const ok = [
  ['no annotation in the reply', bad.length === 0, bad.join(', ')],
  ['the real answer is there', shown.includes('الملف الشخصي فيه 3 مستودعات عامة'), JSON.stringify(shown)],
  ['the stream finished', frames.some((f) => f.done === true), ''],
  ['a status line stays out of the answer text', shown.trim() === 'الملف الشخصي فيه 3 مستودعات عامة.', JSON.stringify(shown)],
];
let failed = 0;
for (const [name, pass, extra] of ok) { console.log((pass ? 'PASS ' : 'FAIL ') + name + (pass ? '' : ' -> ' + extra)); if (!pass) failed++; }
console.log('reply text the app would show:', JSON.stringify(shown));
console.log('separate status frames:', JSON.stringify(status));
process.exit(failed ? 1 : 0);
