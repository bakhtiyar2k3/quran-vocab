import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, buildQueue, reviewCard, undoReview } from '../db';
import { previewIntervals, fmtInterval, Rating, State, strengthOf } from '../srs';
import { findItem } from '../cards';
import { Ar, Rich, Chip, Icon, Loading, go } from '../ui';

const LEARN_AHEAD = 20 * 60000;

function sizeClass(s = '') {
  const n = s.replace(/[ً-ٰٟۖ-ۭ\s]/g, '').length;
  return n > 40 ? 'xlong' : n > 16 ? 'long' : '';
}

function Front({ e, f, settings }) {
  if (f.type === 'main' || f.type === 'related') {
    const word = f.type === 'main' ? e.word : f.item.ar || e.word;
    const ctx = f.type === 'main' ? e.ayah : f.item.ayah;
    return (
      <>
        <div className="cf-label">{e.collection}{f.type === 'related' ? ' · related form' : ''}</div>
        <Ar as="div" className={`cf-word ${sizeClass(word)}`}>{word}</Ar>
        {settings.showContext && ctx && <Ar as="div" className="cf-context">{ctx}</Ar>}
      </>
    );
  }
  return (
    <>
      <div className="cf-label">{f.type === 'example' ? 'Qur’an example' : 'Root form'}</div>
      <Ar as="div" className={`cf-word ${sizeClass(f.item.ar)}`}>{f.item.ar}</Ar>
      {settings.showContext && f.item.eg && <Ar as="div" className="cf-context">{f.item.eg}</Ar>}
    </>
  );
}

function Back({ e, f }) {
  if (f.type === 'main') {
    return (
      <>
        <div className="cf-meaning" dir="auto">{e.meaning || '—'}</div>
        {e.myGloss && <div className="cf-mygloss" dir="auto">{e.myGloss}</div>}
        {e.refs && <div className="cf-refs">{e.refs}</div>}
        <Rich text={e.notes} className="cf-notes" />
        {(e.related || []).length > 0 && (
          <div className="cf-family">
            {e.related.map((r) => (
              <div key={r.id} className="fam-row"><Ar>{r.ar || e.word}</Ar><span>{r.en}</span></div>
            ))}
          </div>
        )}
      </>
    );
  }
  if (f.type === 'related') {
    return (
      <>
        <div className="cf-meaning" dir="auto">{f.item.en || '—'}</div>
        {f.item.myGloss && <div className="cf-mygloss" dir="auto">{f.item.myGloss}</div>}
        {f.item.refs && <div className="cf-refs">{f.item.refs}</div>}
        <Rich text={f.item.note} className="cf-notes" />
        <div className="cf-family"><div className="fam-row"><Ar>{e.word}</Ar><span>{e.meaning}</span></div></div>
      </>
    );
  }
  return (
    <>
      <div className="cf-meaning" dir="auto">{f.item.en || f.block.heading}</div>
      {f.item.myGloss && <div className="cf-mygloss" dir="auto">{f.item.myGloss}</div>}
      {f.item.tr && <div className="cf-tr">{f.item.tr}</div>}
      <div className="cf-meta">
        <Chip kind="plain">{f.item.kind || f.block.heading}</Chip>
        {f.item.count ? <span className="cf-refs">{f.item.count}× in the Qur’an</span> : null}
        {f.item.ref && <span className="cf-refs">{f.item.ref}</span>}
      </div>
      <div className="cf-family"><div className="fam-row"><Ar className="root-letters">{e.root}</Ar><span>{e.title}</span></div></div>
    </>
  );
}

