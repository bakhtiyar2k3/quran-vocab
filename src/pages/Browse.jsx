import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db';
import { normSearch } from '../arabic';
import { strengthOf, State } from '../srs';
import { headword, gloss } from '../cards';
import { Ar, Dot, Icon, Loading, go } from '../ui';

function haystack(e) {
  const parts = [e.word, e.meaning, e.ayah, e.refs, e.notes, e.root, e.title, e.usage, e.collection, ...(e.tags || [])];
  for (const r of e.related || []) parts.push(r.ar, r.en, r.ayah, r.refs, r.note);
  for (const b of e.blocks || []) {
    parts.push(b.heading, b.text);
    for (const it of b.items || []) parts.push(it.ar, it.tr, it.en, it.ref, it.eg);
  }
  const hay = normSearch(parts.filter(Boolean).join(' • '));
  return { hay, flat: hay.replace(/\s/g, '') };
}

export function entryStrength(cards = []) {
  const act = cards.filter((c) => !c.suspended);
  if (!act.length) return 'new';
  const ks = act.map((c) => strengthOf(c.s));
  if (ks.includes('weak')) return 'weak';
  if (ks.every((k) => k === 'new')) return 'new';
  if (ks.includes('learning')) return 'learning';
  if (ks.every((k) => k === 'strong')) return 'strong';
  return 'okay';
}

export default function Browse({ filter, value }) {
  const initial = filter === 'c' ? `c:${value}` : filter === 'f' ? value : 'all';
  const [q, setQ] = useState('');
  const [chip, setChip] = useState(initial);
  const [sort, setSort] = useState('added');
  const [menu, setMenu] = useState(false);

  const data = useLiveQuery(async () => {
    const [entries, cards] = await Promise.all([db.entries.toArray(), db.cards.toArray()]);
    const by = new Map();
    for (const c of cards) {
      if (!by.has(c.entryId)) by.set(c.entryId, []);
      by.get(c.entryId).push(c);
    }
    return { entries, by };
  }, []);

  const index = useMemo(() => (data ? data.entries.map((e) => ({ e, ...haystack(e), cards: data.by.get(e.id) || [] })) : []), [data]);
  const collections = useMemo(() => [...new Set(index.map((x) => x.e.collection))], [index]);

  if (!data) return <Loading />;

  const nq = normSearch(q.trim());
  const nqFlat = nq.replace(/\s/g, '');
  let list = index.map((x) => ({ ...x, st: entryStrength(x.cards) }));
  if (nq) list = list.filter((x) => x.hay.includes(nq) || (nqFlat.length > 1 && x.flat.includes(nqFlat)));
  if (chip.startsWith('c:')) list = list.filter((x) => x.e.collection === chip.slice(2));
  if (chip === 'weak') list = list.filter((x) => x.st === 'weak');
  if (chip === 'flag') list = list.filter((x) => x.e.flag);
  if (chip === 'new') list = list.filter((x) => x.cards.every((c) => c.state === State.New));
  const rank = { weak: 0, learning: 1, okay: 2, new: 3, strong: 4 };
  if (sort === 'added') list.sort((a, b) => a.e.createdAt - b.e.createdAt);
  if (sort === 'recent') list.sort((a, b) => b.e.updatedAt - a.e.updatedAt);
  if (sort === 'weak') list.sort((a, b) => rank[a.st] - rank[b.st] || a.e.createdAt - b.e.createdAt);

  const chips = [['all', 'All'], ...collections.map((c) => [`c:${c}`, c]), ['weak', 'Weak'], ['flag', 'To check'], ['new', 'Not started']];

  return (
    <div className="page">
      <header className="page-head"><h1>Words</h1><span className="muted small">{list.length} of {index.length}</span></header>
      <div className="search">
        <Icon name="search" size={18} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Arabic or English (harakat optional)" dir="auto" />
        {q && <button className="icon-btn sm" onClick={() => setQ('')} aria-label="Clear"><Icon name="close" size={16} /></button>}
      </div>
      <div className="chips">
        {chips.map(([k, label]) => (
          <button key={k} className={`fchip ${chip === k ? 'on' : ''}`} onClick={() => setChip(k)}>{label}</button>
        ))}
      </div>
      <div className="sortrow">
        <span className="muted small">Sort</span>
        {[['added', 'Order added'], ['weak', 'Weakest first'], ['recent', 'Recently edited']].map(([k, l]) => (
          <button key={k} className={`link-btn ${sort === k ? 'on' : ''}`} onClick={() => setSort(k)}>{l}</button>
        ))}
      </div>
      <div className="list">
        {list.map(({ e, st, cards }) => (
          <a key={e.id} className="entry-row" href={`#/entry/${e.id}`}>
            <div className="er-main">
              <div className="er-gloss" dir="auto">{gloss(e) || <span className="muted">no meaning yet</span>}</div>
              <div className="er-meta muted small">
                <Dot kind={st} /> {e.kind === 'root' ? 'Root' : e.collection} · {(() => { const n = cards.filter((c) => !c.suspended).length; return `${n} card${n === 1 ? '' : 's'}`; })()}
                {e.flag && <span className="er-flag"> · <Icon name="flag" size={12} /> check</span>}
              </div>
            </div>
            <Ar className={`er-ar ${e.kind === 'root' ? 'root-letters' : ''}`}>{headword(e)}</Ar>
          </a>
        ))}
        {!list.length && <p className="empty muted">Nothing matches.</p>}
      </div>
      {menu && <div className="scrim" onClick={() => setMenu(false)} />}
      <div className="fab-wrap">
        {menu && (
          <div className="fab-menu">
            <button onClick={() => go('/new/word')}>Add a word</button>
            <button onClick={() => go('/new/root')}>Add a root</button>
          </div>
        )}
        <button className="fab" aria-label="Add" onClick={() => setMenu((m) => !m)}><Icon name={menu ? 'close' : 'plus'} /></button>
      </div>
    </div>
  );
}
