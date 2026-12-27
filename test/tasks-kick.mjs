// Queueing work asks for a pump as its own server call, so a task starts without anyone holding the
// phone. And our own server may call the queue, but only with the bot key. Run: node test/tasks-kick.mjs
let pass = 0, fail = 0;
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log('  ok  ' + name); }
  else { fail++; console.log('  FAIL ' + name + (extra ? ' — ' + extra : '')); }
};

process.env.VAULT_BOT_KEY = 'test-bot-key';
const chat = await import('../lib/routes/appchat.js');

const sent = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => { sent.push({ url: String(url), init }); return { ok: true, status: 200, json: async () => ({ ok: true }) }; };

console.log('the kick is one call to the pump, with the bot key');
{
  const waited = [];
  const req = new Request('https://ayoub-ai-wa.vercel.app/api/appchat', { method: 'POST' });
  chat.kickPump(req, { waitUntil: (p) => waited.push(p) });
  await Promise.all(waited);
  ok('exactly one call went out', sent.length === 1, JSON.stringify(sent.length));
  ok('to the chat endpoint, not somewhere else', /\/api\/appchat$/.test(sent[0].url), sent[0].url);
  ok('it asks for the pump', JSON.parse(sent[0].init.body).action === 'taskpump', sent[0].init.body);
  ok('it proves itself with the bot key', sent[0].init.headers['x-bot-key'] === 'test-bot-key');
  ok('the platform is told to keep it alive', waited.length === 1);
}

console.log('without the key nothing is fired');
{
  sent.length = 0;
  delete process.env.VAULT_BOT_KEY;
  chat.kickPump(new Request('https://x.test/api/appchat', { method: 'POST' }), null);
  await new Promise((r) => setTimeout(r, 20));
  ok('no key, no call', sent.length === 0, JSON.stringify(sent.length));
  process.env.VAULT_BOT_KEY = 'test-bot-key';
}

console.log('our own server is the owner; a stranger is not');
{
  const call = async (headers) => {
    const r = await chat.POST(new Request('https://x.test/api/appchat', {
      method: 'POST', headers: Object.assign({ 'content-type': 'application/json' }, headers),
      body: JSON.stringify({ action: 'taskpump' }),
    }), null);
    return r.status;
  };
  const good = await call({ 'x-bot-key': 'test-bot-key' });
  ok('the bot key gets in (200, even if the queue is empty)', good === 200, String(good));
  const bad = await call({ 'x-bot-key': 'wrong' });
  ok('a wrong key is refused', bad === 401 || bad === 403, String(bad));
  const none = await call({});
  ok('no key at all is refused', none === 401 || none === 403, String(none));
}

globalThis.fetch = realFetch;
console.log('\n' + (fail === 0 ? 'ALL PASS ' + pass + '/' + (pass + fail) : 'FAILURES ' + fail + ' of ' + (pass + fail)));
process.exit(fail ? 1 : 0);