export default function Study({ settings, mode = 'normal', arg }) {
  const [queue, setQueue] = useState(null);
  const [later, setLater] = useState([]);
  const [flipped, setFlipped] = useState(false);
  const [done, setDone] = useState(0);
  const [undo, setUndo] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    buildQueue(settings, mode, arg).then(setQueue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, arg]);

  const cur = queue?.[0];
  // Tag the result with the id it was loaded for, so a stale entry never pairs with a new card.
  const entryQ = useLiveQuery(
    async () => (cur ? { id: cur.entryId, e: (await db.entries.get(cur.entryId)) ?? null } : null),
    [cur?.entryId],
  );
  const loaded = !!(entryQ && cur && entryQ.id === cur.entryId);
  const entry = loaded ? entryQ.e : undefined;
  const f = useMemo(() => (entry && cur ? findItem(entry, cur.itemId) : null), [entry, cur]);
  const ivl = useMemo(() => (cur ? previewIntervals(settings, cur.s) : null), [cur, settings]);

  const advance = useCallback((q, l) => {
    const now = Date.now();
    const ready = l.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
    let rest = l.filter((c) => c.due > now);
    let nq = [...ready, ...q];
    if (!nq.length && rest.length) {
      rest.sort((a, b) => a.due - b.due);
      if (rest[0].due - now <= LEARN_AHEAD) { nq = [rest[0]]; rest = rest.slice(1); }
    }
    setQueue(nq);
    setLater(rest);
  }, []);

  const rate = useCallback(async (grade) => {
    if (!cur || busy) return;
    setBusy(true);
    try {
      const res = await reviewCard(cur, grade, settings);
      setUndo({ prev: cur, logId: res.logId, queue, later });
      const stillLearning = res.card.state !== State.Review && res.card.due - Date.now() < 864e5;
      setDone((d) => d + 1);
      setFlipped(false);
      advance(queue.slice(1), stillLearning ? [...later, res.card] : later);
    } finally {
      setBusy(false);
    }
  }, [cur, busy, settings, queue, later, advance]);

  const doUndo = useCallback(async () => {
    if (!undo) return;
    await undoReview(undo);
    setQueue(undo.queue);
    setLater(undo.later);
    setDone((d) => Math.max(0, d - 1));
    setFlipped(true);
    setUndo(null);
  }, [undo]);

  // Missing entry (deleted mid-session): skip the card.
  useEffect(() => {
    if (cur && loaded && (entry === null || !f)) advance(queue.slice(1), later);
  }, [cur, loaded, entry, f, queue, later, advance]);

  useEffect(() => {
    const k = (ev) => {
      if (ev.target.closest('input, textarea')) return;
      if (ev.key === ' ' || ev.key === 'Enter') { ev.preventDefault(); if (!flipped) setFlipped(true); else rate(Rating.Good); }
      if (flipped && ['1', '2', '3', '4'].includes(ev.key)) rate(Number(ev.key));
      if (ev.key === 'z' && (ev.ctrlKey || ev.metaKey)) doUndo();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [flipped, rate, doUndo]);

  if (!queue) return <Loading />;

  const remaining = queue.length + later.length;
  const pct = done + remaining ? (done / (done + remaining)) * 100 : 100;
  const title = mode === 'weak' ? 'Weak words drill' : mode === 'entry' ? 'Practice' : 'Study';

  const header = (
    <div className="study-head">
      <button className="icon-btn" aria-label="Close" onClick={() => go('/')}><Icon name="close" /></button>
      <div className="study-progress">
        <div className="study-title">{title} · {remaining} left</div>
        <div className="pbar"><div style={{ width: `${pct}%` }} /></div>
      </div>
      <button className="icon-btn" aria-label="Undo" disabled={!undo} onClick={doUndo}><Icon name="undo" /></button>
      <button className="icon-btn" aria-label="Edit" disabled={!entry} onClick={() => entry && go(`/edit/${entry.id}`)}><Icon name="edit" /></button>
    </div>
  );

  if (!cur) {
    const nextLater = later.length ? Math.min(...later.map((c) => c.due)) : null;
    return (
      <div className="study">
        {header}
        <div className="study-done">
          <h2>{done ? 'Session done' : 'Nothing to study'}</h2>
          <p className="muted">
            {done ? `${done} review${done > 1 ? 's' : ''} this session.` : 'Nothing is due right now.'}
            {nextLater && ` ${later.length} card${later.length > 1 ? 's are' : ' is'} still in short-term learning — back in ${Math.max(1, Math.round((nextLater - Date.now()) / 60000))} min.`}
          </p>
          <div className="col-btns">
            <button className="btn primary" onClick={() => go('/')}>Back to Today</button>
            {mode !== 'weak' && <button className="btn ghost" onClick={() => go('/study/weak')}>Drill weak words</button>}
            {undo && <button className="btn ghost" onClick={doUndo}>Undo last answer</button>}
          </div>
        </div>
      </div>
    );
  }

  if (!entry || !f) return <div className="study">{header}<Loading /></div>;

  const st = strengthOf(cur.s);
  return (
    <div className="study">
      {header}
      <div className="flashcard" onClick={() => !flipped && setFlipped(true)}>
        <div className="cf-top">
          {cur.state === State.New ? <Chip kind="new">New</Chip> : <Chip kind={st} />}
          {entry.flag && <span className="cf-flag" title="This entry has a correction to check"><Icon name="flag" size={16} /></span>}
        </div>
        <div className="cf-front"><Front e={entry} f={f} settings={settings} /></div>
        {flipped && (
          <div className="cf-back">
            <Back e={entry} f={f} />
            <a className="cf-open" href={`#/entry/${entry.id}`} onClick={(ev) => ev.stopPropagation()}>Open full entry</a>
          </div>
        )}
        {!flipped && <div className="cf-hint">Tap to reveal</div>}
      </div>
      <div className="answer-bar">
        {!flipped ? (
          <button className="btn primary big" onClick={() => setFlipped(true)}>Show answer</button>
        ) : (
          <div className="grades">
            {[[Rating.Again, 'Again'], [Rating.Hard, 'Hard'], [Rating.Good, 'Good'], [Rating.Easy, 'Easy']].map(([g, label]) => (
              <button key={g} className={`grade g${g}`} disabled={busy} onClick={() => rate(g)}>
                <span className="g-ivl">{fmtInterval(ivl[g])}</span>
                <span className="g-label">{label}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
