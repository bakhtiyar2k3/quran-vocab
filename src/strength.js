// Word colours from the 4-option practice.
//
// A wrong answer adds a mistake; a right answer takes one off (never below 0).
// 0 mistakes = green, 1 = lime, 2 = yellow, 3 = orange, 4 or more = red.
// A word you've never answered in practice has no colour.
//
// Everything is worked out from log records, which sync between devices without conflicts:
//   { kind: 'quiz', cardId, ok }   an answer
//   { kind: 'undo', ref: uid }     takes back the answer with that uid
//   { kind: 'reset' }              "Clear all colours": answers before it no longer count
// Logs from the old spaced-repetition version have other kinds and are ignored.

export const LEVELS = [
  { key: 'green', label: 'Green' },
  { key: 'lime', label: 'Lime' },
  { key: 'yellow', label: 'Yellow' },
  { key: 'orange', label: 'Orange' },
  { key: 'red', label: 'Red' },
];

export const levelOf = (mistakes) => Math.min(mistakes, LEVELS.length - 1);

// Map cardId -> { n: mistakes now, answers, wrong, last }. Only words you've answered are in it.
export function computeStrengths(logs) {
  let resetAt = -Infinity;
  const undone = new Set();
  for (const l of logs) {
    if (l.kind === 'reset') resetAt = Math.max(resetAt, l.at || 0);
    else if (l.kind === 'undo' && l.ref) undone.add(l.ref);
  }
  const answers = logs
    .filter((l) => l.kind === 'quiz' && l.cardId && (l.at || 0) > resetAt && !undone.has(l.uid))
    .sort((a, b) => a.at - b.at || (a.uid < b.uid ? -1 : a.uid > b.uid ? 1 : 0));
  const out = new Map();
  for (const l of answers) {
    const s = out.get(l.cardId) || { n: 0, answers: 0, wrong: 0, last: 0 };
    s.answers++;
    if (l.ok) s.n = Math.max(0, s.n - 1);
    else { s.n++; s.wrong++; }
    s.last = l.at;
    out.set(l.cardId, s);
  }
  return out;
}

// Colour counts for a set of cards: { new, levels: [green, lime, yellow, orange, red] }.
export function tally(cards, str) {
  const levels = LEVELS.map(() => 0);
  let fresh = 0;
  for (const c of cards) {
    const s = str.get(c.id);
    if (s) levels[levelOf(s.n)]++;
    else fresh++;
  }
  return { new: fresh, levels, total: cards.length };
}

// A root shows the colour of its weakest practised word; null if none practised yet.
export function rootLevel(cards, str) {
  let lv = null;
  for (const c of cards) {
    const s = str.get(c.id);
    if (s) lv = Math.max(lv ?? 0, levelOf(s.n));
  }
  return lv;
}
