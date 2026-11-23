// Local storage (IndexedDB via Dexie). Everything lives on the device.
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import seed from './seed.json';
import { newCardState, rate, State, weakness, strengthOf } from './srs';
import { unitsOf, keyOf } from './cards';
import { normAr, uuid } from './arabic';

export let db = null;
export let memoryOnly = false;

const SCHEMA_V1 = {
  entries: 'id, kind, collection, createdAt',
  cards: 'id, entryId, due, state',
  logs: '++id, cardId, entryId, at',
  meta: 'key',
};

// v2 adds sync: globally unique log ids, a "synced" flag, and an outbox of local changes to push.
const SCHEMA_V2 = {
  ...SCHEMA_V1,
  logs: '++id, &uid, cardId, entryId, at, synced',
  outbox: 'key',
};

// Starter entries you never edited still carry the seed's timestamp. They only fill gaps when
// syncing, so they can't override (or resurrect) anything changed on the laptop.
const SEED_TIMES = new Map(seed.entries.map((e) => [e.id, e.updatedAt]));
const isPristineSeed = (e) => SEED_TIMES.get(e.id) === e.updatedAt;

function make(opts) {
  const d = new Dexie('quran-vocab', opts);
  d.version(1).stores(SCHEMA_V1);
  d.version(2).stores(SCHEMA_V2).upgrade(async (tx) => {
    const meta = tx.table('meta');
    let dev = (await meta.get('deviceId'))?.value;
    if (!dev) { dev = uuid().slice(0, 8); await meta.put({ key: 'deviceId', value: dev }); }
    await tx.table('logs').toCollection().modify((l) => { l.uid = `${dev}-${l.id}`; l.synced = 0; });
    // Everything edited before sync existed must be offered to the laptop on the first sync.
    const now = Date.now();
    const entries = await tx.table('entries').toArray();
    const cards = await tx.table('cards').toArray();
    await tx.table('outbox').bulkPut([
      ...entries.map((e) => ({ key: `e:${e.id}`, at: now, baseSeq: 0, seed: isPristineSeed(e) })),
      ...cards.filter((c) => c.s?.state !== 0).map((c) => ({ key: `c:${c.id}`, at: now })),
    ]);
    await tx.table('cards').toCollection().modify((c) => { c.mtime = c.s?.last_review || 0; });
  });
  return d;
}

let deviceIdCache = null;
export async function deviceId() {
  if (deviceIdCache) return deviceIdCache;
  let dev = (await db.meta.get('deviceId'))?.value;
  if (!dev) { dev = uuid().slice(0, 8); await db.meta.put({ key: 'deviceId', value: dev }); }
  deviceIdCache = dev;
  return dev;
}

// Record that something changed locally and needs pushing. Listeners (auto-sync) get poked.
const outboxListeners = new Set();
export function onOutbox(fn) { outboxListeners.add(fn); return () => outboxListeners.delete(fn); }
async function mark(rows) {
  if (!rows.length) return;
  await db.outbox.bulkPut(rows.map((r) => ({ at: Date.now(), ...r })));
  setTimeout(() => outboxListeners.forEach((f) => f()), 0);
}

export async function openDb({ skipSeed = false } = {}) {
  try {
    db = make();
    await db.open();
  } catch (e) {
    // Some preview sandboxes block IndexedDB; fall back to memory so the app still runs.
    console.warn('IndexedDB unavailable, using memory', e);
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    db = make({ indexedDB, IDBKeyRange });
    await db.open();
    memoryOnly = true;
  }
  try {
    if (navigator.storage?.persist) await navigator.storage.persist();
  } catch { /* not critical */ }
  await deviceId();
  if (!skipSeed) await seedIfEmpty();
  return { memoryOnly };
}

// Starter data (your two Notion files). Marked "seed" so it never overrides anything during sync.
export async function seedIfEmpty() {
  const seeded = await db.meta.get('seeded');
  if (seeded) return false;
  await importPack(seed, { keepIds: true, seed: true });
  await db.meta.put({ key: 'seeded', value: Date.now() });
  return true;
}

/* ---------------- settings ---------------- */

