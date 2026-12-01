import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, buildQueue, reviewCard, undoReview, homeStats, isFreePractice, logPractice, groupOf } from '../db';
import { previewIntervals, fmtInterval, Rating, State } from '../srs';
import { useQuran, Snippet } from './Occurrences';
import { NotesView } from './Root';
import { Ar, Icon, Loading, ProgressRing, go } from '../ui';

const LEARN_AHEAD = 20 * 60000;
const PRAISE = ['Nice!', 'Correct!', 'Great job!', 'Spot on!', 'Excellent!'];

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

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

export default function Lesson({ settings, mode = 'normal', arg, arg2 }) {
  const { q } = useQuran();
  const rootStates = useLiveQuery(() => db.roots.toArray(), [], null);
  const [queue, setQueue] = useState(null);
  const [later, setLater] = useState([]);
  const [count, setCount] = useState(0);
  const [right, setRight] = useState(0);
  const [startAt, setStartAt] = useState(Date.now());
  const [phase, setPhase] = useState('ask'); // ask | feedback | reveal | done
  const [choice, setChoice] = useState(null);
  const [options, setOptions] = useState([]);
  const [result, setResult] = useState(null); // { ok, card }
  const [undo, setUndo] = useState(null);
  const [busy, setBusy] = useState(false);
  const [praise, setPraise] = useState(PRAISE[0]);
  const stats = useLiveQuery(() => homeStats(settings), [settings]);

  const limit = mode === 'normal' || mode === 'practice' ? settings.lessonSize : Infinity;

  useEffect(() => {
    buildQueue(settings, mode, arg, arg2).then(setQueue);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, arg, arg2]);

  const states = useMemo(() => new Map((rootStates || []).map((s) => [s.id, s])), [rootStates]);
  const meaningOf = useCallback((rootBw, M) => states.get(rootBw)?.forms?.[M.bw]?.myMeaning || M.gloss, [states]);
  const studyingIds = useMemo(() => (rootStates || []).filter((s) => s.studying).map((s) => s.id), [rootStates]);

  const cur = queue?.[0];
  const L = q && cur ? q.lemmaOf(cur.rootId, cur.lemma) : null;
  const isMC = !!cur && cur.state !== State.Review;
  const free = !!cur && isFreePractice(cur, mode);
  const wi = L ? L.words[(hash(cur.id) + (cur.s.reps || 0)) % L.words.length] : null;

  // New card on screen: reset the exercise.
  useEffect(() => {
    if (!q || !cur || !rootStates) return;
    if (!L) { setQueue((qq) => qq.slice(1)); return; } // form no longer in the data
    setPhase((p) => (p === 'done' ? p : 'ask'));
    setChoice(null);
    setResult(null);
    if (cur.state !== State.Review) setOptions(makeOptions(q, cur, L, meaningOf, studyingIds));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cur, q, !!rootStates]);

  const advance = useCallback((rest, l) => {
    const now = Date.now();
    const ready = l.filter((c) => c.due <= now).sort((a, b) => a.due - b.due);
    let wait = l.filter((c) => c.due > now);
    let nq = [...ready, ...rest];
    if (!nq.length && wait.length) {
      wait.sort((a, b) => a.due - b.due);
      if (wait[0].due - now <= LEARN_AHEAD) { nq = [wait[0]]; wait = wait.slice(1); }
    }
    setQueue(nq);
    setLater(wait);
  }, []);

  const finish = useCallback((graded, ok) => {
    const stillLearning = graded.state !== State.Review && graded.due - Date.now() < 864e5;
    const n = count + 1;
    setCount(n);
    if (ok) setRight((x) => x + 1);
    advance(queue.slice(1), stillLearning ? [...later, graded] : later);
    if (n >= limit) setPhase('done');
  }, [count, limit, queue, later, advance]);

  const grade = useCallback(async (g, kind) => {
    if (!cur || busy) return null;
    setBusy(true);
    try {
      const res = await reviewCard(cur, g, settings, kind);
      setUndo({ prev: cur, logId: res.logId, queue, later, count, right });
      return res.card;
    } finally {
      setBusy(false);
    }
  }, [cur, busy, settings, queue, later, count, right]);

  const check = async () => {
    if (choice === null) return;
    const ok = options[choice].right;
    const graded = await grade(ok ? Rating.Good : Rating.Again, 'mc');
    if (!graded) return;
    setPraise(PRAISE[Math.floor(Math.random() * PRAISE.length)]);
    setResult({ ok, card: graded });
    setPhase('feedback');
  };

  const cont = () => { if (result) finish(result.card, result.ok); };

  const recall = async (g) => {
    const graded = await grade(g, 'recall');
    if (graded) finish(graded, g >= Rating.Good);
  };

  // Practice on a card that isn't due: no rescheduling. Missed ones come back later in the session.
  const practice = async (ok) => {
    if (!cur || busy) return;
    setBusy(true);
    try {
      const logId = await logPractice(cur, ok);
      setUndo({ prev: cur, logId, queue, later, count, right, free: true });
      const n = count + 1;
      setCount(n);
      if (ok) setRight((x) => x + 1);
      const rest = queue.slice(1);
      advance(ok ? rest : [...rest, cur], later);
      if (n >= limit) setPhase('done');
    } finally {
      setBusy(false);
    }
  };

  const doUndo = async () => {
    if (!undo) return;
    if (undo.free) await db.logs.delete(undo.logId);
    else await undoReview(undo);
    setQueue(undo.queue);
    setLater(undo.later);
    setCount(undo.count);
    setRight(undo.right);
    setPhase('ask');
    setUndo(null);
  };

  const nextLesson = () => {
    setCount(0);
    setRight(0);
    setStartAt(Date.now());
    setUndo(null);
    setPhase('ask');
  };

  useEffect(() => {
    const k = (e) => {
      if (e.target.closest('input, textarea')) return;
      if (phase === 'ask' && isMC && ['1', '2', '3', '4'].includes(e.key)) setChoice(Number(e.key) - 1);
      else if (phase === 'ask' && isMC && e.key === 'Enter') check();
      else if (phase === 'feedback' && e.key === 'Enter') cont();
      else if (phase === 'ask' && !isMC && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setPhase('reveal'); }
      else if (phase === 'reveal' && free && ['1', '2'].includes(e.key)) practice(e.key === '2');
      else if (phase === 'reveal' && !free && ['1', '2', '3', '4'].includes(e.key)) recall(Number(e.key));
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });

  if (!q || !queue || !rootStates) return <Loading />;

  const remaining = queue.length + later.length;
  const total = mode === 'normal' ? Math.min(limit, count + remaining) : count + remaining;
  const pct = total ? (count / total) * 100 : 100;

  const top = (
    <div className="lesson-top">
      <button className="icon-btn" aria-label="Close" onClick={() => go('/')}><Icon name="close" /></button>
      <div className="pbar"><div style={{ width: `${pct}%` }} /></div>
      <button className="icon-btn" aria-label="Undo" disabled={!undo || busy} onClick={doUndo}><Icon name="undo" /></button>
    </div>
  );

  if (phase === 'done' || !cur) {
    const secs = Math.round((Date.now() - startAt) / 1000);
    const more = remaining > 0;
    return (
      <div className="lesson">
        {top}
        <div className="done-screen">
          <div className="done-ico"><Icon name="check" size={56} stroke={3} /></div>
          <h1>{count ? 'Lesson complete!' : 'Nothing to study right now'}</h1>
          {count > 0 && (
            <div className="tiles">
              <div className="tile" style={{ '--c': 'var(--orange)' }}><span>Answers</span><b>{count}</b></div>
              <div className="tile" style={{ '--c': 'var(--green)' }}><span>Accuracy</span><b>{Math.round((right / count) * 100)}%</b></div>
              <div className="tile" style={{ '--c': 'var(--blue)' }}><span>Time</span><b>{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}</b></div>
            </div>
          )}
          {stats && (
            <ProgressRing value={stats.done} max={stats.goal} size={110} stroke={12}>
              <b>{stats.done}</b><span>of {stats.goal}</span>
            </ProgressRing>
          )}
          {stats && stats.streak > 0 && <div className="stat flame"><Icon name="flame" size={26} /> {stats.streak} day streak</div>}
        </div>
        <div className="lesson-foot">
          {more && <button className="btn wide big" onClick={nextLesson}>Keep going ({remaining} left)</button>}
          <button className={`btn wide ${more ? 'ghost' : 'big'}`} onClick={() => go('/')}>{more ? 'Done for now' : 'Continue'}</button>
        </div>
      </div>
    );
  }

  if (!L || wi === null) return <div className="lesson">{top}<Loading /></div>;
  const r = q.rootByBw(cur.rootId);
  const meaning = meaningOf(cur.rootId, L);
  const ayahIdx = q.word(wi).ayah;
  const long = L.ar.replace(/[ً-ٰٟۖ-ۭ]/g, '').length > 9;
  const ivl = !isMC && !free ? previewIntervals(settings, cur.s) : null;
  const group = groupOf(states.get(cur.rootId), cur.lemma);

  return (
    <div className="lesson">
      {top}
      <div className="lesson-body">
        <div className="prompt">{isMC ? (cur.state === State.New ? 'New word! What does it mean?' : 'What does this mean?') : 'Do you remember this?'}</div>
        <div className="qcard">
          {free && <span className="pill blue">Practice · doesn’t change its schedule</span>}
          <Ar as="div" className={`qword ${long ? 'long' : ''}`}>{L.ar}</Ar>
          {settings.showContext && <Snippet q={q} wi={wi} />}
          <div className="qmeta">{q.ref(wi)}</div>
          {phase === 'reveal' && (
            <div className="reveal">
              <div className="mean" dir="auto">{meaning}</div>
              <div className="qmeta">{L.tr} · {L.label} · root <Ar>{r.letters.replace(/ /g, '')}</Ar></div>
              <p className="trans">{q.sahih(ayahIdx)}</p>
              <GroupLine key={cur.id} group={group} />
            </div>
          )}
        </div>
        {isMC && (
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
        )}
      </div>

      {isMC && phase === 'ask' && (
        <div className="lesson-foot">
          <button className="btn wide big" disabled={choice === null || busy} onClick={check}>Check</button>
        </div>
      )}
      {isMC && phase === 'feedback' && result && (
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
      {!isMC && phase === 'ask' && (
        <div className="lesson-foot">
          <button className="btn wide big blue" onClick={() => setPhase('reveal')}>Show meaning</button>
        </div>
      )}
      {!isMC && phase === 'reveal' && free && (
        <div className="lesson-foot">
          <div className="grades" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <button className="btn red" disabled={busy} onClick={() => practice(false)}>Didn’t know</button>
            <button className="btn" disabled={busy} onClick={() => practice(true)}>Knew it</button>
          </div>
        </div>
      )}
      {!isMC && phase === 'reveal' && !free && (
        <div className="lesson-foot">
          <div className="grades">
            {[[Rating.Again, 'Again', 'red'], [Rating.Hard, 'Hard', 'orange'], [Rating.Good, 'Good', ''], [Rating.Easy, 'Easy', 'blue']].map(([g, label, c]) => (
              <button key={g} className={`btn ${c}`} disabled={busy} onClick={() => recall(g)}>
                {label}<small>{fmtInterval(ivl[g])}</small>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
