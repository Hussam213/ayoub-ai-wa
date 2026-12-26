// The task log: one record per piece of work the assistant actually did on a site. This is the
// only source the tasks screen reads, so a record is only ever written when something really ran.
const FILE = 'wa/tasks.json';
const MAX = 120;

export const STATUSES = ['queued', 'running', 'done', 'failed', 'needs_approval', 'paused', 'canceled'];

function newId() {
  return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

// The same private blob store the rest of the assistant keeps its state in.
// A read that fails is not an empty list: the caller has to be able to tell the difference, or the
// screen says "nothing yet" about work that really happened.
async function load() {
  try {
    const { get } = await import('@vercel/blob');
    const r = await get(FILE, { access: 'private', useCache: false });
    if (r && r.statusCode === 200) {
      const d = JSON.parse(await new Response(r.stream).text());
      if (d && Array.isArray(d.tasks)) return { tasks: d.tasks, ok: true };
    }
    return { tasks: [], ok: true };
  } catch (e) {
    const msg = String(e.message || e);
    // A missing file is an empty log; anything else is the store being unreadable.
    if (/not ?found|404/i.test(msg)) return { tasks: [], ok: true };
    console.log('tasks load', msg.slice(0, 100));
    return { tasks: [], ok: false };
  }
}

async function save(d) {
  try {
    const { put } = await import('@vercel/blob');
    await put(FILE, JSON.stringify(d), {
      access: 'private', allowOverwrite: true, addRandomSuffix: false,
      contentType: 'application/json', cacheControlMaxAge: 60,
    });
    return true;
  } catch (e) { console.log('tasks save', String(e.message || e).slice(0, 100)); return false; }
}

export async function add(fields) {
  const d = await load();
  const t = Object.assign({
    id: newId(), at: Date.now(), status: 'running', site: '', what: '', result: '', url: '', who: '', canceled: false, kind: 'web',
  }, fields || {});
  if (STATUSES.indexOf(t.status) < 0) t.status = 'running';
  d.tasks.unshift(t);
  if (d.tasks.length > MAX) d.tasks.length = MAX;
  await save(d);
  return t;
}

export async function patch(id, fields) {
  const d = await load();
  const t = d.tasks.find((x) => x.id === id);
  if (!t) return null;
  Object.assign(t, fields || {});
  t.updated = Date.now();
  await save(d);
  return t;
}

/** A task that says running this long after its last touch died with the request that started it. */
const STALE_MS = 3 * 60 * 1000;

/**
 * What the screen should say about one record. Only one correction is made: work that still claims to be
 * running long after anything touched it is reported as stopped, because the function that started it is
 * gone and nothing is happening.
 */
export function statusFor(t, now) {
  const touched = Number((t && (t.updated || t.at)) || 0);
  if (t && t.status === 'running' && touched && Number(now) - touched > STALE_MS) {
    return { status: 'failed', result: t.result || 'وقفت من غير رد.' };
  }
  return null;
}

/** Newest first, only for the account that asked. Null when the store could not be read. */
export async function list(who, limit) {
  const d = await load();
  if (!d.ok) return null;
  const mine = d.tasks.filter((t) => !who || t.who === who);
  const now = Date.now();
  // A row that says running but has not been touched for minutes is not work that is happening: the
  // function that started it is gone. The screen says it stopped instead of showing it forever.
  const shown = mine.map((t) => {
    const fix = statusFor(t, now);
    return fix ? Object.assign({}, t, fix) : t;
  });
  return shown.slice(0, Math.max(1, Math.min(60, Number(limit) || 30)));
}

/**
 * Whether one record can actually be stopped. Nothing runs in the background yet: work in flight lives
 * inside the request that started it, and no other request can stop it, so writing "canceled" would be a
 * label while the work finished anyway. Only work that has not started can be called off.
 */
export function cancelRefused(t) {
  return !!(t && (t.status === 'running' || t.status === 'needs_approval'));
}

export async function cancel(id, who) {
  const d = await load();
  const t = d.tasks.find((x) => x.id === id && (!who || x.who === who));
  if (!t) return null;
  if (cancelRefused(t)) return { refused: t.status, task: t };
  // A canceled queued task is never picked up by the runner: this flag is what the runner checks.
  t.canceled = true;
  t.status = 'canceled';
  t.updated = Date.now();
  await save(d);
  return t;
}