export const DEFAULTS = {
  newPerDay: 15,
  retention: 0.9,
  maxInterval: 3650,
  showContext: true,
  theme: 'system',
  arSize: 'm',
  newOrder: 'added',
  lastExport: null,
};

export async function getSettings() {
  const r = await db.meta.get('settings');
  return { ...DEFAULTS, ...(r?.value || {}) };
}

export async function saveSettings(patch) {
  const v = { ...(await getSettings()), ...patch };
  await db.meta.put({ key: 'settings', value: v });
  return v;
}

export function useSettings() {
  return useLiveQuery(() => getSettings(), [], null);
}

/* ---------------- days ---------------- */

// A study "day" starts at 4am, like Anki, so late-night reviews count for the same day.
export function dayStart(t = Date.now()) {
  const d = new Date(t);
  d.setHours(4, 0, 0, 0);
  if (t < +d) d.setDate(d.getDate() - 1);
  return +d;
}

export function dayEnd(t = Date.now()) {
  const d = new Date(dayStart(t));
  d.setDate(d.getDate() + 1);
  return +d;
}

/* ---------------- entries & cards ---------------- */

export async function syncCards(entry) {
  const units = unitsOf(entry);
  const existing = await db.cards.where('entryId').equals(entry.id).toArray();
  const byId = new Map(existing.map((c) => [c.id, c]));
  const keep = new Set();
  const put = [];
  units.forEach((u, i) => {
    const id = `${entry.id}:${u.itemId}`;
    keep.add(id);
    const newOrder = (entry.createdAt || Date.now()) * 1000 + i;
    const c = byId.get(id);
    if (!c) {
      const s = newCardState();
      put.push({ id, entryId: entry.id, itemId: u.itemId, s, due: s.due, state: s.state, suspended: !u.study, newOrder, addedAt: Date.now(), mtime: 0 });
    } else if (c.suspended !== !u.study || c.newOrder !== newOrder) {
      put.push({ ...c, suspended: !u.study, newOrder });
    }
  });
  const del = existing.filter((c) => !keep.has(c.id)).map((c) => c.id);
  if (put.length) await db.cards.bulkPut(put);
  if (del.length) await db.cards.bulkDelete(del);
}

export async function saveEntry(entry, { fromSync = false } = {}) {
  const e = fromSync ? { ...entry } : { ...entry, updatedAt: Date.now() };
  if (!e.createdAt) e.createdAt = Date.now();
  await db.transaction('rw', db.entries, db.cards, db.outbox, async () => {
    await db.entries.put(e);
    await syncCards(e);
    if (!fromSync) await mark([{ key: `e:${e.id}`, baseSeq: e._seq || 0 }]);
  });
  return e;
}

export async function deleteEntry(id, { fromSync = false } = {}) {
  await db.transaction('rw', db.entries, db.cards, db.logs, db.outbox, async () => {
    const old = await db.entries.get(id);
    await db.entries.delete(id);
    await db.cards.where('entryId').equals(id).delete();
    if (!fromSync) {
      await db.logs.where('entryId').equals(id).delete();
      await mark([{ key: `e:${id}`, baseSeq: old?._seq || 0, deleted: true }]);
    }
  });
}

// Fields that are yours. Imported word packs (generated content) never overwrite them.
const USER_FIELDS = ['notes', 'myGloss', 'study'];
const USER_ITEM_FIELDS = ['note', 'myGloss', 'study'];

function mergeUserFields(incoming, existing) {
  const out = { ...incoming };
  for (const f of USER_FIELDS) if (existing[f] !== undefined && existing[f] !== '') out[f] = existing[f];
  if (!incoming.flag && existing.flag) out.flag = existing.flag;
  const keepItems = (newItems = [], oldItems = []) => {
    const old = new Map(oldItems.map((x) => [x.id, x]));
    return newItems.map((it) => {
      const o = old.get(it.id);
      if (!o) return it;
      const m = { ...it };
      for (const f of USER_ITEM_FIELDS) if (o[f] !== undefined && o[f] !== '') m[f] = o[f];
      return m;
    });
  };
  if (incoming.related) out.related = keepItems(incoming.related, existing.related);
  if (incoming.blocks) {
    const oldBlocks = new Map((existing.blocks || []).map((b) => [b.id, b]));
    out.blocks = incoming.blocks.map((b) => ({ ...b, items: keepItems(b.items, oldBlocks.get(b.id)?.items) }));
  }
  return out;
}

