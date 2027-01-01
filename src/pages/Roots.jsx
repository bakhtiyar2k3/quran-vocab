import { useEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveSettings, setStudying, useStrengths } from '../db';
import { rootLevel } from '../strength';
import { Dot } from '../colours';
import { setNavList } from '../nav';
import { normAr } from '../arabic';
import { useQuran } from './Occurrences';
import { Ar, Icon, Loading, Toggle, go, useToast } from '../ui';

function useSessionState(key, init) {
  const [v, setV] = useState(() => {
    try { const s = sessionStorage.getItem(key); return s === null ? init : JSON.parse(s); } catch { return init; }
  });
  useEffect(() => { try { sessionStorage.setItem(key, JSON.stringify(v)); } catch { /* fine */ } }, [key, v]);
  return [v, setV];
}

const flat = (s) => normAr(s).replace(/\s/g, '');

export default function Roots({ settings }) {
  const { q, err } = useQuran();
  const states = useLiveQuery(() => db.roots.toArray(), [], null);
  const cards = useLiveQuery(() => db.cards.toArray(), [], null);
  const str = useStrengths();
  const [query, setQuery] = useSessionState('qv-roots-q', '');
  const [filter, setFilter] = useSessionState('qv-roots-f', 'all');
  // Where you were in the list, so coming back from a root lands you in the same spot.
  const saved = useRef((() => { try { return JSON.parse(sessionStorage.getItem('qv-roots-pos') || 'null'); } catch { return null; } })());
  const [limit, setLimit] = useState(saved.current?.limit || 60);
  const restored = useRef(false);
  const firstFilter = useRef(true);
  const sentinel = useRef(null);
  const toast = useToast();
  const sort = settings.rootSort;

  const index = useMemo(() => (q ? q.roots.map((r) => ({
    r,
    hay: `${flat(r.letters)} ${r.lemmas.map((li) => flat(q.lemmas[li].ar)).join(' ')} ${r.title.toLowerCase()} ${r.lemmas.map((li) => q.lemmas[li].gloss.toLowerCase()).join(' ')}`,
  })) : []), [q]);

  useEffect(() => {
    if (firstFilter.current) { firstFilter.current = false; return; }
    setLimit(60);
    try { sessionStorage.removeItem('qv-roots-pos'); } catch { /* fine */ }
  }, [query, filter, sort]);
  useEffect(() => {
    if (restored.current || !q || !states || !cards) return;
    restored.current = true;
    const y = saved.current?.y;
    if (y) requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo(0, y)));
  }, [q, states, cards]);
  const open = (bw, ids, label) => {
    try { sessionStorage.setItem('qv-roots-pos', JSON.stringify({ y: window.scrollY, limit })); } catch { /* fine */ }
    setNavList(ids, label);
    go(`/root/${encodeURIComponent(bw)}`);
  };
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return undefined;
    const io = new IntersectionObserver((es) => { if (es[0].isIntersecting) setLimit((n) => n + 80); }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  });

  if (err) return <div className="page"><p className="err">Qur’an data missing: {err}</p></div>;
  if (!q || !states || !cards || !str) return <Loading />;

  const st = new Map(states.map((s) => [s.id, s]));
  const studying = states.filter((s) => s.studying);
  const activeCards = cards.filter((c) => !c.suspended);
  const cardsOf = new Map();
  for (const c of activeCards) { if (!cardsOf.has(c.rootId)) cardsOf.set(c.rootId, []); cardsOf.get(c.rootId).push(c); }
  const nq = query.trim();
  const nflat = flat(nq);
  const nlow = nq.toLowerCase();
  let list = index;
  const rankQ = nq.match(/^#?\s*(\d+)$/);
  if (rankQ) list = list.filter((x) => x.r.rank === Number(rankQ[1]));
  else if (nq) list = list.filter((x) => (nflat && x.hay.includes(nflat)) || x.hay.includes(nlow));
  if (filter === 'studying') list = list.filter((x) => st.get(x.r.bw)?.studying);
  if (filter === 'new') list = list.filter((x) => !st.get(x.r.bw)?.startedAt);
  list = [...list].sort((a, b) => (sort === 'freq-asc' ? a.r.count - b.r.count || b.r.rank - a.r.rank : a.r.rank - b.r.rank));
  const listIds = list.map((x) => x.r.bw);
  const listLabel = nq ? 'Search' : { all: 'All roots', studying: 'Studying', new: 'Not started' }[filter];

  const toggle = async (r, on) => {
    await setStudying(r.bw, on);
    const ar = `\u2068${r.letters.replace(/ /g, '')}\u2069`;
    toast(on ? `Added ${ar} · ${r.lemmas.length} form${r.lemmas.length > 1 ? 's' : ''}` : `Paused ${ar}`);
  };

  return (
    <div className="page">
      <div className="section-head" style={{ alignItems: 'center' }}>
        <div>
          <h1>All roots</h1>
          <span className="muted small">{list.length.toLocaleString()} of {q.roots.length.toLocaleString()}</span>
        </div>
        <button className="btn ghost sm" onClick={() => saveSettings({ rootSort: sort === 'freq-asc' ? 'freq-desc' : 'freq-asc' })}>
          <Icon name="sort" size={16} /> {sort === 'freq-asc' ? 'Rarest first' : 'Most used first'}
        </button>
      </div>
      {studying.length > 0 && (
        <p className="muted small">
          Studying <b>{studying.length}</b> root{studying.length > 1 ? 's' : ''} · {activeCards.length} words
        </p>
      )}
      <div className="sticky">
        <div className="search">
          <Icon name="search" size={18} />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search Arabic, English or #rank" dir="auto" />
          {query && <button className="icon-btn" style={{ width: 32, height: 32 }} onClick={() => setQuery('')} aria-label="Clear"><Icon name="close" size={16} /></button>}
        </div>
        <div className="seg">
          {[['all', 'All'], ['studying', 'Studying'], ['new', 'Not started']].map(([k, l]) => (
            <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>
          ))}
        </div>
      </div>
      <div className="rlist">
        {list.slice(0, limit).map(({ r }) => {
          const s = st.get(r.bw);
          const on = !!s?.studying;
          return (
            <div key={r.bw} className={`rrow ${on ? 'studying' : ''}`} onClick={() => open(r.bw, listIds, listLabel)}>
              <div className="rbadge"><Ar className="root-letters">{r.letters}</Ar></div>
              <div className="rmain">
                <div className="rtitle">{on && <Dot level={rootLevel(cardsOf.get(r.bw) || [], str)} />} {s?.myTitle || r.title || '—'}</div>
                <div className="rmeta">
                  <span className="freq">{r.count.toLocaleString()}×</span>
                  <span>· #{r.rank}</span>
                  <span>· {r.lemmas.length} form{r.lemmas.length > 1 ? 's' : ''}</span>
                  {on && <span className="pill green">Studying</span>}
                  {!on && s?.startedAt && <span className="pill">Paused</span>}
                </div>
              </div>
              <Toggle on={on} label={on ? 'Stop studying' : 'Start studying'} onChange={(v) => toggle(r, v)} />
            </div>
          );
        })}
        {!list.length && <p className="empty">Nothing matches.</p>}
        {list.length > limit && <div ref={sentinel} className="sentinel" />}
      </div>
    </div>
  );
}
