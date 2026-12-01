import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, homeStats } from '../db';
import { strengthOf, State } from '../srs';
import { useQuran } from './Occurrences';
import { SyncLine } from './SyncPanel';
import { Ar, Icon, Loading, ProgressRing, go } from '../ui';

function when(ts) {
  if (!ts) return '';
  const ms = ts - Date.now();
  if (ms < 3600e3) return `in ${Math.max(1, Math.round(ms / 60000))} min`;
  if (ms < 864e5) return `in ${Math.round(ms / 3600e3)} h`;
  return `in ${Math.round(ms / 864e5)} days`;
}

export default function Learn({ settings }) {
  const { q } = useQuran();
  const st = useLiveQuery(() => homeStats(settings), [settings]);
  const data = useLiveQuery(async () => {
    const [roots, cards] = await Promise.all([db.roots.toArray(), db.cards.toArray()]);
    return { roots: roots.filter((r) => r.studying), cards };
  }, [], null);

  const rows = useMemo(() => {
    if (!q || !data) return [];
    const now = Date.now();
    const by = new Map();
    for (const c of data.cards) {
      if (c.suspended) continue;
      if (!by.has(c.rootId)) by.set(c.rootId, []);
      by.get(c.rootId).push(c);
    }
    return data.roots.map((s) => {
      const r = q.rootByBw(s.id);
      const cs = by.get(s.id) || [];
      const learned = cs.filter((c) => c.state === State.Review).length;
      const due = cs.filter((c) => c.state !== State.New && c.due <= now + 20 * 60000).length;
      const fresh = cs.filter((c) => c.state === State.New).length;
      const kinds = cs.map((c) => strengthOf(c.s));
      const health = kinds.includes('weak') ? 'weak' : !learned ? 'new' : kinds.every((k) => k === 'strong') ? 'strong' : 'okay';
      return { s, r, total: cs.length, learned, due, fresh, health };
    }).filter((x) => x.r).sort((a, b) => b.due - a.due || (b.s.startedAt || 0) - (a.s.startedAt || 0));
  }, [q, data]);

  if (!st || !q || !data) return <Loading />;
  const work = st.due + st.fresh;
  const top10 = q.roots.slice().sort((a, b) => a.rank - b.rank).slice(0, 10).reduce((n, r) => n + r.count, 0);
  const pct = Math.round((top10 / q.totalWords) * 100);

  return (
    <div className="page">
      <div className="statbar">
        <span className={`stat flame ${st.streak ? '' : 'off'}`} title="Days in a row you hit your daily goal"><Icon name="flame" size={26} /> {st.streak}</span>
        <SyncLine settings={settings} />
        <span className="stat gem" title="Roots you're studying">{st.studyingRoots} <span className="small muted">roots</span></span>
      </div>

      <section className="box hero">
        <ProgressRing value={st.done} max={st.goal}>
          <b>{st.done}</b>
          <span>of {st.goal} today</span>
        </ProgressRing>
        {st.done >= st.goal && <div className="pill orange"><Icon name="flame" size={16} /> Daily goal done</div>}
        {work > 0 ? (
          <>
            <button className="btn big wide" onClick={() => go('/lesson')}>Start lesson</button>
            <div className="hero-sub">{st.due} to review · {st.fresh} new form{st.fresh === 1 ? '' : 's'}</div>
          </>
        ) : st.studyingRoots ? (
          <>
            <div className="hero-sub">All caught up.{st.nextDue ? ` Next review ${when(st.nextDue)}.` : ''}</div>
            {st.forms - st.fresh > 0 && <button className="btn big wide blue" onClick={() => go('/lesson/practice')}>Practice anyway</button>}
            <button className="btn ghost wide" onClick={() => go('/roots')}>Pick more roots</button>
          </>
        ) : (
          <>
            <h2>Pick your first roots</h2>
            <div className="hero-sub">The 10 most common roots make up {pct}% of all the words in the Qur’an. Start there.</div>
            <button className="btn big wide blue" onClick={() => go('/roots')}>Browse roots</button>
          </>
        )}
      </section>

      {work > 0 && st.forms - st.fresh > 0 && (
        <section className="box" style={{ flexDirection: 'row', alignItems: 'center' }}>
          <div style={{ flex: 1 }}>
            <h3>Practice everything</h3>
            <p className="muted small">Revise all your started words, weakest first. Words that aren’t due keep their schedule.</p>
          </div>
          <button className="btn blue sm" onClick={() => go('/lesson/practice')}>Practice</button>
        </section>
      )}

      {st.weakCount > 0 && (
        <section className="box" style={{ flexDirection: 'row', alignItems: 'center' }}>
          <div style={{ flex: 1 }}>
            <h3>{st.weakCount} shaky form{st.weakCount > 1 ? 's' : ''}</h3>
            <p className="muted small">Ones you keep forgetting.</p>
          </div>
          <button className="btn orange sm" onClick={() => go('/lesson/weak')}>Practice</button>
        </section>
      )}

      {rows.length > 0 && (
        <>
          <div className="section-head">
            <h2>Studying</h2>
            <span className="muted small">≈{st.load} reviews a day</span>
          </div>
          <div className="rlist">
            {rows.map(({ s, r, total, learned, due, fresh, health }) => (
              <div key={s.id} className="rrow studying" onClick={() => go(`/root/${encodeURIComponent(s.id)}`)}>
                <div className="rbadge"><Ar className="root-letters">{r.letters}</Ar></div>
                <div className="rmain">
                  <div className="rtitle">{s.myTitle || r.title}</div>
                  <div className="pbar"><div style={{ width: `${total ? (learned / total) * 100 : 0}%`, background: `var(--c-${health === 'new' ? 'learning' : health})` }} /></div>
                  <div className="rmeta">
                    <span>{learned}/{total} learned</span>
                    {due > 0 && <span className="pill blue">{due} due</span>}
                    {fresh > 0 && <span className="pill">{fresh} new</span>}
                  </div>
                </div>
                <Icon name="chevron" size={20} />
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
