// Ayoub Ai unofficial WhatsApp bridge (Baileys). Holds the WhatsApp connection, calls the Vercel brain, sends replies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import makeWASocket, { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, downloadMediaMessage, Browsers } from '@whiskeysockets/baileys';

const API = process.env.BRAIN_URL || 'https://ayoub-ai-wa.vercel.app/api/bridge';
const SECRET = process.env.BRIDGE_SECRET || '';
const PAIR_NUMBER = (process.env.PAIR_NUMBER || '').replace(/\D/g, ''); // number to link, e.g. 249xxxxxxxxx
const DIR = '/tmp/wa-auth';
const log = pino({ level: 'warn' });
let lastPair = '', status = 'starting', sock;

async function brain(body) {
  const r = await fetch(API, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-bridge-secret': SECRET }, body: JSON.stringify(body), signal: AbortSignal.timeout(90000) });
  if (!r.ok) throw new Error('brain ' + r.status);
  return r.json();
}
async function restoreAuth() {
  fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR, { recursive: true });
  try { const { value } = await brain({ op: 'authget' }); if (value) for (const [k, v] of Object.entries(value)) fs.writeFileSync(path.join(DIR, k), v); console.log('auth restored', value ? Object.keys(value).length : 0); } catch (e) { console.error('auth restore failed', e.message); }
}
let saveT; let lastJson = '';
function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(async () => {
  try { const o = {}; for (const f of fs.readdirSync(DIR)) o[f] = fs.readFileSync(path.join(DIR, f), 'utf8'); const s = JSON.stringify(o); if (s === lastJson) return; await brain({ op: 'authset', value: o }); lastJson = s; } catch (e) { console.error('auth save failed', e.message); }
}, 800); }

const lastReply = new Map();
let booted = false;
async function start() {
  if (!booted) { if (PAIR_NUMBER) { fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR, { recursive: true }); } else await restoreAuth(); booted = true; }
  const { state, saveCreds } = await useMultiFileAuthState(DIR);
  const { version } = await fetchLatestBaileysVersion();
  sock = makeWASocket({ version, auth: state, logger: log, browser: Browsers.ubuntu('Chrome'), printQRInTerminal: false, markOnlineOnConnect: false, syncFullHistory: false });
  sock.ev.on('creds.update', async () => { await saveCreds(); scheduleSave(); });
  if (!state.creds.registered && PAIR_NUMBER) {
    setTimeout(async () => { try { lastPair = await sock.requestPairingCode(PAIR_NUMBER); console.log('PAIRING CODE', lastPair); status = 'waiting for pairing code entry'; } catch (e) { console.error('pair failed', e.message); } }, 4000);
  }
  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection) { status = connection; console.log('connection', connection); }
    if (connection === 'open') lastPair = '';
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('closed', code);
      if (code === DisconnectReason.loggedOut) { status = 'logged out'; return; }
      setTimeout(start, 3000);
    }
  });
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) {
      try {
        if (!m.message || m.key.fromMe) continue;
        const jid = m.key.remoteJid || '';
        if (!jid.endsWith('@s.whatsapp.net') && !jid.endsWith('@lid')) continue; // private chats only, no groups/status
        const msg = m.message;
        const text = msg.conversation || msg.extendedTextMessage?.text || msg.imageMessage?.caption || '';
        let image, mime;
        if (msg.imageMessage) { const buf = await downloadMediaMessage(m, 'buffer', {}); if (buf.length < 8e6) { image = buf.toString('base64'); mime = msg.imageMessage.mimetype; } }
        if (!text && !image) continue;
        const now = Date.now(); const lr = lastReply.get(jid) || 0; if (now - lr < 1500) continue; lastReply.set(jid, now);
        const phone = (m.key.senderPn || jid).split('@')[0];
        await sock.readMessages([m.key]).catch(() => {});
        await sock.sendPresenceUpdate('composing', jid).catch(() => {});
        const r = await brain({ from: phone, name: m.pushName || '', text, image, mime });
        await new Promise(res => setTimeout(res, 800 + Math.random() * 1200));
        for (const t of r.texts || []) for (let i = 0; i < t.length; i += 3800) await sock.sendMessage(jid, { text: t.slice(i, i + 3800) });
        if (r.image) await sock.sendMessage(jid, { image: Buffer.from(r.image, 'base64'), caption: r.caption || '' });
        await sock.sendPresenceUpdate('paused', jid).catch(() => {});
      } catch (e) { console.error('msg failed', String(e.message || e).slice(0, 200)); }
    }
  });
}
start().catch(e => { console.error('fatal', e); process.exit(1); });

http.createServer((req, res) => {
  if (req.url.startsWith('/pair') && req.headers['x-bridge-secret'] === SECRET && SECRET) { res.end(JSON.stringify({ status, code: lastPair })); return; }
  res.end('ok ' + status);
}).listen(process.env.PORT || 3000);
