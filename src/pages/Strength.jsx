import { useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { strengthOf, weakness, retrievability, State, STRENGTH_LABEL } from '../srs';
import { cardSummary } from '../cards';
import { Ar, Chip, Icon, Loading, go } from '../ui';

export default function Strength({ settings }) {
  const [tab, setTab] = useState('weak');
  const data = useLiveQuery(async () => {
    const [cards, entries] = await Promise.all([db.cards.toArray(), db.entries.toArray()]);
    const emap = new Map(entries.map((e) => [e.id, e]));
    const now = new Date();
    const rows = cards
      .filter((c) => !c.suspended && c.state !== State.New && emap.has(c.entryId))
      .map((c) => ({
        c, e: emap.get(c.entryId), st: strengthOf(c.s), w: weakness(settings, c.s, now),
        r: retrievability(settings, c.s, now), ...cardSummary(emap.get(c.entryId), c.itemId),
      }));
    return {
      weak: rows.filter((x) => x.st === 'weak' || x.c.s.lapses > 0).sort((a, b) => b.w - a.w),
      strong: rows.filter((x) => x.st === 'strong').sort((a, b) => b.c.s.stability - a.c.s.stability),
      reviewed: rows.length,
    };
  }, [settings]);
  if (!data) return <Loading />;
  const list = data[tab];

  return (
    <div className="page">
      <header className="page-head"><h1>Strength</h1></header>
      <div className="seg-ctl">
        <button className={tab === 'weak' ? 'on' : ''} onClick={() => setTab('weak')}>Weak ({data.weak.length})</button>
        <button className={tab === 'strong' ? 'on' : ''} onClick={() => setTab('strong')}>Strong ({data.strong.length})</button>
      </div>
      {tab === 'weak' && data.reviewed > 0 && (
        <button className="btn primary big wide" onClick={() => go('/study/weak')}><Icon name="play" size={18} /> Drill the 20 shakiest cards</button>
      )}
      <p className="muted small explain">
        {tab === 'weak'
          ? 'Cards you have forgotten at least once, or that FSRS rates as hard for you. Shakiest first.'
          : 'Cards you would still remember three weeks or more from now.'}
      </p>
      <div className="list">
        {list.map((x) => (
          <a key={x.c.id} className="entry-row" href={`#/entry/${x.e.id}`}>
            <div className="er-main">
              <div className="er-gloss" dir="auto">{x.en || '—'}</div>
              <div className="er-meta muted small">
                <Chip kind={x.st}>{STRENGTH_LABEL[x.st]}</Chip>
                {x.c.s.lapses > 0 && <span> forgot {x.c.s.lapses}×</span>}
                {x.r != null && <span> · recall now {Math.round(x.r * 100)}%</span>}
              </div>
            </div>
            <Ar className="er-ar">{x.ar}</Ar>
          </a>
        ))}
        {!list.length && (
          <p className="empty muted">
            {data.reviewed === 0 ? 'Nothing reviewed yet. Study first, then this fills up.' : tab === 'weak' ? 'No weak cards right now.' : 'Nothing has reached "strong" yet — that takes a few weeks of reviews.'}
          </p>
        )}
      </div>
    </div>
  );
}
