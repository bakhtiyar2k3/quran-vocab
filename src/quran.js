// Read-only Qur'an dataset bundled with the app (public/data, built by tools/build_quran_data.py).
// Loaded on first use; nothing here is synced or editable.
import { normAr } from './arabic';

let loading = null;

const key = (letters) => normAr(letters || '').replace(/\s/g, '');
// For matching your spelling against the Uthmani text: ignore alifs (written vs dagger alif).
const loose = (s) => key(s).replace(/ا/g, '');

function build(w, lex) {
  const roots = lex.roots.map(([bw, letters, count, rank, lemmas], i) => ({ i, bw, letters, count, rank, lemmas }));
  const lemmas = lex.lemmas.map(([bw, ar, pos, vf, count, root, gloss, tr, label, words], i) => ({
    i, bw, ar, pos, vf, count, root, gloss, tr, label, words,
  }));
  // A root's headline meaning: the main meaning of its most frequent forms.
  for (const r of roots) {
    const seen = new Set();
    const parts = [];
    for (const li of [...r.lemmas].sort((a, b) => lemmas[b].count - lemmas[a].count)) {
      const g = (lemmas[li].gloss || '').split(';')[0].trim();
      if (g && !seen.has(g.toLowerCase())) { seen.add(g.toLowerCase()); parts.push(g); }
      if (parts.length === 3) break;
    }
    r.title = parts.join('; ');
    r.lemmas.sort((a, b) => lemmas[b].count - lemmas[a].count);
  }
  const byLetters = new Map(roots.map((r) => [key(r.letters), r]));
  const byBw = new Map(roots.map((r) => [r.bw, r]));
  const byRank = new Map(roots.map((r) => [r.rank, r]));
  const totalWords = w.ar.length;
  const ayahs = w.ayahs; // [sura, ayah, firstWordIndex]
  const ayahIdx = new Map(ayahs.map(([s, a], i) => [`${s}:${a}`, i]));
  const normWords = new Map(); // lazily filled cache of normalised word forms
  const normWord = (wi) => {
    let v = normWords.get(wi);
    if (v === undefined) { v = loose(w.ar[wi]); normWords.set(wi, v); }
    return v;
  };
  const wordRange = (ai) => [ayahs[ai][2], ai + 1 < ayahs.length ? ayahs[ai + 1][2] : w.ar.length];

  return {
    credits: w.credits,
    roots,
    lemmas,
    rootByLetters: (letters) => byLetters.get(key(letters)) || null,
    rootByBw: (bw) => byBw.get(bw) || null,
    rootByRank: (n) => byRank.get(n) || null,
    lemmaOf: (rootBw, lemmaBw) => {
      const r = byBw.get(rootBw);
      if (!r) return null;
      const li = r.lemmas.find((x) => lemmas[x].bw === lemmaBw);
      return li === undefined ? null : lemmas[li];
    },
    totalWords,
    // Short form of a gloss for buttons: first two meanings.
    shortGloss: (g) => (g || '').split(';').slice(0, 2).map((x) => x.trim()).filter(Boolean).join('; '),
    rootOfLemma: (li) => roots[lemmas[li].root],
    word: (wi) => ({ ar: w.ar[wi], gloss: w.gloss[wi], tr: w.tr[wi], lemma: w.lemma[wi], ayah: w.ayah[wi] }),
    ref: (wi) => { const [s, a] = ayahs[w.ayah[wi]]; return `${s}:${a}`; },
    sahih: (ai) => w.sahih[ai],
    ayahWords: (ai) => { const [lo, hi] = wordRange(ai); return w.ar.slice(lo, hi); },
    // A few words either side of a word, with the word itself marked.
    snippet(wi, radius = 3) {
      const ai = w.ayah[wi];
      const [lo, hi] = wordRange(ai);
      const a = Math.max(lo, wi - radius);
      const b = Math.min(hi, wi + radius + 1);
      return {
        before: w.ar.slice(a, wi).join(' '), word: w.ar[wi], after: w.ar.slice(wi + 1, b).join(' '),
        cutStart: a > lo, cutEnd: b < hi, ayah: ai, ref: `${ayahs[ai][0]}:${ayahs[ai][1]}`,
      };
    },
    // Work out which root a word entry belongs to: look in the ayat it references for a word
    // that matches (ignoring harakat and prefixes); fall back to matching lemma spellings.
    findRootForEntry(entry) {
      const tokens = String(entry.word || '').split(/[\s,،/]+/).map(loose).filter((t) => t.length >= 2);
      if (!tokens.length) return null;
      const votes = new Map();
      const vote = (li, weight) => { const r = lemmas[li].root; votes.set(r, (votes.get(r) || 0) + weight); };
      const refs = [];
      for (const m of String(entry.refs || '').matchAll(/(\d{1,3}):(\d{1,3})(?:\s*[–-]\s*(\d{1,3}))?/g)) {
        const s = +m[1];
        const a1 = +m[2];
        const a2 = m[3] ? +m[3] : a1;
        for (let a = a1; a <= Math.min(a2, a1 + 10); a++) refs.push(`${s}:${a}`);
      }
      for (const r of refs) {
        const ai = ayahIdx.get(r);
        if (ai === undefined) continue;
        const [lo, hi] = wordRange(ai);
        for (let wi = lo; wi < hi; wi++) {
          const li = w.lemma[wi];
          if (li < 0) continue;
          const nw = normWord(wi);
          for (const t of tokens) {
            if (nw === t) vote(li, 3);
            else if (nw.endsWith(t) || (t.length >= 3 && nw.includes(t)) || (nw.length >= 3 && t.includes(nw))) vote(li, 1);
          }
        }
      }
      if (!votes.size) {
        for (const L of lemmas) {
          const nl = loose(L.ar);
          if (tokens.some((t) => t === nl || (t.length >= 4 && t.endsWith(nl) && nl.length >= 3))) vote(L.i, 1);
        }
      }
      if (!votes.size) return null;
      const [ri] = [...votes.entries()].sort((a, b) => b[1] - a[1])[0];
      return roots[ri];
    },
    // Lemmas of a root whose occurrences include one of the entry's referenced ayat.
    lemmasInRefs(root, entry) {
      const refs = new Set([...String(entry.refs || '').matchAll(/(\d{1,3}):(\d{1,3})/g)].map((m) => `${m[1]}:${m[2]}`));
      return root.lemmas.filter((li) => lemmas[li].words.some((wi) => refs.has(`${ayahs[w.ayah[wi]][0]}:${ayahs[w.ayah[wi]][1]}`)));
    },
  };
}

export function loadQuran() {
  if (!loading) {
    loading = Promise.all([
      fetch('./data/words.json').then((r) => { if (!r.ok) throw new Error('words.json missing'); return r.json(); }),
      fetch('./data/lexicon.json').then((r) => { if (!r.ok) throw new Error('lexicon.json missing'); return r.json(); }),
    ]).then(([w, lex]) => build(w, lex)).catch((e) => { loading = null; throw e; });
  }
  return loading;
}

export const corpusLink = (rootBw) => `https://corpus.quran.com/qurandictionary.jsp?q=${encodeURIComponent(rootBw)}`;
