// Local storage (IndexedDB via Dexie). Version 3: roots only.
//
//  roots   one record per root you've touched: studying on/off, your notes, your meanings,
//          forms you switched off. Roots you never touched have no record (= not started).
//  cards   one per Qur'anic form of a root you've studied. Kept when you pause a root.
//  logs    one per practice answer (plus undo / reset markers). Word colours come from these;
//          see strength.js.
import Dexie from 'dexie';
import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { computeStrengths } from './strength';
import { uuid } from './arabic';
import { loadQuran } from './quran';
import { parseGroups } from './groups';

export let db = null;
export let memoryOnly = false;

const NAME = 'quran-vocab-3';
const SCHEMA = {
  roots: 'id, studying, updatedAt',
  cards: 'id, rootId, due, state',
  logs: '++id, &uid, cardId, rootId, at, synced',
  meta: 'key',
  outbox: 'key',
};

function make(opts) {
  const d = new Dexie(NAME, opts);
  d.version(1).stores(SCHEMA);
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

const outboxListeners = new Set();
export function onOutbox(fn) { outboxListeners.add(fn); return () => outboxListeners.delete(fn); }
const poke = () => setTimeout(() => outboxListeners.forEach((f) => f()), 0);
async function mark(rows) {
  if (!rows.length) return;
  await db.outbox.bulkPut(rows.map((r) => ({ at: Date.now(), ...r })));
  poke();
}

export async function openDb() {
  try {
    db = make();
    await db.open();
  } catch (e) {
    console.warn('IndexedDB unavailable, using memory', e);
    const { indexedDB, IDBKeyRange } = await import('fake-indexeddb');
    db = make({ indexedDB, IDBKeyRange });
    await db.open();
    memoryOnly = true;
  }
  if (!memoryOnly) {
    // Fresh start: the old word-based database (version 2) is removed.
    Dexie.delete('quran-vocab').catch(() => {});
    try { if (navigator.storage?.persist) await navigator.storage.persist(); } catch { /* fine */ }
  }
  await deviceId();
  return { memoryOnly };
}

/* ---------------- settings ---------------- */

export const DEFAULTS = {
  showContext: true,
  theme: 'system',
  arSize: 'm',
  rootSort: 'freq-desc',
  lastExport: null,
  sync: null,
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

/* ---------------- roots & cards ---------------- */

// Cards no longer carry a schedule. New ones still get an empty one so a phone that hasn't
// updated yet doesn't trip over them.
const emptyState = (now = Date.now()) => ({
  due: now, stability: 0, difficulty: 0, elapsed_days: 0, scheduled_days: 0, learning_steps: 0, reps: 0, lapses: 0, state: 0, last_review: null,
});

export const blankRoot = (id) => ({ id, studying: false, startedAt: null, forms: {}, notes: '', myTitle: '', updatedAt: 0 });

export async function getRoot(id) {
  return (await db.roots.get(id)) || blankRoot(id);
}

// Meaning groups (big roots): state.groups = [{ id, title, notes, on }] in display order, and
// state.forms[lemma].group = group id. A form whose group is switched off isn't studied.
export function groupOf(state, lemma) {
  const gid = state?.forms?.[lemma]?.group;
  return gid ? (state.groups || []).find((g) => g.id === gid) || null : null;
}

export function formActive(state, lemma) {
  if (!state?.studying || state.forms?.[lemma]?.off) return false;
  const g = groupOf(state, lemma);
  return !g || g.on !== false;
}

// Make sure every Qur'anic form of a studied root has a card; pause cards of paused roots/forms/groups.
// Needs the Qur'an data, so callers load it *before* opening a transaction.
export async function syncCardsForRoot(state, q) {
  const r = q.rootByBw(state.id);
  if (!r) return;
  const existing = await db.cards.where('rootId').equals(state.id).toArray();
  const byId = new Map(existing.map((c) => [c.id, c]));
  const put = [];
  r.lemmas.forEach((li, i) => {
    const L = q.lemmas[li];
    const id = `${state.id}|${L.bw}`;
    const active = formActive(state, L.bw);
    const c = byId.get(id);
    if (!c) {
      if (!active) return;
      const s = emptyState();
      put.push({ id, rootId: state.id, lemma: L.bw, s, due: s.due, state: s.state, mtime: 0, suspended: false, order: (state.startedAt || Date.now()) * 100 + i });
    } else if (c.suspended !== !active) {
      put.push({ ...c, suspended: !active });
    }
  });
  if (put.length) await db.cards.bulkPut(put);
}

export async function saveRoot(state, { fromSync = false } = {}) {
  const q = await loadQuran();
  const st = fromSync ? { ...state } : { ...state, updatedAt: Date.now() };
  await db.transaction('rw', db.roots, db.cards, db.outbox, async () => {
    await db.roots.put(st);
    await syncCardsForRoot(st, q);
    if (!fromSync) await mark([{ key: `r:${st.id}`, baseSeq: st._seq || 0 }]);
  });
  return st;
}

export async function updateRoot(id, fn) {
  const cur = await getRoot(id);
  const next = fn(structuredClone(cur));
  return saveRoot(next);
}

export const setStudying = (id, on) => updateRoot(id, (r) => {
  r.studying = on;
  if (on && !r.startedAt) r.startedAt = Date.now();
  return r;
});

export const setFormOff = (id, lemma, off) => updateRoot(id, (r) => {
  r.forms = r.forms || {};
  r.forms[lemma] = { ...(r.forms[lemma] || {}), off };
  return r;
});

export const setFormMeaning = (id, lemma, text) => updateRoot(id, (r) => {
  r.forms = r.forms || {};
  r.forms[lemma] = { ...(r.forms[lemma] || {}), myMeaning: text };
  return r;
});

export const setRootText = (id, patch) => updateRoot(id, (r) => ({ ...r, ...patch }));

/* ---------------- meaning groups ---------------- */

const newGroupId = () => uuid().replace(/-/g, '').slice(0, 8);
const editGroup = (id, gid, fn) => updateRoot(id, (r) => {
  r.groups = (r.groups || []).map((g) => (g.id === gid ? fn({ ...g }) : g));
  return r;
});

export const setGroupOn = (id, gid, on) => editGroup(id, gid, (g) => ({ ...g, on }));
export const setGroupText = (id, gid, patch) => editGroup(id, gid, (g) => ({ ...g, ...patch }));

export async function addGroup(id, title = 'New group') {
  const gid = newGroupId();
  await updateRoot(id, (r) => {
    r.groups = [...(r.groups || []), { id: gid, title, notes: '', on: true }];
    return r;
  });
  return gid;
}

export const moveGroup = (id, gid, dir) => updateRoot(id, (r) => {
  const gs = [...(r.groups || [])];
  const i = gs.findIndex((g) => g.id === gid);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= gs.length) return r;
  [gs[i], gs[j]] = [gs[j], gs[i]];
  r.groups = gs;
  return r;
});

// Its forms become ungrouped; its notes are kept at the end of the root's notes, never thrown away.
export const deleteGroup = (id, gid) => updateRoot(id, (r) => {
  const g = (r.groups || []).find((x) => x.id === gid);
  if (!g) return r;
  r.groups = r.groups.filter((x) => x.id !== gid);
  for (const k of Object.keys(r.forms || {})) if (r.forms[k].group === gid) { const { group, ...rest } = r.forms[k]; r.forms[k] = rest; }
  if ((g.notes || '').trim()) r.notes = `${(r.notes || '').trim()}\n\n[From deleted group “${g.title}”]\n${g.notes.trim()}`.trim();
  return r;
});

export const setFormGroup = (id, lemma, gid) => updateRoot(id, (r) => {
  r.forms = r.forms || {};
  const { group, ...rest } = r.forms[lemma] || {};
  r.forms[lemma] = gid ? { ...rest, group: gid } : rest;
  return r;
});

// Replace a root's groups with a pasted plan (see groups.js). Groups whose title matches an
// existing one keep their id and on/off switch; otherwise only the first group starts switched on.
export const applyGroups = (id, plan) => updateRoot(id, (r) => putGroups(r, plan));

function putGroups(r, plan) {
  const old = new Map((r.groups || []).map((g) => [g.title.trim().toLowerCase(), g]));
  const hadGroups = old.size > 0;
  const groups = plan.groups.map((p, i) => {
    const prev = old.get(p.title.trim().toLowerCase());
    return { id: prev?.id || newGroupId(), title: p.title, notes: p.notes || prev?.notes || '', on: prev ? prev.on !== false : !hadGroups && i === 0 };
  });
  r.groups = groups;
  r.forms = r.forms || {};
  for (const k of Object.keys(r.forms)) { const { group, ...rest } = r.forms[k]; r.forms[k] = rest; }
  plan.groups.forEach((p, i) => p.lemmas.forEach((bw) => { r.forms[bw] = { ...(r.forms[bw] || {}), group: groups[i].id }; }));
  if (plan.overview.trim()) r.notes = plan.overview.trim();
  // Groups left out of the paste go away, but their notes are kept at the end of the root's notes.
  const kept = new Set(groups.map((g) => g.id));
  for (const g of old.values()) {
    if (!kept.has(g.id) && (g.notes || '').trim()) r.notes = `${(r.notes || '').trim()}\n\n[From removed group “${g.title}”]\n${g.notes.trim()}`.trim();
  }
  return r;
}

/* ---------------- roots file (add roots without touching anything else) ---------------- */
// Unlike a backup, which replaces everything, a roots file only adds:
//   { app: 'quran-vocab', type: 'roots', version: 1,
//     roots: [{ id, notes?, groups?, myTitle?, forms?: { [lemma]: { myMeaning } } }] }
// `groups` is a "Paste groups" block (see groups.js) for big roots; its overview becomes the notes.
// Roots you've never started are switched on, in file order, so their new forms come up in that
// order. Anything you already wrote (notes, title, meanings, groups) is kept; the file only fills
// what's empty. Paused roots stay paused.
export async function importRootsFile(data) {
  if (data?.app !== 'quran-vocab' || data.type !== 'roots') throw new Error('That isn’t a Quran Vocab roots file.');
  const q = await loadQuran();
  const base = Date.now();
  const res = { added: [], filled: [], keptNotes: [], skipped: [] };
  let n = 0;
  for (const p of data.roots || []) {
    const R = p?.id ? q.rootByBw(p.id) : null;
    if (!R) { res.skipped.push(`${p?.id ?? '?'} (not a root)`); continue; }
    const label = `#${R.rank} ${R.letters.replace(/ /g, '')}`;
    const cur = await getRoot(p.id);
    let next = structuredClone(cur);
    const fresh = !cur.startedAt;
    if (fresh) { next.studying = true; next.startedAt = base + n++; }
    const hadNotes = !!(cur.notes || '').trim();
    if (p.groups && !(cur.groups || []).length) {
      const plan = parseGroups(p.groups, q, p.id);
      if (plan.problems.length || plan.missing.length) {
        res.skipped.push(`${label} groups (${[...plan.problems, ...plan.missing.map((L) => `${L.ar} not in any group`)].join('; ')})`);
      } else {
        if (hadNotes) plan.overview = '';
        next = putGroups(next, plan);
      }
    }
    const notes = (p.notes || '').trim();
    if (notes && !hadNotes && !(next.notes || '').trim()) next.notes = notes;
    if ((hadNotes && notes && cur.notes.trim() !== notes) || (hadNotes && p.groups)) res.keptNotes.push(label);
    if (p.myTitle && !next.myTitle) next.myTitle = p.myTitle;
    for (const [lemma, f] of Object.entries(p.forms || {})) {
      if (!f?.myMeaning || !q.lemmaOf(p.id, lemma)) continue;
      next.forms = next.forms || {};
      if (!next.forms[lemma]?.myMeaning) next.forms[lemma] = { ...(next.forms[lemma] || {}), myMeaning: f.myMeaning };
    }
    await saveRoot(next);
    (fresh ? res.added : res.filled).push(label);
  }
  return res;
}

/* ---------------- reviewing ---------------- */

/* ---------------- practice ---------------- */

const logUid = async () => `${await deviceId()}-${uuid().slice(0, 13)}`;

// One 4-option answer. Returns its uid so it can be undone.
export async function logAnswer(card, ok) {
  const uid = await logUid();
  await db.logs.add({ uid, synced: 0, kind: 'quiz', cardId: card.id, rootId: card.rootId, at: Date.now(), ok: !!ok });
  poke();
  return uid;
}

// Undo is a record of its own rather than a delete, so an answer that already synced
// to the laptop is taken back there too.
export async function undoAnswer(uid) {
  await db.logs.add({ uid: await logUid(), synced: 0, kind: 'undo', ref: uid, at: Date.now() });
  poke();
}

// "Clear all colours": answers before this point stop counting, on every device.
export async function clearColours() {
  await db.logs.add({ uid: await logUid(), synced: 0, kind: 'reset', at: Date.now() });
  poke();
}

export function useStrengths() {
  const logs = useLiveQuery(() => db.logs.toArray(), [], null);
  return useMemo(() => (logs ? computeStrengths(logs) : null), [logs]);
}

// Words to practise: every switched-on word of the roots you're studying (or of one root / one
// meaning group). Never-practised words first, in the order you started them; then the rest,
// most mistakes first, shuffled within the same count. No limit.
export async function buildQueue(mode = 'all', arg, arg2) {
  const [all, logs, st] = await Promise.all([
    db.cards.toArray(), db.logs.toArray(), mode === 'group' ? db.roots.get(arg) : null,
  ]);
  let cards = all.filter((c) => !c.suspended);
  if (mode === 'root') cards = cards.filter((c) => c.rootId === arg);
  if (mode === 'group') cards = cards.filter((c) => c.rootId === arg && st?.forms?.[c.lemma]?.group === arg2);
  const str = computeStrengths(logs);
  const fresh = cards.filter((c) => !str.has(c.id)).sort((a, b) => a.order - b.order);
  const seen = cards.filter((c) => str.has(c.id))
    .map((c) => [str.get(c.id).n, Math.random(), c])
    .sort((a, b) => b[0] - a[0] || a[1] - b[1])
    .map((x) => x[2]);
  return [...fresh, ...seen];
}

/* ---------------- backup ---------------- */

export async function makeBackup() {
  const [roots, cards, logs, settings] = await Promise.all([db.roots.toArray(), db.cards.toArray(), db.logs.toArray(), getSettings()]);
  const { sync, ...rest } = settings;
  return { app: 'quran-vocab', type: 'backup', version: 3, exportedAt: new Date().toISOString(), roots, cards, logs, settings: rest };
}

export async function restoreBackup(data) {
  if (data.version !== 3) throw new Error('That backup is from the old word-based version and can’t be loaded into this one.');
  const dev = await deviceId();
  const now = Date.now();
  await db.transaction('rw', db.roots, db.cards, db.logs, db.meta, db.outbox, async () => {
    await Promise.all([db.roots.clear(), db.cards.clear(), db.logs.clear(), db.outbox.clear()]);
    const cur = (await db.meta.get('settings'))?.value || {};
    await db.roots.bulkPut(data.roots || []);
    await db.cards.bulkPut(data.cards || []);
    await db.logs.bulkAdd((data.logs || []).map(({ id, ...l }, i) => ({ ...l, uid: l.uid || `${dev}-r${now}-${i}`, synced: 0 })));
    await db.meta.put({ key: 'settings', value: { ...DEFAULTS, ...(data.settings || {}), sync: cur.sync || null } });
    await db.outbox.bulkPut([
      ...(data.roots || []).map((r) => ({ key: `r:${r.id}`, at: now, baseSeq: r._seq || 0 })),
      ...(data.cards || []).map((c) => ({ key: `c:${c.id}`, at: now })),
    ]);
  });
  poke();
}

// This device only. With sync set up, the next sync brings everything back from the laptop.
export async function wipeDevice() {
  await db.transaction('rw', db.roots, db.cards, db.logs, db.meta, db.outbox, async () => {
    await Promise.all([db.roots.clear(), db.cards.clear(), db.logs.clear(), db.outbox.clear()]);
    await db.meta.put({ key: 'lastSeq', value: 0 });
  });
}
