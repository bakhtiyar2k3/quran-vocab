import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, buildQueue, logAnswer, undoAnswer, groupOf, useStrengths } from '../db';
import { useQuran, Snippet } from './Occurrences';
import { NotesView } from './Root';
import { WordPill } from '../colours';
import { Ar, Icon, Loading, go } from '../ui';

// Practice: the 4-option quiz, every word, weakest first, no limit.
// A miss comes back once at the end of the session as a drill that doesn't change its colour.

const PRAISE = ['Nice!', 'Correct!', 'Great job!', 'Spot on!', 'Excellent!'];

const shuffle = (a) => {
  const x = [...a];
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [x[i], x[j]] = [x[j], x[i]]; }
  return x;
};

const words = (s) => new Set(s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length > 3));

// Four choices: the right meaning plus three from other roots with the same part of speech,
// preferring roots you're studying (harder to tell apart than random ones).
function makeOptions(q, card, L, meaningOf, studyingIds) {
  const right = q.shortGloss(meaningOf(card.rootId, L));
  const isVerb = L.pos === 'V';
  const rw = words(right);
  const ok = (M, rootBw) => {
    if (rootBw === card.rootId || !M.gloss || (M.pos === 'V') !== isVerb) return false;
    const g = q.shortGloss(meaningOf(rootBw, M));
    if (!g || g.toLowerCase() === right.toLowerCase()) return false;
    for (const w of words(g)) if (rw.has(w)) return false;
    return true;
  };
  const picks = [];
  const seen = new Set([right.toLowerCase()]);
  const add = (M, rootBw) => {
    const g = q.shortGloss(meaningOf(rootBw, M));
    if (seen.has(g.toLowerCase())) return;
    seen.add(g.toLowerCase());
    picks.push(g);
  };
  for (const id of shuffle(studyingIds)) {
    if (picks.length >= 2) break;
    const r = q.rootByBw(id);
    if (!r) continue;
    const cands = r.lemmas.map((li) => q.lemmas[li]).filter((M) => ok(M, id));
    if (cands.length) add(cands[Math.floor(Math.random() * cands.length)], id);
  }
  const common = q.roots.filter((r) => r.rank <= 600);
  for (let tries = 0; picks.length < 3 && tries < 300; tries++) {
    const r = common[Math.floor(Math.random() * common.length)];
    const M = q.lemmas[r.lemmas[Math.floor(Math.random() * r.lemmas.length)]];
    if (ok(M, r.bw)) add(M, r.bw);
  }
  return shuffle([{ text: right, right: true }, ...picks.slice(0, 3).map((text) => ({ text, right: false }))]);
}

// Which meaning group the word belongs to, with that group's notes one tap away.
function GroupLine({ group }) {
  const [open, setOpen] = useState(false);
  if (!group) return null;
  const notes = (group.notes || '').trim();
  return (
    <div className="gline">
      <div className="gline-top">
        <span className="pill blue">Group</span>
        <span>{group.title}</span>
        {notes && <button className="link" onClick={() => setOpen(!open)}>{open ? 'Hide notes' : 'Group notes'}</button>}
      </div>
      {open && notes && <NotesView value={notes} />}
    </div>
  );
}


const MODES = { root: 'root', group: 'group' };