// Word packs: new entries are added; entries you already have are updated with the pack's
// content but keep your notes/glosses/card switches. Entries you edited after the pack was made are left alone.
export async function importPack(pack, { keepIds = false, seed = false } = {}) {
  let added = 0;
  let updated = 0;
  let skipped = 0;
  const marks = [];
  await db.transaction('rw', db.entries, db.cards, db.outbox, async () => {
    const existing = await db.entries.toArray();
    const byId = new Map(existing.map((e) => [e.id, e]));
    const byKey = new Map(existing.map((e) => [keyOf(e, normAr), e]));
    const base = Date.now();
    for (const [i, raw] of (pack.entries || []).entries()) {
      if (!raw || !raw.kind) continue;
      const old = byId.get(raw.id) || byKey.get(keyOf(raw, normAr));
      if (old) {
        const packTime = raw.updatedAt || pack.createdAt || 0;
        if (seed || pack.addOnly || old.updatedAt > packTime) { skipped++; continue; }
        const e = { ...mergeUserFields({ ...raw, id: old.id, createdAt: old.createdAt }, old), _seq: old._seq, updatedAt: Date.now() };
        await db.entries.put(e);
        await syncCards(e);
        marks.push({ key: `e:${e.id}`, baseSeq: old._seq || 0 });
        updated++;
        continue;
      }
      const e = {
        ...raw,
        id: raw.id || uuid(),
        createdAt: keepIds && raw.createdAt ? raw.createdAt : base + i,
        updatedAt: keepIds && raw.updatedAt ? raw.updatedAt : base + i,
      };
      delete e._seq;
      await db.entries.put(e);
      await syncCards(e);
      byId.set(e.id, e);
      byKey.set(keyOf(e, normAr), e);
      marks.push({ key: `e:${e.id}`, baseSeq: 0, seed });
      added++;
    }
  });
  await mark(marks);
  return { added, updated, skipped };
}

/* ---------------- reviewing ---------------- */

export async function reviewCard(card, grade, settings) {
  const now = new Date();
  const { s } = rate(settings, card.s, grade, now);
  const next = { ...card, s, due: s.due, state: s.state, mtime: +now };
  const dev = await deviceId();
  let logId;
  await db.transaction('rw', db.cards, db.logs, db.outbox, async () => {
    await db.cards.put(next);
    logId = await db.logs.add({
      uid: `${dev}-${uuid().slice(0, 13)}`, synced: 0,
      cardId: card.id, entryId: card.entryId, at: +now, rating: grade,
      state: card.s.state, nextDue: s.due, stability: s.stability, difficulty: s.difficulty,
    });
    await mark([{ key: `c:${card.id}` }]);
  });
  return { card: next, logId };
}

export async function undoReview({ prev, logId }) {
  await db.transaction('rw', db.cards, db.logs, db.outbox, async () => {
    await db.cards.put({ ...prev, mtime: Date.now() });
    await db.logs.delete(logId);
    await mark([{ key: `c:${prev.id}` }]);
  });
}

