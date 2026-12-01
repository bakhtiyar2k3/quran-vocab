import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, blankRoot, setStudying, setFormOff, setFormMeaning, setRootText } from '../db';
import { strengthOf, STRENGTH_LABEL, State, fmtInterval } from '../srs';
import { corpusLink } from '../quran';
import { useQuran, FormOccurrences } from './Occurrences';
import { Ar, Icon, Loading, Toggle, back, go, useToast } from '../ui';

const PILL = { new: '', learning: 'orange', weak: 'red', okay: 'blue', strong: 'green' };

function InlineEdit({ value, placeholder, onSave, className }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  if (!editing) {
    return (
      <span className={className}>
        {value || <span className="muted">{placeholder}</span>}
        <button className="pencil" aria-label="Edit" onClick={() => setEditing(true)}><Icon name="pencil" size={15} /></button>
      </span>
    );
  }
  const done = () => { setEditing(false); if (v !== value) onSave(v.trim()); };
  return (
    <span className="edit-in">
      <input autoFocus value={v} onChange={(e) => setV(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && done()} dir="auto" />
    </span>
  );
}

// Notes are read far more than written (on the phone), so show them as plain text that takes
// the space it needs; tap Edit for a box that grows with what you type.
function NotesBox({ value, onSave }) {
  const [editing, setEditing] = useState(false);
  const [v, setV] = useState(value || '');
  const ta = useRef(null);
  useEffect(() => { if (!editing) setV(value || ''); }, [value, editing]);
  useLayoutEffect(() => {
    const el = ta.current;
    if (el) { el.style.height = 'auto'; el.style.height = `${el.scrollHeight + 4}px`; }
  }, [v, editing]);
  const done = () => { setEditing(false); if (v !== (value || '')) onSave(v); };

  if (editing) {
    return (
      <>
        <textarea ref={ta} className="notes" autoFocus value={v} dir="ltr" placeholder="Anything that helps you remember this root…"
          onChange={(e) => setV(e.target.value)} onBlur={done} />
        <button className="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={done}>Done</button>
      </>
    );
  }
  if (!value) {
    return <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(true)}>+ Add notes</button>;
  }
  return (
    <>
      <div className="notes-view" onDoubleClick={() => setEditing(true)}>
        {value.split('\n').map((line, i) => (line.trim()
          // English lines with Arabic inside read left-to-right; pure Arabic lines right-to-left.
          ? <p key={i} dir={/[A-Za-z]/.test(line) ? 'ltr' : 'rtl'}>{line}</p>
          : <div key={i} className="gap" />))}
      </div>
      <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit notes</button>
    </>
  );
}

function CardPill({ card }) {
  if (!card) return null;
  if (card.state === State.New) return <span className="pill">New</span>;
  const k = strengthOf(card.s);
  const next = card.due > Date.now() ? ` · ${fmtInterval(card.due - Date.now())}` : ' · due';
  return <span className={`pill ${PILL[k]}`}>{STRENGTH_LABEL[k]}{next}</span>;
}

export default function Root({ bw }) {
  const { q, err } = useQuran();
  const stored = useLiveQuery(async () => (await db.roots.get(bw)) ?? null, [bw], 'loading');
  const cards = useLiveQuery(() => db.cards.where('rootId').equals(bw).toArray(), [bw], []);
  const toast = useToast();

  if (err) return <div className="page"><p className="err">{err}</p></div>;
  if (!q || stored === 'loading') return <Loading />;
  const r = q.rootByBw(bw);
  if (!r) return <div className="page"><p className="empty">Unknown root.</p></div>;
  const s = stored || blankRoot(bw);
  const cmap = new Map(cards.map((c) => [c.lemma, c]));
  const letters = `\u2068${r.letters.replace(/ /g, '')}\u2069`;

  return (
    <div className="page">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back('/roots')}><Icon name="back" /></button>
        <span className="t">Root #{r.rank}</span>
        <span style={{ width: 44 }} />
      </div>
      <div className="rootnav">
        {[q.rootByRank(r.rank - 1), q.rootByRank(r.rank + 1)].map((x, i) => (x ? (
          <button key={i} className="btn ghost sm" onClick={() => location.replace(`#/root/${encodeURIComponent(x.bw)}`)}>
            {i === 0 && <Icon name="back" size={16} />}#{x.rank} <Ar>{x.letters.replace(/ /g, '')}</Ar>{i === 1 && <Icon name="chevron" size={16} />}
          </button>
        ) : <span key={i} />))}
      </div>

      <section className="rhead">
        <Ar as="div" className="big root-letters">{r.letters}</Ar>
        <InlineEdit className="ttl" value={s.myTitle || r.title} placeholder="meaning" onSave={(v) => setRootText(bw, { myTitle: v === r.title ? '' : v })} />
        <div className="chips">
          <span className="pill blue">{r.count.toLocaleString()}× in the Qur’an</span>
          <span className="pill">#{r.rank} of {q.roots.length.toLocaleString()}</span>
          <span className="pill">{r.lemmas.length} form{r.lemmas.length > 1 ? 's' : ''}</span>
        </div>
      </section>

      {s.flag && (
        <div className="note">
          {s.flag}
          <div><button className="link" onClick={() => setRootText(bw, { flag: '' })}>Dismiss</button></div>
        </div>
      )}

      {s.studying ? (
        <div className="row-btns">
          <button className="btn" onClick={() => go(`/lesson/root/${encodeURIComponent(bw)}`)}>Practice</button>
          <button className="btn ghost" onClick={async () => { await setStudying(bw, false); toast(`Paused ${letters}. Progress is kept.`); }}>Pause</button>
        </div>
      ) : (
        <button className="btn big wide" onClick={async () => { await setStudying(bw, true); toast(`Added ${letters} · ${r.lemmas.length} form${r.lemmas.length > 1 ? 's' : ''}`); }}>
          {s.startedAt ? 'Resume studying' : 'Start studying'}
        </button>
      )}

      <section className="box">
        <h3>Forms in the Qur’an</h3>
        {r.lemmas.map((li) => {
          const L = q.lemmas[li];
          const f = s.forms?.[L.bw] || {};
          const off = !!f.off;
          return (
            <div key={L.bw} className={`form ${s.studying && off ? 'off' : ''}`}>
              <div className="form-top">
                {s.studying && <Toggle on={!off} label="Study this form" onChange={(on) => setFormOff(bw, L.bw, !on)} />}
                {s.studying && !off && <CardPill card={cmap.get(L.bw)} />}
                <Ar className="form-ar">{L.ar}</Ar>
              </div>
              <InlineEdit className="form-mean" value={f.myMeaning || L.gloss} placeholder="meaning" onSave={(v) => setFormMeaning(bw, L.bw, v === L.gloss ? '' : v)} />
              <div className="muted small">{L.tr} · {L.label} · {L.count}×</div>
              <FormOccurrences q={q} lemma={L} />
            </div>
          );
        })}
      </section>

      <section className="box">
        <h3>My notes</h3>
        <NotesBox value={s.notes || ''} onSave={(notes) => setRootText(bw, { notes })} />
      </section>

      <a className="btn ghost wide" href={corpusLink(bw)} target="_blank" rel="noreferrer"><Icon name="link" size={16} /> corpus.quran.com</a>
    </div>
  );
}
