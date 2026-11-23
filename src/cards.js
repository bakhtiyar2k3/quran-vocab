// What becomes a flashcard, and how to find the content behind a card.

export const EXAMPLES_HEADING = /example/i;

// One "unit" = one flashcard. Rare word: the word itself + each related form.
// Root: every form / example row in every section.
export function unitsOf(e) {
  if (e.kind === 'word') {
    return [
      { itemId: 'main', study: e.study !== false },
      ...(e.related || []).filter((r) => r.ar || r.ayah).map((r) => ({ itemId: r.id, study: r.study !== false })),
    ];
  }
  return (e.blocks || []).flatMap((b) =>
    (b.items || []).filter((it) => it.ar).map((it) => ({ itemId: it.id, study: it.study !== false })),
  );
}

export function findItem(e, itemId) {
  if (!e) return null;
  if (e.kind === 'word') {
    if (itemId === 'main') return { type: 'main', item: e };
    const r = (e.related || []).find((x) => x.id === itemId);
    return r ? { type: 'related', item: r } : null;
  }
  for (const b of e.blocks || []) {
    const it = (b.items || []).find((x) => x.id === itemId);
    if (it) return { type: EXAMPLES_HEADING.test(b.heading) ? 'example' : 'form', item: it, block: b };
  }
  return null;
}

export function headword(e) {
  return e.kind === 'word' ? e.word : e.root;
}

export function gloss(e) {
  return e.kind === 'word' ? e.meaning : e.title;
}

// Short Arabic + meaning for a card (used in lists).
export function cardSummary(e, itemId) {
  const f = findItem(e, itemId);
  if (!f) return { ar: headword(e), en: gloss(e) };
  if (f.type === 'main') return { ar: e.word, en: e.meaning };
  if (f.type === 'related') return { ar: f.item.ar || e.word, en: f.item.en };
  return { ar: f.item.ar, en: f.item.en || f.block.heading };
}

export function keyOf(e, norm) {
  return `${e.kind}:${norm(headword(e) || '').replace(/\s/g, '')}`;
}
