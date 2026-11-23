import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { libraryState, importLibrary, unlockNextRoots } from '../db';
import { Ar } from '../ui';

export default function RootLibrary() {
  const st = useLiveQuery(() => libraryState(), [], null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  if (!st) return null;

  const run = async (fn) => {
    setBusy(true);
    setMsg('');
    try { setMsg(await fn()); } catch (e) { setMsg(e.message || String(e)); }
    setBusy(false);
  };

  if (!st.total) {
    return (
      <section className="panel">
        <h2>Qur’an root library</h2>
        <p className="muted small">
          Every root in the Qur’an (1,642) with all its forms, every occurrence, word-by-word meanings and the
          Sahih International translation. Cards start switched off; you unlock roots in frequency order.
          Roots you already have are left alone.
        </p>
        <button className="btn primary" disabled={busy} onClick={() => run(async () => {
          const r = await importLibrary();
          return `Added ${r.added} roots${r.skipped ? ` (${r.skipped} you already had were left alone)` : ''}.`;
        })}>{busy ? 'Adding… (takes a few seconds)' : 'Add the library'}</button>
        {msg && <p className="small">{msg}</p>}
      </section>
    );
  }
  return (
    <section className="panel">
      <h2>Qur’an root library <span className="muted small">{st.unlocked} of {st.total} unlocked</span></h2>
      {st.next.length > 0 ? (
        <p className="muted small">
          Next by frequency: {st.next.map((e, i) => (
            <span key={e.id}>{i > 0 && ', '}<a href={`#/entry/${e.id}`}><Ar className="root-letters">{e.root}</Ar></a> (#{e.rank})</span>
          ))}
        </p>
      ) : <p className="muted small">Everything is unlocked.</p>}
      {st.next.length > 0 && (
        <div className="row-btns">
          {[5, 10].map((n) => (
            <button key={n} className="btn" disabled={busy} onClick={() => run(async () => {
              const got = await unlockNextRoots(n);
              return `Unlocked ${got.length}: ${got.map((e) => e.root.replace(/ /g, '')).join('، ')}.`;
            })}>Unlock next {n}</button>
          ))}
        </div>
      )}
      {msg && <p className="small" dir="auto">{msg}</p>}
    </section>
  );
}
