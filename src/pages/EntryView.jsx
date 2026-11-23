import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveEntry, deleteEntry } from '../db';
import { strengthOf, State, fmtInterval } from '../srs';
import { Ar, Rich, Chip, Toggle, Icon, Loading, TopBar, go, back, replace } from '../ui';
import { RootOccurrences, WordRoot } from './QuranBits';

const showLink = (l) => l && !/analyzequran/i.test(l);

function CardState({ card }) {
  if (!card) return null;
  if (card.suspended) return <Chip kind="off">Off</Chip>;
  const st = strengthOf(card.s);
  const due = card.state !== State.New && card.due > Date.now() ? ` · ${fmtInterval(card.due - Date.now())}` : '';
  return <Chip kind={st}>{st === 'new' ? 'New' : `${st[0].toUpperCase()}${st.slice(1)}${due}`}</Chip>;
}

function FlagBox({ e }) {
  if (!e.flag) return null;
  return (
    <div className="flagbox">
      <div className="flagbox-head"><Icon name="flag" size={16} /> Correction to check</div>
      <Rich text={e.flag} />
      <div className="row-btns">
        <button className="btn sm" onClick={() => go(`/edit/${e.id}`)}>Fix in editor</button>
        <button className="btn sm ghost" onClick={() => saveEntry({ ...e, flag: '' })}>Dismiss</button>
      </div>
    </div>
  );
}