async function newIntroducedToday(now) {
  const logs = await db.logs.where('at').aboveOrEqual(dayStart(now)).toArray();
  return new Set(logs.filter((l) => l.state === State.New).map((l) => l.cardId)).size;
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export async function buildQueue(settings, mode = 'normal', arg) {
  const now = Date.now();
  if (mode === 'weak') {
    const cards = (await db.cards.toArray()).filter((c) => !c.suspended && c.state !== State.New);
    return cards
      .map((c) => [weakness(settings, c.s, new Date(now)), c])
      .sort((a, b) => b[0] - a[0])
      .slice(0, 20)
      .map((x) => x[1]);
  }
  if (mode === 'entry') {
    const cards = await db.cards.where('entryId').equals(arg).toArray();
    return cards.filter((c) => !c.suspended).sort((a, b) => a.newOrder - b.newOrder);
  }
  const end = dayEnd(now);
  const due = (await db.cards.where('due').belowOrEqual(end).toArray()).filter((c) => !c.suspended && c.state !== State.New);
  const learning = due.filter((c) => c.state !== State.Review && c.due <= now + 20 * 60000).sort((a, b) => a.due - b.due);
  const reviews = due.filter((c) => c.state === State.Review).sort((a, b) => a.due - b.due);
  const left = Math.max(0, settings.newPerDay - (await newIntroducedToday(now)));
  let fresh = [];
  if (left > 0) {
    fresh = (await db.cards.where('state').equals(State.New).toArray()).filter((c) => !c.suspended);
    if (settings.newOrder === 'random') {
      const day = dayStart(now);
      fresh.sort((a, b) => hashStr(a.id + day) - hashStr(b.id + day));
    } else fresh.sort((a, b) => a.newOrder - b.newOrder);
    fresh = fresh.slice(0, left);
  }
  // Spread new cards through the reviews instead of dumping them at the end.
  const out = [...learning];
  const every = fresh.length ? Math.max(1, Math.floor(reviews.length / fresh.length)) : 0;
  let ni = 0;
  reviews.forEach((r, i) => {
    out.push(r);
    if (every && (i + 1) % every === 0 && ni < fresh.length) out.push(fresh[ni++]);
  });
  while (ni < fresh.length) out.push(fresh[ni++]);
  return out;
}

/* ---------------- stats ---------------- */

export async function todayStats(settings) {
  const now = Date.now();
  const start = dayStart(now);
  const end = dayEnd(now);
  const [cards, entries, logsToday, recent] = await Promise.all([
    db.cards.toArray(),
    db.entries.toArray(),
    db.logs.where('at').aboveOrEqual(start).toArray(),
    db.logs.where('at').aboveOrEqual(now - 400 * 864e5).toArray(),
  ]);
  const active = cards.filter((c) => !c.suspended);
  const reviewed = active.filter((c) => c.state !== State.New);
  const dueNow = reviewed.filter((c) => (c.state === State.Review ? c.due <= end : c.due <= now + 20 * 60000)).length;
  const newToday = new Set(logsToday.filter((l) => l.state === State.New).map((l) => l.cardId)).size;
  const newTotal = active.length - reviewed.length;
  const newAvail = Math.max(0, Math.min(settings.newPerDay - newToday, newTotal));
  const strength = { new: 0, learning: 0, weak: 0, okay: 0, strong: 0 };
  for (const c of active) strength[strengthOf(c.s)]++;
  const endTomorrow = dayEnd(end);
  const tomorrow = reviewed.filter((c) => c.due > end && c.due <= endTomorrow).length;
  const week = reviewed.filter((c) => c.due > end && c.due <= end + 6 * 864e5).length;
  const future = reviewed.filter((c) => c.due > now).map((c) => c.due);
  const nextDue = future.length ? Math.min(...future) : null;

  const days = new Set(recent.map((l) => dayStart(l.at)));
  let streak = 0;
  let d = start;
  if (!days.has(d)) {
    const y = new Date(d);
    y.setDate(y.getDate() - 1);
    d = +y;
  }
  while (days.has(d)) {
    streak++;
    const y = new Date(d);
    y.setDate(y.getDate() - 1);
    d = dayStart(+y + 5 * 3600e3);
  }

  const colMap = new Map();
  for (const e of entries) {
    const c = colMap.get(e.collection) || { name: e.collection, entries: 0, cards: 0 };
    c.entries++;
    colMap.set(e.collection, c);
  }
  const entryCol = new Map(entries.map((e) => [e.id, e.collection]));
  for (const c of active) {
    const col = colMap.get(entryCol.get(c.entryId));
    if (col) col.cards++;
  }
  const sinceExport = settings.lastExport ? await db.logs.where('at').above(settings.lastExport).count() : recent.length;
  return {
    dueNow, newAvail, newTotal, reviewedToday: logsToday.length, strength, tomorrow, week, nextDue, streak,
    collections: [...colMap.values()], flagged: entries.filter((e) => e.flag).length,
    totalCards: active.length, totalEntries: entries.length, sinceExport,
  };
}

/* ---------------- backup ---------------- */

export async function makeBackup() {
  const [entries, cards, logs, settings] = await Promise.all([
    db.entries.toArray(), db.cards.toArray(), db.logs.toArray(), getSettings(),
  ]);
  return { app: 'quran-vocab', type: 'backup', version: 1, exportedAt: new Date().toISOString(), entries, cards, logs, settings };
}

export async function restoreBackup(data) {
  const dev = await deviceId();
  const now = Date.now();
  await db.transaction('rw', db.entries, db.cards, db.logs, db.meta, db.outbox, async () => {
    await Promise.all([db.entries.clear(), db.cards.clear(), db.logs.clear(), db.outbox.clear()]);
    const settings = (await db.meta.get('settings'))?.value || {};
    await db.entries.bulkPut(data.entries || []);
    await db.cards.bulkPut((data.cards || []).map((c) => ({ ...c, mtime: c.mtime ?? c.s?.last_review ?? 0 })));
    await db.logs.bulkAdd((data.logs || []).map(({ id, ...l }, i) => ({ ...l, uid: l.uid || `${dev}-r${now}-${i}`, synced: 0 })));
    // Keep this device's sync pairing; take study/look settings from the backup.
    if (data.settings) await db.meta.put({ key: 'settings', value: { ...DEFAULTS, ...data.settings, sync: settings.sync } });
    await db.meta.put({ key: 'seeded', value: now });
    await db.outbox.bulkPut([
      ...(data.entries || []).map((e) => ({ key: `e:${e.id}`, at: now, baseSeq: e._seq || 0, seed: isPristineSeed(e) })),
      ...(data.cards || []).map((c) => ({ key: `c:${c.id}`, at: now })),
    ]);
  });
  setTimeout(() => outboxListeners.forEach((f) => f()), 0);
}

export async function resetProgress() {
  const now = Date.now();
  await db.transaction('rw', db.cards, db.logs, db.outbox, async () => {
    const cards = await db.cards.toArray();
    await db.cards.bulkPut(cards.map((c) => {
      const s = newCardState();
      return { ...c, s, due: s.due, state: s.state, mtime: now };
    }));
    await db.logs.clear();
    await mark(cards.map((c) => ({ key: `c:${c.id}` })));
  });
}

// Wipes this device only. If sync is set up, the next sync brings everything back from the laptop.
export async function deleteEverything() {
  await db.transaction('rw', db.entries, db.cards, db.logs, db.meta, db.outbox, async () => {
    await Promise.all([db.entries.clear(), db.cards.clear(), db.logs.clear(), db.outbox.clear()]);
    await db.meta.put({ key: 'seeded', value: Date.now() });
    await db.meta.put({ key: 'lastSeq', value: 0 });
  });
}

/* ---------------- Qur'an root library ---------------- */

const isLocked = (e) => (e.blocks || []).every((b) => (b.items || []).every((it) => it.study === false));

export async function libraryState() {
  const roots = (await db.entries.where('kind').equals('root').toArray()).filter((e) => e.generated);
  const locked = roots.filter(isLocked).sort((a, b) => a.rank - b.rank);
  return { total: roots.length, unlocked: roots.length - locked.length, next: locked.slice(0, 3) };
}

export async function importLibrary() {
  const res = await fetch('./data/roots-pack.json');
  if (!res.ok) throw new Error('Root library file not found in this build.');
  return importPack(await res.json(), { keepIds: true });
}

// Switch on the flashcards of the next n most frequent roots that are still off.
export async function unlockNextRoots(n) {
  const roots = (await db.entries.where('kind').equals('root').toArray()).filter((e) => e.generated && isLocked(e));
  const pick = roots.sort((a, b) => a.rank - b.rank).slice(0, n);
  for (const e of pick) {
    await saveEntry({ ...e, blocks: e.blocks.map((b) => ({ ...b, items: b.items.map((it) => ({ ...it, study: true })) })) });
  }
  return pick;
}
