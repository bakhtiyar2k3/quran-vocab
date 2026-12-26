// Local storage (IndexedDB via Dexie). Version 3: roots only.
//
//  roots   one record per root you've touched: studying on/off, your notes, your meanings,
//          forms you switched off. Roots you never touched have no record (= not started).
//  cards   one per Qur'anic form of a root you've studied. Kept when you pause a root.
//  logs    one per answer, for streaks, the daily goal and undo.
import Dexie from 'dexie';
import { useLiveQuery } from 'dexie-react-hooks';
import { newCardState, rate, State, weakness, strengthOf } from './srs';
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
  dailyGoal: 20,
  lessonSize: 20,
  retention: 0.9,
  maxInterval: 3650,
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
      const s = newCardState();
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

export async function reviewCard(card, grade, settings, kind = 'recall') {
  const now = new Date();
  const { s } = rate(settings, card.s, grade, now);
  const next = { ...card, s, due: s.due, state: s.state, mtime: +now };
  const dev = await deviceId();
  let logId;
  await db.transaction('rw', db.cards, db.logs, db.outbox, async () => {
    await db.cards.put(next);
    logId = await db.logs.add({
      uid: `${dev}-${uuid().slice(0, 13)}`, synced: 0, kind,
      cardId: card.id, rootId: card.rootId, at: +now, rating: grade,
      state: card.s.state, nextDue: s.due, stability: s.stability, difficulty: s.difficulty,
    });
    await mark([{ key: `c:${card.id}` }]);
  });
  return { card: next, logId };
}

// Practising a card that isn't due yet: count the answer, leave its schedule alone.
export const isFreePractice = (card, mode) => mode !== 'normal' && card.state === State.Review && card.due > dayEnd(Date.now());

export async function logPractice(card, ok) {
  const dev = await deviceId();
  const id = await db.logs.add({
    uid: `${dev}-${uuid().slice(0, 13)}`, synced: 0, kind: 'free',
    cardId: card.id, rootId: card.rootId, at: Date.now(), rating: ok ? 3 : 1, state: card.s.state,
  });
  poke();
  return id;
}

export async function undoReview({ prev, logId }) {
  await db.transaction('rw', db.cards, db.logs, db.outbox, async () => {
    await db.cards.put({ ...prev, mtime: Date.now() });
    await db.logs.delete(logId);
    await mark([{ key: `c:${prev.id}` }]);
  });
}

// Cards for a lesson. No daily cap on new forms: what you pick to study is the limit.
export async function buildQueue(settings, mode = 'normal', arg, arg2) {
  const now = Date.now();
  if (mode === 'weak') {
    const cards = (await db.cards.toArray()).filter((c) => !c.suspended && c.state !== State.New);
    return cards
      .map((c) => [weakness(settings, c.s, new Date(now)), c])
      .sort((a, b) => b[0] - a[0])
      .slice(0, 20)
      .map((x) => x[1]);
  }
  if (mode === 'practice') {
    // Everything you've started, weakest first. Only cards that are due or still being learned
    // get rescheduled; the rest is practice that leaves the schedule alone.
    const cards = (await db.cards.toArray()).filter((c) => !c.suspended && c.state !== State.New);
    return cards
      .map((c) => [weakness(settings, c.s, new Date(now)), Math.random(), c])
      .sort((a, b) => b[0] - a[0] || a[1] - b[1])
      .map((x) => x[2]);
  }
  if (mode === 'root') {
    const cards = await db.cards.where('rootId').equals(arg).toArray();
    return cards.filter((c) => !c.suspended).sort((a, b) => a.order - b.order);
  }
  if (mode === 'group') {
    const st = await db.roots.get(arg);
    const cards = await db.cards.where('rootId').equals(arg).toArray();
    return cards.filter((c) => !c.suspended && st?.forms?.[c.lemma]?.group === arg2).sort((a, b) => a.order - b.order);
  }
  const end = dayEnd(now);
  const all = (await db.cards.toArray()).filter((c) => !c.suspended);
  const learning = all.filter((c) => (c.state === State.Learning || c.state === State.Relearning) && c.due <= now + 20 * 60000).sort((a, b) => a.due - b.due);
  const reviews = all.filter((c) => c.state === State.Review && c.due <= end).sort((a, b) => a.due - b.due);
  const fresh = all.filter((c) => c.state === State.New).sort((a, b) => a.order - b.order);
  // Spread new forms through the reviews.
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

// Rough reviews per day your current cards will cost.
export function reviewLoad(cards) {
  let n = 0;
  for (const c of cards) {
    if (c.suspended) continue;
    if (c.state === State.New) n += 0.3;
    else if (c.state !== State.Review) n += 1;
    else n += 1 / Math.max(1, c.s.scheduled_days || 1);
  }
  return Math.round(n);
}

export async function homeStats(settings) {
  const now = Date.now();
  const start = dayStart(now);
  const end = dayEnd(now);
  const [cards, roots, logsToday, recent] = await Promise.all([
    db.cards.toArray(),
    db.roots.toArray(),
    db.logs.where('at').aboveOrEqual(start).toArray(),
    db.logs.where('at').aboveOrEqual(now - 400 * 864e5).toArray(),
  ]);
  const active = cards.filter((c) => !c.suspended);
  const due = active.filter((c) => (c.state === State.Review ? c.due <= end : c.state !== State.New && c.due <= now + 20 * 60000)).length;
  const fresh = active.filter((c) => c.state === State.New).length;
  const strength = { new: 0, learning: 0, weak: 0, okay: 0, strong: 0 };
  for (const c of active) strength[strengthOf(c.s)]++;

  // Streak: consecutive days on which the daily goal was reached.
  const perDay = new Map();
  for (const l of recent) { const d = dayStart(l.at); perDay.set(d, (perDay.get(d) || 0) + 1); }
  const goal = settings.dailyGoal;
  let streak = 0;
  let d = start;
  if ((perDay.get(d) || 0) < goal) { const y = new Date(d); y.setDate(y.getDate() - 1); d = dayStart(+y + 5 * 3600e3); }
  while ((perDay.get(d) || 0) >= goal) {
    streak++;
    const y = new Date(d);
    y.setDate(y.getDate() - 1);
    d = dayStart(+y + 5 * 3600e3);
  }
  const studying = roots.filter((r) => r.studying);
  const future = active.filter((c) => c.state !== State.New && c.due > now).map((c) => c.due);
  return {
    done: logsToday.length, goal, streak, due, fresh, strength,
    studyingRoots: studying.length, forms: active.length, load: reviewLoad(active),
    nextDue: future.length ? Math.min(...future) : null,
    weakCount: active.filter((c) => strengthOf(c.s) === 'weak').length,
  };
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

export async function resetProgress() {
  const now = Date.now();
  await db.transaction('rw', db.cards, db.logs, db.outbox, async () => {
    const cards = await db.cards.toArray();
    await db.cards.bulkPut(cards.map((c) => { const s = newCardState(); return { ...c, s, due: s.due, state: s.state, mtime: now }; }));
    await db.logs.clear();
    await mark(cards.map((c) => ({ key: `c:${c.id}` })));
  });
}

// This device only. With sync set up, the next sync brings everything back from the laptop.
export async function wipeDevice() {
  await db.transaction('rw', db.roots, db.cards, db.logs, db.meta, db.outbox, async () => {
    await Promise.all([db.roots.clear(), db.cards.clear(), db.logs.clear(), db.outbox.clear()]);
    await db.meta.put({ key: 'lastSeq', value: 0 });
  });
}