export default function EntryView({ id }) {
  const e = useLiveQuery(async () => (await db.entries.get(id)) ?? null, [id], 'loading');
  const cards = useLiveQuery(() => db.cards.where('entryId').equals(id).toArray(), [id], []);
  if (e === 'loading') return <Loading />;
  if (!e) return <div className="page"><TopBar onBack={() => back('/browse')} title="" /><p className="empty muted">This entry no longer exists.</p></div>;

  const cmap = new Map(cards.map((c) => [c.itemId, c]));
  const active = cards.filter((c) => !c.suspended).length;

  const setStudy = async (itemId, on) => {
    const n = structuredClone(e);
    if (itemId === 'main') n.study = on;
    else if (n.kind === 'word') n.related.find((r) => r.id === itemId).study = on;
    else for (const b of n.blocks) for (const it of b.items) if (it.id === itemId) it.study = on;
    await saveEntry(n);
  };
  const setBlock = async (blockId, on) => {
    const n = structuredClone(e);
    for (const it of n.blocks.find((b) => b.id === blockId).items) it.study = on;
    await saveEntry(n);
  };
  const remove = async () => {
    if (!confirm('Delete this entry and its review history? This cannot be undone.')) return;
    await deleteEntry(e.id);
    replace('/browse');
  };

  const actions = (
    <div className="row-btns sticky-actions">
      <button className="btn primary" disabled={!active} onClick={() => go(`/study/entry/${e.id}`)}><Icon name="play" size={16} /> Practice ({active})</button>
      <button className="btn" onClick={() => go(`/edit/${e.id}`)}><Icon name="edit" size={16} /> Edit</button>
      <button className="icon-btn danger" aria-label="Delete" onClick={remove}><Icon name="trash" /></button>
    </div>
  );

  if (e.kind === 'word') {
    const main = cmap.get('main');
    return (
      <div className="page">
        <TopBar onBack={() => back('/browse')} title={e.collection} />
        <section className="entry-head">
          <Ar as="h1" className="eh-ar">{e.word}</Ar>
          <div className="eh-gloss" dir="auto">{e.meaning}</div>
          {e.myGloss && <div className="eh-mygloss" dir="auto">{e.myGloss}</div>}
          <div className="eh-sub">
            {e.refs && <span className="refs">{e.refs}</span>}
            <span className="study-toggle"><CardState card={main} /><Toggle on={e.study !== false} label="Study this card" onChange={(on) => setStudy('main', on)} /></span>
          </div>
          {e.ayah && <Ar as="blockquote" className="ayah">{e.ayah}</Ar>}
        </section>
        <FlagBox e={e} />
        {e.notes && <section className="panel"><h3>Notes</h3><Rich text={e.notes} /></section>}
        {(e.related || []).length > 0 && (
          <section className="panel">
            <h3>Related forms</h3>
            {e.related.map((r) => (
              <div key={r.id} className="item-row">
                <div className="ir-top">
                  <Ar className="ir-ar">{r.ar || e.word}</Ar>
                  <span className="study-toggle"><CardState card={cmap.get(r.id)} /><Toggle on={r.study !== false} label="Study this card" onChange={(on) => setStudy(r.id, on)} /></span>
                </div>
                <div className="ir-en" dir="auto">{r.en}</div>
                {r.myGloss && <div className="ir-gloss" dir="auto">{r.myGloss}</div>}
                {r.ayah && <Ar as="div" className="ir-ayah">{r.ayah}</Ar>}
                {(r.refs || r.note) && <div className="ir-meta">{r.refs && <span className="refs">{r.refs}</span>}<Rich text={r.note} /></div>}
              </div>
            ))}
          </section>
        )}
        <WordRoot entry={e} />
        {showLink(e.link) && <a className="btn ghost wide" href={encodeURI(e.link)} target="_blank" rel="noreferrer"><Icon name="link" size={16} /> Open link</a>}
        {actions}
      </div>
    );
  }

  return (
    <div className="page">
      <TopBar onBack={() => back('/browse')} title={e.collection} />
      <section className="entry-head">
        <Ar as="h1" className="eh-ar root-letters">{e.root}</Ar>
        <div className="eh-gloss" dir="auto">{e.title}</div>
        {e.myGloss && <div className="eh-mygloss" dir="auto">{e.myGloss}</div>}
        {e.frequency && <div className="eh-sub"><span className="muted small">{e.frequency}</span></div>}
      </section>
      <FlagBox e={e} />
      {e.meaning && <section className="panel"><h3>Meaning</h3><Rich text={e.meaning} /></section>}
      {e.usage && <section className="panel"><h3>Usage</h3><Rich text={e.usage} /></section>}
      {(e.blocks || []).map((b) => {
        const allOn = b.items.length > 0 && b.items.every((it) => it.study !== false);
        return (
          <section key={b.id} className="panel">
            <div className="block-head">
              <h3>{b.heading}</h3>
              {b.items.length > 0 && <span className="study-toggle"><span className="muted small">{allOn ? 'All on' : 'Some off'}</span><Toggle on={allOn} label="Study all in section" onChange={(on) => setBlock(b.id, on)} /></span>}
            </div>
            {b.text && <Rich text={b.text} className="block-text" />}
            {b.items.map((it) => (
              <div key={it.id} className="item-row">
                <div className="ir-top">
                  <Ar className="ir-ar">{it.ar}</Ar>
                  <span className="study-toggle"><CardState card={cmap.get(it.id)} /><Toggle on={it.study !== false} label="Study this card" onChange={(on) => setStudy(it.id, on)} /></span>
                </div>
                <div className="ir-en" dir="auto">{it.en}{it.tr && <span className="ir-tr"> · {it.tr}</span>}</div>
                {it.kind && <div className="ir-meta"><span>{it.kind}{it.count ? ` · ${it.count}× in the Qur’an` : ''}</span></div>}
                {it.myGloss && <div className="ir-gloss" dir="auto">{it.myGloss}</div>}
                {it.eg && <Ar as="div" className="ir-ayah">{it.eg}</Ar>}
                {it.ref && <div className="ir-meta"><span className="refs">{it.ref}</span></div>}
              </div>
            ))}
          </section>
        );
      })}
      {e.notes && <section className="panel"><h3>Notes</h3><Rich text={e.notes} /></section>}
      <RootOccurrences letters={e.root} />
      {showLink(e.link) && !/corpus\.quran\.com/.test(e.link) && <a className="btn ghost wide" href={encodeURI(e.link)} target="_blank" rel="noreferrer"><Icon name="link" size={16} /> Open link</a>}
      {actions}
    </div>
  );
}
