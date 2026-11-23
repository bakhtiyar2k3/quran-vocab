import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { loadQuran, corpusLink } from '../quran';
import { normAr } from '../arabic';
import { Ar, Icon } from '../ui';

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

const rootKey = (s) => normAr(s || '').replace(/\s/g, '');

function Occurrence({ q, wi }) {
  const [open, setOpen] = useState(false);
  const s = q.snippet(wi);
  const w = q.word(wi);
  return (
    <div className={`occ ${open ? 'open' : ''}`} onClick={() => setOpen((o) => !o)}>
      <div className="occ-top">
        <span className="occ-ref">{s.ref}</span>
        <Ar className="occ-ar">
          {s.cutStart && '… '}{s.before} <mark>{s.word}</mark> {s.after}{s.cutEnd && ' …'}
        </Ar>
      </div>
      <div className="occ-gloss">{w.gloss}{w.tr && <span className="muted"> · {w.tr}</span>}</div>
      {open && (
        <div className="occ-more">
          <Ar as="p" className="occ-ayah">{q.ayahWords(s.ayah).join(' ')}</Ar>
          <p className="occ-trans">{q.sahih(s.ayah)} <span className="muted">— Sahih International</span></p>
        </div>
      )}
    </div>
  );
}

function LemmaOccurrences({ q, li, defaultOpen }) {
  const L = q.lemmas[li];
  const [shown, setShown] = useState(12);
  return (
    <details className="lemma" open={defaultOpen}>
      <summary>
        <Ar className="lemma-ar">{L.ar}</Ar>
        <span className="lemma-meta">
          <b>{L.gloss || '—'}</b>
          <span className="muted small">{L.tr} · {L.label} · {L.count}×</span>
        </span>
      </summary>
      <div className="occ-list">
        {L.words.slice(0, shown).map((wi) => <Occurrence key={wi} q={q} wi={wi} />)}
        {L.words.length > shown && (
          <button className="btn ghost sm" onClick={() => setShown((n) => n + 40)}>Show more ({L.words.length - shown} left)</button>
        )}
      </div>
    </details>
  );
}

// "In the Qur'an" section for a root entry: every form and every occurrence.
export function RootOccurrences({ letters }) {
  const { q, err } = useQuran();
  const words = useLiveQuery(() => db.entries.where('kind').equals('word').toArray(), [], []);
  const root = q ? q.rootByLetters(letters) : null;
  const mine = useMemo(() => {
    if (!q || !root) return [];
    return words.filter((e) => q.findRootForEntry(e)?.i === root.i);
  }, [q, root, words]);
  if (err) return <section className="panel"><h3>In the Qur’an</h3><p className="muted small">Qur’an data not available here ({err}).</p></section>;
  if (!q) return <section className="panel"><h3>In the Qur’an</h3><p className="muted small">Loading…</p></section>;
  if (!root) return <section className="panel"><h3>In the Qur’an</h3><p className="muted small">No root “{letters}” in the corpus index. Check the letters.</p></section>;
  const lem = [...root.lemmas].sort((a, b) => q.lemmas[b].count - q.lemmas[a].count);
  return (
    <section className="panel">
      <div className="block-head">
        <h3>In the Qur’an</h3>
        <a className="link-btn on" href={corpusLink(root.bw)} target="_blank" rel="noreferrer">corpus.quran.com <Icon name="link" size={13} /></a>
      </div>
      <p className="muted small">{root.count} time{root.count === 1 ? '' : 's'} · {root.lemmas.length} form{root.lemmas.length > 1 ? 's' : ''} · #{root.rank} of {q.roots.length} roots by frequency. Tap an ayah for its translation.</p>
      {mine.length > 0 && (
        <div className="mine">
          <span className="muted small">Your words from this root:</span>
          {mine.map((e) => <a key={e.id} className="fchip" href={`#/entry/${e.id}`}><Ar>{e.word}</Ar></a>)}
        </div>
      )}
      {lem.map((li, i) => <LemmaOccurrences key={li} q={q} li={li} defaultOpen={i === 0 && root.lemmas.length === 1} />)}
    </section>
  );
}

// For a rare word: which root it belongs to, and where this word's form occurs.
export function WordRoot({ entry }) {
  const { q, err } = useQuran();
  const rootEntries = useLiveQuery(() => db.entries.where('kind').equals('root').toArray(), [], []);
  const root = useMemo(() => (q ? q.findRootForEntry(entry) : null), [q, entry]);
  if (err || !q) return null;
  if (!root) {
    return <section className="panel"><h3>Root</h3><p className="muted small">Couldn’t match this word to a root automatically. Adding its ayah reference helps.</p></section>;
  }
  const rootEntry = rootEntries.find((r) => rootKey(r.root) === rootKey(root.letters));
  const here = q.lemmasInRefs(root, entry);
  const lem = here.length ? here : root.lemmas;
  return (
    <section className="panel">
      <div className="block-head">
        <h3>Root <Ar className="root-letters root-inline">{root.letters}</Ar></h3>
        {rootEntry
          ? <a className="btn sm" href={`#/entry/${rootEntry.id}`}>Open root</a>
          : <a className="link-btn on" href={corpusLink(root.bw)} target="_blank" rel="noreferrer">corpus.quran.com <Icon name="link" size={13} /></a>}
      </div>
      <p className="muted small">The root appears {root.count} time{root.count === 1 ? '' : 's'}. {here.length ? 'This word’s form' : 'Its forms'}:</p>
      {lem.map((li) => <LemmaOccurrences key={li} q={q} li={li} defaultOpen={lem.length === 1} />)}
    </section>
  );
}
