import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, useStrengths } from '../db';
import { tally, rootLevel } from '../strength';
import { ColourBar, Legend, Dot } from '../colours';
import { setNavList } from '../nav';
import { useQuran } from './Occurrences';
import { SyncLine } from './SyncPanel';
import { Ar, Icon, Loading, go } from '../ui';

export default function Learn({ settings }) {
  const { q } = useQuran();
  const str = useStrengths();
  const data = useLiveQuery(async () => {
    const [roots, cards] = await Promise.all([db.roots.toArray(), db.cards.toArray()]);
    return { roots: roots.filter((r) => r.studying), cards: cards.filter((c) => !c.suspended) };
  }, [], null);

  const rows = useMemo(() => {
    if (!q || !data || !str) return [];
    const by = new Map();
    for (const c of data.cards) {
      if (!by.has(c.rootId)) by.set(c.rootId, []);
      by.get(c.rootId).push(c);
    }
    const out = data.roots.map((s) => {
      const r = q.rootByBw(s.id);
      const cs = by.get(s.id) || [];
      return { s, r, t: tally(cs, str), level: rootLevel(cs, str) };
    }).filter((x) => x.r);
    // Same order as the All roots list, so the arrows on a root page go the way you expect.
    const asc = settings.rootSort === 'freq-asc';
    return out.sort((a, b) => (asc ? a.r.count - b.r.count || b.r.rank - a.r.rank : a.r.rank - b.r.rank));
  }, [q, data, str, settings.rootSort]);

  if (!q || !data || !str) return <Loading />;
  const all = tally(data.cards, str);
  const top10 = q.roots.slice().sort((a, b) => a.rank - b.rank).slice(0, 10).reduce((n, r) => n + r.count, 0);
  const pct = Math.round((top10 / q.totalWords) * 100);
  const open = (bw) => {
    setNavList(rows.map((x) => x.s.id), 'Studying');
    go(`/root/${encodeURIComponent(bw)}`);
  };

  return (
    <div className="page">
      <div className="statbar">
        <SyncLine settings={settings} />
        <span className="stat gem" title="Roots you're studying">{data.roots.length} <span className="small muted">roots</span></span>
      </div>

      <section className="box hero">
        {all.total > 0 ? (
          <>
            <div className="hero-count"><b>{all.total}</b><span>word{all.total === 1 ? '' : 's'} to practise</span></div>
            <ColourBar t={all} />
            <Legend t={all} />
            <button className="btn big wide" onClick={() => go('/lesson')}>Practice</button>
            <div className="hero-sub">{all.new ? `New words first, then weakest first.` : 'Weakest first.'} Stop whenever you like.</div>
          </>
        ) : data.roots.length ? (
          <>
            <h2>No words switched on</h2>
            <div className="hero-sub">The roots you’re studying have all their forms or groups switched off.</div>
            <button className="btn ghost wide" onClick={() => go('/roots')}>Go to roots</button>
          </>
        ) : (
          <>
            <h2>Pick your first roots</h2>
            <div className="hero-sub">The 10 most common roots make up {pct}% of all the words in the Qur’an. Start there.</div>
            <button className="btn big wide blue" onClick={() => go('/roots')}>Browse roots</button>
          </>
        )}
      </section>

      {rows.length > 0 && (
        <>
          <div className="section-head">
            <h2>Studying</h2>
          </div>
          <div className="rlist">
            {rows.map(({ s, r, t, level }) => (
              <div key={s.id} className="rrow studying" onClick={() => open(s.id)}>
                <div className="rbadge"><Ar className="root-letters">{r.letters}</Ar></div>
                <div className="rmain">
                  <div className="rtitle"><Dot level={level} /> {s.myTitle || r.title}</div>
                  <ColourBar t={t} />
                  <div className="rmeta">
                    <span>#{r.rank}</span>
                    <span>· {t.total} word{t.total === 1 ? '' : 's'}</span>
                    {t.new > 0 && <span className="pill">{t.new} new</span>}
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
