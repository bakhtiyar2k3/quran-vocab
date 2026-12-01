// Parse a pasted "groups block" for a big root:
//
//   Overview text (optional) → the root's own notes
//
//   ## A. Behind / left behind
//   forms: خَلْف (khalf), خِلَٰف (khilāf), #7
//   Notes for this group, any number of lines…
//
//   ## B. …
//
// Forms can be written as Arabic, transliteration, "Arabic (translit)" or #n (n-th form as listed
// on the root page). Leading "> " (copied quotes) and ``` fences are ignored.
import { normAr } from './arabic';

const nfc = (s) => (s || '').normalize('NFC').replace(/ـ/g, '').trim();
const trKey = (s) => nfc(s).toLowerCase().replace(/[’']/g, 'ʾ');
const trFold = (s) => (s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z]/g, '');
const arLoose = (s) => normAr(s).replace(/\s/g, '').replace(/ا/g, '');

const HEAD = /^#{2,3}\s+(.+)$/;
const FORMS = /^forms?\s*[:：]\s*(.*)$/i;

function matcher(q, rootBw) {
  const r = q.rootByBw(rootBw);
  const list = r.lemmas.map((li) => q.lemmas[li]);
  const uniq = (pred) => { const m = list.filter(pred); return m.length === 1 ? m[0] : m.length > 1 ? 'many' : null; };
  return (raw) => {
    const item = raw.trim();
    const num = item.match(/^#\s*(\d+)$/);
    if (num) return list[Number(num[1]) - 1] || null;
    const paren = item.match(/^(.*?)\s*[(（]([^)）]*)[)）]\s*$/);
    const ar = nfc(paren ? paren[1] : item);
    const tr = paren ? paren[2] : /[A-Za-zā-ž]/.test(item) && !/[؀-ۿ]/.test(item) ? item : '';
    const arOnly = /[؀-ۿ]/.test(ar) ? ar : '';
    const tries = [
      tr && ((L) => trKey(L.tr) === trKey(tr)),
      arOnly && ((L) => nfc(L.ar) === arOnly),
      tr && ((L) => trFold(L.tr) === trFold(tr)),
      arOnly && ((L) => arLoose(L.ar) === arLoose(arOnly)),
    ].filter(Boolean);
    let ambiguous = false;
    for (const t of tries) {
      const m = uniq(t);
      if (m === 'many') { ambiguous = true; continue; }
      if (m) return m;
    }
    return ambiguous ? 'many' : null;
  };
}

export function parseGroups(text, q, rootBw) {
  const lines = (text || '').replace(/\r/g, '').split('\n')
    .filter((l) => !/^\s*```/.test(l))
    .map((l) => l.replace(/^\s*>\s?/, '').replace(/\s+$/, ''));
  const overview = [];
  const groups = [];
  let g = null;
  for (const line of lines) {
    const h = line.match(HEAD);
    if (h) { g = { title: h[1].trim(), formsRaw: [], notes: [] }; groups.push(g); continue; }
    if (!g) { overview.push(line); continue; }
    const f = line.match(FORMS);
    if (f && !g.notes.some((x) => x.trim())) { g.formsRaw.push(...f[1].split(/[,،]/).map((s) => s.trim()).filter(Boolean)); continue; }
    g.notes.push(line);
  }
  const trim = (arr) => arr.join('\n').replace(/^\n+|\n+$/g, '');
  const match = matcher(q, rootBw);
  const seen = new Map();
  const problems = [];
  const out = groups.map((x) => {
    const lemmas = [];
    for (const raw of x.formsRaw) {
      const L = match(raw);
      if (L === 'many') { problems.push(`“${raw}” matches more than one form; use #number instead`); continue; }
      if (!L) { problems.push(`“${raw}” isn’t a form of this root`); continue; }
      if (seen.has(L.bw)) { problems.push(`“${raw}” is listed in both “${seen.get(L.bw)}” and “${x.title}”`); continue; }
      seen.set(L.bw, x.title);
      lemmas.push(L.bw);
    }
    return { title: x.title, notes: trim(x.notes), lemmas };
  });
  const r = q.rootByBw(rootBw);
  const missing = r.lemmas.map((li) => q.lemmas[li]).filter((L) => !seen.has(L.bw));
  return { overview: trim(overview), groups: out, problems, missing };
}
