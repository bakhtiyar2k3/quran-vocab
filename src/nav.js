// The list a root page was opened from (Studying, Not started, All, a search...), so the
// arrows on the root page walk that list instead of going by rank.
const KEY = 'qv-nav';

export function setNavList(ids, label) {
  try { sessionStorage.setItem(KEY, JSON.stringify({ ids, label })); } catch { /* fine */ }
}

// { prev, next, pos, total, label } for a root in the saved list, or null if it isn't in it.
export function navAround(bw) {
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    const i = v?.ids?.indexOf(bw) ?? -1;
    if (i < 0) return null;
    return { prev: v.ids[i - 1] ?? null, next: v.ids[i + 1] ?? null, pos: i + 1, total: v.ids.length, label: v.label };
  } catch {
    return null;
  }
}
