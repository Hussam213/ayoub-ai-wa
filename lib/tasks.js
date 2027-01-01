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
  const owners = who instanceof Set ? who : ownersOf(who);
  const mine = d.tasks.filter((t) => mineOf(t, owners));
  const now = Date.now();
  // A row that says running but has not been touched for minutes is not work that is happening: the
  // function that started it is gone. The screen says it stopped instead of showing it forever.
  const shown = mine.map((t) => {
    const fix = statusFor(t, now);
    return fix ? Object.assign({}, t, fix) : t;
  });
  return shown.slice(0, Math.max(1, Math.min(60, Number(limit) || 30)));
}

/** Put work back in the queue as a new record. Running work cannot be queued again while it runs. */
export async function requeue(id, who, makeId) {
  const d = await load();
  if (!d.ok) return { error: 'store' };
  const owners = who instanceof Set ? who : ownersOf(who);
  const t = d.tasks.find((x) => x.id === id && mineOf(x, owners));
  if (!t) return { error: 'not found' };
  if (cancelRefused(t)) return { error: 'running' };
  const copy = requeueCopy(t, Date.now(), (makeId || newId)());
  d.tasks.unshift(copy);
  if (d.tasks.length > MAX) d.tasks.length = MAX;
  await save(d);
  return { task: copy };
}

/** Claim the next waiting task for this owner, so no second pump starts the same work. */
export async function claim(who) {
  const d = await load();
  if (!d.ok) return { error: 'store' };
  const next = pickNext(d.tasks, who);
  if (!next) return { task: null };
  next.status = 'running';
  next.updated = Date.now();
  next.claimed = next.updated;
  await save(d);
  return { task: next };
}

/**
 * Whether he asked this task to stop. The work itself reads it between stages, so a stop is a real stop
 * and not a label on a record that keeps running. The browser call in flight cannot be interrupted, so
 * the work ends at the next checkpoint it reaches.
 */
export async function stopAsked(id, who) {
  if (!id) return false;
  try {
    const d = await load();
    if (!d.ok) return false;
    const owners = who instanceof Set ? who : ownersOf(who);
    const t = d.tasks.find((x) => x.id === id && mineOf(x, owners));
    return !!(t && t.stop);
  } catch (e) { return false; }
}

/**
 * Whether one record can be stopped at all. A waiting task is called off outright; a running one gets
 * the stop flag above, because the work in flight lives inside the request that started it.
 */
export function cancelRefused(t) {
  return !!(t && (t.status === 'running' || t.status === 'needs_approval'));
}

/**
 * The task a pump should run next: the oldest one that is still waiting, for this owner, and never one he
 * called off. Oldest first, so a queue drains in the order he asked.
 */
export function pickNext(rows, who) {
  const owners = who instanceof Set ? who : ownersOf(who);
  const waiting = (Array.isArray(rows) ? rows : [])
    .filter((t) => t && t.status === 'queued' && !t.canceled && mine(t, owners))
    .sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
  return waiting[0] || null;
}

/**
 * Whose records count as this account's. The owner arrives under more than one name — the app's own uid,
 * the phone number the server uses for the pump, and the account minted for his email — so ownership is
 * compared against a set, never one string. Without this the queue belonged to nobody and never ran.
 */
export function ownersOf(who) {
  const list = Array.isArray(who) ? who : [who];
  return new Set(list.map((x) => String(x == null ? '' : x)).filter((x) => x.length > 0));
}

/** True when this record belongs to one of those owners. An empty set means "no filtering". */
export function mine(t, owners) {
  if (!t) return false;
  if (!owners || owners.size === 0) return true;
  return owners.has(String(t.who == null ? '' : t.who));
}

const mineOf = mine;

/** The host part of a site, so a task and a learned profile are compared on the same thing. */
export function hostOf(site) {
  return String(site || '')
    .replace(/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//, '')
    .replace(/^www\./i, '')
    .replace(/\/.*$/, '')
    .toLowerCase()
    .slice(0, 120);
}

/**
 * The task the phone should run itself: the oldest waiting one whose site it has a learned profile and a
 * saved password for. Work on any other site is not the phone's to take, so the server keeps it.
 */
export function pickLocal(rows, who, sites) {
  const can = new Set((Array.isArray(sites) ? sites : []).map(hostOf).filter((x) => x.length > 0));
  if (can.size === 0) return null;
  const owners = who instanceof Set ? who : ownersOf(who);
  const waiting = (Array.isArray(rows) ? rows : [])
    .filter((t) => t && t.status === 'queued' && !t.canceled && mine(t, owners))
    .filter((t) => can.has(hostOf(t.site)))
    .sort((a, b) => Number(a.at || 0) - Number(b.at || 0));
  return waiting[0] || null;
}

/** Claim a task for the phone, so the server's own pump does not start the same work. */
export async function claimLocal(who, sites) {
  const d = await load();
  if (!d.ok) return { error: 'store' };
  const next = pickLocal(d.tasks, who, sites);
  if (!next) return { task: null };
  next.status = 'running';
  next.updated = Date.now();
  next.claimed = next.updated;
  next.by = 'app';
  await save(d);
  return { task: next };
}

/**
 * What the phone found. Only a task that is still this account's can be finished, and the record says the
 * work ran on his phone, which is where the site's password lives.
 */
export async function finish(id, who, out) {
  const d = await load();
  if (!d.ok) return { error: 'store' };
  const owners = who instanceof Set ? who : ownersOf(who);
  const t = d.tasks.find((x) => x.id === id && mine(x, owners));
  if (!t) return { error: 'not found' };
  const o = out || {};
  const said = String(o.result || (o.ok ? 'تم.' : 'مفيش رد من الموقع.')).slice(0, 240);
  // A phone that could not finish is not the end of the work: the server can still drive a browser for
  // it, so the task goes back in the queue once. A second failure is a real answer, not a retry loop.
  if (!o.ok && Number(t.tries || 0) < 1) {
    t.status = 'queued';
    t.tries = Number(t.tries || 0) + 1;
    t.result = '';
    t.note = said;
    t.by = 'app';
    t.updated = Date.now();
    await save(d);
    return { task: t, requeued: true };
  }
  t.status = o.ok ? 'done' : 'failed';
  t.result = said;
  if (o.url) t.url = String(o.url).slice(0, 300);
  t.by = 'app';
  t.updated = Date.now();
  await save(d);
  return { task: t };
}

/** A fresh record for work he asked to try again: same site and sentence, waiting its turn. */
export function requeueCopy(t, now, id) {
  return Object.assign({}, t, {
    id, at: now, updated: now, status: 'queued', result: '', url: '', canceled: false, from: t && t.id,
  });
}

export async function cancel(id, who) {
  const d = await load();
  const owners = who instanceof Set ? who : ownersOf(who);
  const t = d.tasks.find((x) => x.id === id && mineOf(x, owners));
  if (!t) return null;
  // A running task cannot be torn out of the request that started it, but it can be told to stop: this
  // flag is read at every checkpoint the work passes, and the work ends there and says so.
  if (t.status === 'running') {
    t.stop = true;
    t.updated = Date.now();
    await save(d);
    return { task: t, stopping: true };
  }
  if (cancelRefused(t)) return { refused: t.status, task: t };
  // A canceled queued task is never picked up by the runner: this flag is what the runner checks.
  t.canceled = true;
  t.status = 'canceled';
  t.updated = Date.now();
  await save(d);
  return t;
}