export default function Lesson({ settings, mode = 'all', arg, arg2 }) {
  const { q } = useQuran();
  const rootStates = useLiveQuery(() => db.roots.toArray(), [], null);
  const str = useStrengths();
  const qmode = MODES[mode] || 'all';
  const [queue, setQueue] = useState(null); // [{ card, retry }]
  const [passed, setPassed] = useState(0);
  const [count, setCount] = useState(0); // answers that counted
  const [right, setRight] = useState(0);
  const [startAt, setStartAt] = useState(Date.now());
  const [phase, setPhase] = useState('ask'); // ask | feedback
  const [choice, setChoice] = useState(null);
  const [turn, setTurn] = useState(0); // bumps every time a different word (or the same word again) comes up
  const [result, setResult] = useState(null); // { ok }
  const [undo, setUndo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [praise, setPraise] = useState(PRAISE[0]);

  const load = useCallback(() => {
    buildQueue(qmode, arg, arg2).then((cards) => setQueue(cards.map((card) => ({ card, retry: false }))));
  }, [qmode, arg, arg2]);
  useEffect(() => { load(); }, [load]);

  const states = useMemo(() => new Map((rootStates || []).map((s) => [s.id, s])), [rootStates]);
  const meaningOf = useCallback((rootBw, M) => states.get(rootBw)?.forms?.[M.bw]?.myMeaning || M.gloss, [states]);
  const studyingIds = useMemo(() => (rootStates || []).filter((s) => s.studying).map((s) => s.id), [rootStates]);

  const item = queue?.[0];
  const cur = item?.card;
  const L = q && cur ? q.lemmaOf(cur.rootId, cur.lemma) : null;

  // The word on screen: its options, a random ayah it occurs in, and whether it's new.
  // Fixed per turn, so answering (which changes its colour) doesn't reshuffle anything.
  const view = useMemo(() => {
    if (!q || !cur || !L || !rootStates || !str) return null;
    return {
      options: makeOptions(q, cur, L, meaningOf, studyingIds),
      wi: L.words[Math.floor(Math.random() * L.words.length)],
      fresh: !str.has(cur.id),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turn, cur, q, !!L, !!rootStates, !!str]);
  const options = view?.options || [];

  useEffect(() => { if (q && cur && !L) setQueue((qq) => qq.slice(1)); }, [q, cur, L]); // form no longer in the data

  const snap = () => ({ queue, passed, count, right });
  const nextTurn = () => { setTurn((t) => t + 1); setChoice(null); setResult(null); setPhase('ask'); };

  const check = async () => {
    if (choice === null || busy || !item) return;
    const ok = options[choice].right;
    setBusy(true);
    try {
      const uid = item.retry ? null : await logAnswer(cur, ok);
      setUndo({ ...snap(), uid });
      if (!item.retry) { setCount((n) => n + 1); if (ok) setRight((n) => n + 1); }
      setPraise(PRAISE[Math.floor(Math.random() * PRAISE.length)]);
      setResult({ ok });
      setPhase('feedback');
    } finally {
      setBusy(false);
    }
  };

  const cont = () => {
    if (!result || !item) return;
    const rest = queue.slice(1);
    setQueue(!result.ok && !item.retry ? [...rest, { card: cur, retry: true }] : rest);
    setPassed((n) => n + 1);
    nextTurn();
  };

  // Skip: on to the next word without answering. Nothing is counted and it doesn't come back this session.
  const skip = () => {
    if (!item || busy) return;
    setUndo({ ...snap(), uid: null });
    setQueue(queue.slice(1));
    setPassed((n) => n + 1);
    nextTurn();
  };

  const doUndo = async () => {
    if (!undo || busy) return;
    setBusy(true);
    try {
      if (undo.uid) await undoAnswer(undo.uid);
      setQueue(undo.queue);
      setPassed(undo.passed);
      setCount(undo.count);
      setRight(undo.right);
      setUndo(null);
      nextTurn();
    } finally {
      setBusy(false);
    }
  };

  const again = () => {
    setQueue(null);
    setPassed(0);
    setCount(0);
    setRight(0);
    setStartAt(Date.now());
    setUndo(null);
    nextTurn();
    load();
  };

  useEffect(() => {
    const k = (e) => {
      if (e.target.closest('input, textarea')) return;
      if (phase === 'ask' && ['1', '2', '3', '4'].includes(e.key)) setChoice(Number(e.key) - 1);
      else if (phase === 'ask' && e.key === 'Enter') check();
      else if (phase === 'ask' && (e.key === 's' || e.key === 'ArrowRight')) skip();
      else if (phase === 'feedback' && e.key === 'Enter') cont();
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  if (!q || !queue || !rootStates || !str) return <Loading />;

  const total = passed + queue.length;
  const pct = total ? (passed / total) * 100 : 100;

  const top = (
    <div className="lesson-top">
      <button className="icon-btn" aria-label="Close" onClick={() => go('/')}><Icon name="close" /></button>
      <div className="pbar"><div style={{ width: `${pct}%` }} /></div>
      <button className="icon-btn" aria-label="Undo" disabled={!undo || busy} onClick={doUndo}><Icon name="undo" /></button>
    </div>
  );

  if (!cur) {
    const secs = Math.round((Date.now() - startAt) / 1000);
    return (
      <div className="lesson">
        {top}
        <div className="done-screen">
          <div className="done-ico"><Icon name="check" size={56} stroke={3} /></div>
          <h1>{passed ? 'All done!' : 'Nothing to practise'}</h1>
          {!passed && <p className="muted">Switch on some roots (or forms) to practise them.</p>}
          {count > 0 && (
            <div className="tiles">
              <div className="tile" style={{ '--c': 'var(--orange)' }}><span>Answers</span><b>{count}</b></div>
              <div className="tile" style={{ '--c': 'var(--green)' }}><span>Right</span><b>{Math.round((right / count) * 100)}%</b></div>
              <div className="tile" style={{ '--c': 'var(--blue)' }}><span>Time</span><b>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</b></div>
            </div>
          )}
        </div>
        <div className="lesson-foot">
          {passed > 0 && <button className="btn wide big" onClick={again}>Practise again</button>}
          <button className={`btn wide ${passed ? 'ghost' : 'big'}`} onClick={() => go('/')}>Done</button>
        </div>
      </div>
    );
  }

  if (!L || !view) return <div className="lesson">{top}<Loading /></div>;
  const r = q.rootByBw(cur.rootId);
  const meaning = meaningOf(cur.rootId, L);
  const wi = view.wi;
  const ayahIdx = q.word(wi).ayah;
  const long = L.ar.replace(/[ً-ٰٟۖ-ۭ]/g, '').length > 9;
  const group = groupOf(states.get(cur.rootId), cur.lemma);
  const prompt = item.retry ? 'Once more: what does it mean?' : view.fresh ? 'New word! What does it mean?' : 'What does this mean?';

  return (
    <div className="lesson">
      {top}
      <div className="lesson-body">
        <div className="prompt">{prompt}</div>
        <div className="qcard">
          {item.retry ? <span className="pill blue">Drill · doesn’t change its colour</span> : <WordPill s={str.get(cur.id)} />}
          <Ar as="div" className={`qword ${long ? 'long' : ''}`}>{L.ar}</Ar>
          {settings.showContext && <Snippet q={q} wi={wi} />}
          <div className="qmeta">{q.ref(wi)}</div>
        </div>
        <div className="options">
          {options.map((o, i) => {
            let cls = '';
            if (phase === 'feedback') cls = o.right ? 'right' : i === choice ? 'wrong' : '';
            else if (i === choice) cls = 'sel';
            return (
              <button key={i} className={`opt ${cls}`} disabled={phase !== 'ask'} onClick={() => setChoice(i)}>{o.text}</button>
            );
          })}
        </div>
      </div>

      {phase === 'ask' && (
        <div className="lesson-foot">
          <div className="foot-row">
            <button className="btn ghost big" disabled={busy} onClick={skip}>Skip</button>
            <button className="btn big" disabled={choice === null || busy} onClick={check}>Check</button>
          </div>
        </div>
      )}
      {phase === 'feedback' && result && (
        <div className={`lesson-foot ${result.ok ? 'ok' : 'bad'}`}>
          <div className="fb-title"><Icon name={result.ok ? 'check' : 'x'} size={24} stroke={3.2} /> {result.ok ? praise : 'Not quite'}</div>
          <div className="fb-body">
            {!result.ok && <>Correct answer: <b>{meaning}</b><br /></>}
            <span className="muted">{L.tr} · {L.label} · root <Ar>{r.letters.replace(/ /g, '')}</Ar></span>
          </div>
          <p className="trans">{q.sahih(ayahIdx)}</p>
          <GroupLine key={cur.id} group={group} />
          <button className={`btn wide big ${result.ok ? '' : 'red'}`} onClick={cont}>Continue</button>
        </div>
      )}
    </div>
  );
}
