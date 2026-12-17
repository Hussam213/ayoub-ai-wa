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

/** Newest first, only for the account that asked. Null when the store could not be read. */
export async function list(who, limit) {
  const d = await load();
  if (!d.ok) return null;
  const mine = d.tasks.filter((t) => !who || t.who === who);
  return mine.slice(0, Math.max(1, Math.min(60, Number(limit) || 30)));
}

export async function cancel(id, who) {
  const d = await load();
  const t = d.tasks.find((x) => x.id === id && (!who || x.who === who));
  if (!t) return null;
  // A canceled task is never picked up by the runner: this flag is what the runner checks.
  t.canceled = true;
  t.status = 'canceled';
  t.updated = Date.now();
  await save(d);
  return t;
}
