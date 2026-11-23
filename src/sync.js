// Sync with the laptop ("desk") server.
//
// Who owns what: entries (content) can be edited anywhere; the newest edit wins and a clashing
// older edit is saved on the laptop, never silently lost. Cards keep whichever version was
// reviewed/changed most recently. Review logs are append-only and merged by their unique id.
import { db, saveEntry, deleteEntry, seedIfEmpty, deviceId, onOutbox, getSettings } from './db';
import { httpJson } from './platform';

let desk = null; // { url, token } when this page is served by the laptop server
export const isDesk = () => !!desk;
export function setDesk(cfg) {
  desk = cfg;
  if (cfg) document.documentElement.dataset.desk = '1';
}

// Called before the database opens: is this page running from the laptop server?
export async function detectDesk() {
  if (typeof location === 'undefined' || !/^https?:$/.test(location.protocol)) return null;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const r = await fetch('/api/local-token', { signal: ctrl.signal });
    clearTimeout(t);
    if (!r.ok) return null;
    const j = await r.json();
    return j?.token ? { url: location.origin, token: j.token } : null;
  } catch {
    return null;
  }
}

export function normalizeUrl(input = '') {
  let u = input.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  if (!/:\d+$/.test(u.replace(/^https?:\/\//i, ''))) u += ':5179';
  return u;
}

export const normalizeCode = (c = '') => c.toUpperCase().replace(/[^A-Z0-9]/g, '');

async function config() {
  if (desk) return desk;
  const s = await getSettings();
  return s.sync?.url && s.sync?.token ? s.sync : null;
}

export async function syncConfigured() {
  return !!(await config());
}

function api(cfg, method, path, body, timeout) {
  return httpJson(method, `${cfg.url}${path}`, cfg.token, body, timeout);
}

export async function testConnection(cfg) {
  return api({ url: normalizeUrl(cfg.url), token: normalizeCode(cfg.token) }, 'GET', '/api/hello', undefined, 6000);
}

export async function deskInfo() {
  const r = await fetch('/api/info');
  if (!r.ok) throw new Error('Could not read laptop info');
  return r.json();
}

async function setStatus(st) {
  await db.meta.put({ key: 'syncStatus', value: { at: Date.now(), ...st } });
}

let running = null;
export function syncNow(opts = {}) {
  if (!running) running = doSync(opts).finally(() => { running = null; });
  return running;
}

function chunk(arr, n) {
  const out = [];
  for (let i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n));
  return out.length ? out : [[]];
}

async function doSync({ timeout = 15000 } = {}) {
  const cfg = await config();
  if (!cfg) throw new Error('Sync is not set up yet.');
  const dev = await deviceId();
  try {
    /* ---- push ---- */
    const out = await db.outbox.toArray();
    const entries = [];
    const cards = [];
    for (const o of out) {
      if (o.key.startsWith('e:')) {
        const id = o.key.slice(2);
        const e = await db.entries.get(id);
        if (e) entries.push({ id, entry: e, baseSeq: o.baseSeq ?? e._seq ?? 0, seed: !!o.seed });
        else entries.push({ id, deleted: true, baseSeq: o.baseSeq || 0 });
      } else if (o.key.startsWith('c:')) {
        const c = await db.cards.get(o.key.slice(2));
        if (c) cards.push(c);
      }
    }
    const logs = await db.logs.where('synced').equals(0).toArray();
    const pushLogs = logs.map(({ id, synced, ...l }) => l);
    const batches = Math.max(Math.ceil(entries.length / 400), Math.ceil(cards.length / 2000), Math.ceil(pushLogs.length / 4000), 1);
    const eB = chunk(entries, Math.ceil(entries.length / batches) || 1);
    const cB = chunk(cards, Math.ceil(cards.length / batches) || 1);
    const lB = chunk(pushLogs, Math.ceil(pushLogs.length / batches) || 1);
    let conflicts = 0;
    if (entries.length || cards.length || pushLogs.length) {
      for (let i = 0; i < batches; i++) {
        const r = await api(cfg, 'POST', '/api/push', { device: dev, entries: eB[i] || [], cards: cB[i] || [], logs: lB[i] || [] }, timeout);
        conflicts += r.conflicts || 0;
      }
    }
    await db.transaction('rw', db.outbox, db.logs, async () => {
      for (const o of out) {
        const cur = await db.outbox.get(o.key);
        if (cur && cur.at === o.at) await db.outbox.delete(o.key);
      }
      if (logs.length) await db.logs.where('uid').anyOf(logs.map((l) => l.uid)).modify({ synced: 1 });
    });

    /* ---- pull ---- */
    let since = (await db.meta.get('lastSeq'))?.value || 0;
    const pulled = { entries: 0, cards: 0, logs: 0 };
    for (let guard = 0; guard < 1000; guard++) {
      const r = await api(cfg, 'GET', `/api/pull?since=${since}&limit=3000`, undefined, Math.max(timeout, 30000));
      await applyPull(r);
      pulled.entries += r.entries.length;
      pulled.cards += r.cards.length;
      pulled.logs += r.logs.length;
      since = r.next;
      await db.meta.put({ key: 'lastSeq', value: since });
      if (!r.more) break;
    }

    // First run on the laptop with an empty data folder: load the starter data and push it.
    if (desk && (await db.entries.count()) === 0) await seedIfEmpty();

    await setStatus({ ok: true, pushed: { entries: entries.length, cards: cards.length, logs: pushLogs.length }, pulled, conflicts });
    return { pushed: { entries: entries.length, cards: cards.length, logs: pushLogs.length }, pulled, conflicts };
  } catch (e) {
    await setStatus({ ok: false, error: e.message || String(e) });
    throw e;
  }
}

async function applyPull(r) {
  const pending = new Set((await db.outbox.toArray()).map((o) => o.key));
  if (r.entries.length) {
    await db.transaction('rw', db.entries, db.cards, db.logs, db.outbox, async () => {
      for (const e of r.entries) {
        if (pending.has(`e:${e.id}`)) continue; // changed here mid-sync; next sync settles it
        if (e._deleted) {
          if (await db.entries.get(e.id)) await deleteEntry(e.id, { fromSync: true });
        } else {
          await saveEntry(e, { fromSync: true });
        }
      }
    });
  }
  if (r.cards.length) {
    await db.transaction('rw', db.cards, db.entries, async () => {
      for (const c of r.cards) {
        if (pending.has(`c:${c.id}`)) continue;
        const { _seq, ...card } = c;
        const local = await db.cards.get(c.id);
        if (!local) {
          if (await db.entries.get(c.entryId)) await db.cards.put(card);
        } else if ((card.mtime || 0) > (local.mtime || 0)) {
          await db.cards.put({ ...card, suspended: local.suspended, newOrder: local.newOrder });
        }
      }
    });
  }
  if (r.logs.length) {
    const uids = r.logs.map((l) => l.uid);
    const have = new Set((await db.logs.where('uid').anyOf(uids).toArray()).map((l) => l.uid));
    const add = r.logs.filter((l) => !have.has(l.uid)).map(({ _seq, id, ...l }) => ({ ...l, synced: 1 }));
    if (add.length) await db.logs.bulkAdd(add);
  }
}

// Background sync: laptop syncs right after every change and every 15 s; the phone syncs on
// open/resume and a few seconds after changes, backing off when the laptop isn't reachable.
export function startAutoSync() {
  let timer = null;
  let backoffUntil = 0;
  const run = async () => {
    if (!(await config())) return;
    if (!desk && Date.now() < backoffUntil) return;
    try {
      await syncNow({ timeout: desk ? 15000 : 4000 });
      backoffUntil = 0;
    } catch {
      backoffUntil = Date.now() + 2 * 60000;
    }
  };
  const kick = (delay) => {
    clearTimeout(timer);
    timer = setTimeout(run, delay);
  };
  const off = onOutbox(() => kick(desk ? 800 : 4000));
  const onVis = () => {
    if (!document.hidden) { backoffUntil = 0; kick(300); }
  };
  document.addEventListener('visibilitychange', onVis);
  const iv = desk ? setInterval(() => kick(0), 15000) : null;
  kick(300);
  return () => {
    off();
    clearTimeout(timer);
    if (iv) clearInterval(iv);
    document.removeEventListener('visibilitychange', onVis);
  };
}
