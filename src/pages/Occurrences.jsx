import { useEffect, useState } from 'react';
import { loadQuran } from '../quran';
import { Ar } from '../ui';

export function useQuran() {
  const [q, setQ] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    loadQuran().then((x) => live && setQ(x)).catch((e) => live && setErr(e.message));
    return () => { live = false; };
  }, []);
  return { q, err };
}

export function Snippet({ q, wi, className = 'qctx' }) {
  const s = q.snippet(wi);
  return (
    <Ar as="div" className={className}>
      {s.cutStart && '… '}{s.before} <mark>{s.word}</mark> {s.after}{s.cutEnd && ' …'}
    </Ar>
  );
}

function Occurrence({ q, wi }) {
  const [open, setOpen] = useState(false);
  const s = q.snippet(wi);
  const w = q.word(wi);
  return (
    <div className="occ" onClick={() => setOpen((o) => !o)}>
      <div className="occ-top">
        <span className="occ-ref">{s.ref}</span>
        <Snippet q={q} wi={wi} className="occ-ar" />
      </div>
      <div className="occ-gloss">{w.gloss}{w.tr && <span> · {w.tr}</span>}</div>
      {open && (
        <div className="occ-more">
          <Ar as="p" className="occ-ayah">{q.ayahWords(s.ayah).join(' ')}</Ar>
          <p className="occ-trans">{q.sahih(s.ayah)} <span className="muted">— Sahih International</span></p>
        </div>
      )}
    </div>
  );
}

// Every ayah a form appears in. Tap one for the whole ayah and its translation.
export function FormOccurrences({ q, lemma }) {
  const [shown, setShown] = useState(0);
  if (!shown) {
    return <button className="link occ-toggle" onClick={() => setShown(10)}>Show {lemma.count === 1 ? 'the ayah' : `all ${lemma.count} ayat`}</button>;
  }
  return (
    <div className="occ-list">
      {lemma.words.slice(0, shown).map((wi) => <Occurrence key={wi} q={q} wi={wi} />)}
      <div className="row-btns">
        {lemma.words.length > shown && <button className="link" onClick={() => setShown((n) => n + 40)}>Show more ({lemma.words.length - shown} left)</button>}
        <button className="link" onClick={() => setShown(0)}>Hide</button>
      </div>
    </div>
  );
}
