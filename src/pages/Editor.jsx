import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveEntry } from '../db';
import { uuid } from '../arabic';
import { Icon, Loading, TopBar, back, replace } from '../ui';

function blank(kind) {
  const base = { id: uuid(), kind, notes: '', link: '', tags: [], flag: '' };
  if (kind === 'root') return { ...base, collection: 'Frequent roots', root: '', title: '', frequency: '', meaning: '', usage: '', blocks: [] };
  return { ...base, collection: 'Rare words', word: '', meaning: '', ayah: '', refs: '', related: [] };
}

const BLOCK_TEMPLATES = ['Present tense', 'Past tense', 'Imperative', 'Nouns / verbal nouns', 'Examples from the Qur’an'];

function F({ label, value, onChange, ar, area, placeholder, list, rows = 3 }) {
  const props = {
    value: value ?? '',
    onChange: (e) => onChange(e.target.value),
    placeholder,
    dir: ar ? 'rtl' : 'auto',
    lang: ar ? 'ar' : undefined,
    className: ar ? 'ar-input' : undefined,
    list,
  };
  return (
    <label className="field">
      <span>{label}</span>
      {area ? <textarea rows={rows} {...props} /> : <input {...props} />}
    </label>
  );
}

function move(arr, i, d) {
  const j = i + d;
  if (j < 0 || j >= arr.length) return arr;
  const a = [...arr];
  [a[i], a[j]] = [a[j], a[i]];
  return a;
}

function RowTools({ i, n, onMove, onDelete, study, onStudy }) {
  return (
    <div className="rowtools">
      <label className="check"><input type="checkbox" checked={study !== false} onChange={(e) => onStudy(e.target.checked)} /> Flashcard</label>
      <span className="spacer" />
      <button type="button" className="icon-btn sm" disabled={i === 0} onClick={() => onMove(-1)} aria-label="Move up"><Icon name="up" size={16} /></button>
      <button type="button" className="icon-btn sm" disabled={i === n - 1} onClick={() => onMove(1)} aria-label="Move down"><Icon name="down" size={16} /></button>
      <button type="button" className="icon-btn sm danger" onClick={onDelete} aria-label="Remove"><Icon name="trash" size={16} /></button>
    </div>
  );
}

export default function Editor({ id, kind }) {
  const existing = useLiveQuery(async () => (id ? (await db.entries.get(id)) ?? null : null), [id], 'loading');
  const collections = useLiveQuery(() => db.entries.orderBy('collection').uniqueKeys(), [], []);
  const [d, setD] = useState(null);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (existing === 'loading' || d) return;
    setD(existing ? structuredClone(existing) : blank(kind === 'root' ? 'root' : 'word'));
  }, [existing, kind, d]);

  if (!d) return <Loading />;
  const set = (patch) => setD((x) => ({ ...x, ...patch }));
  const isRoot = d.kind === 'root';

  const save = async () => {
    const head = (isRoot ? d.root : d.word || '').trim();
    if (!head) { setErr(isRoot ? 'Root letters are required.' : 'The Arabic word is required.'); window.scrollTo(0, 0); return; }
    setSaving(true);
    const clean = { ...d, collection: (d.collection || '').trim() || (isRoot ? 'Frequent roots' : 'Rare words') };
    if (isRoot) clean.root = head;
    else clean.word = head;
    const saved = await saveEntry(clean);
    replace(`/entry/${saved.id}`);
  };

  /* related forms (rare words) */
  const rel = d.related || [];
  const setRel = (i, patch) => set({ related: rel.map((r, j) => (j === i ? { ...r, ...patch } : r)) });

  /* blocks (roots) */
  const blocks = d.blocks || [];
  const setBlock = (bi, patch) => set({ blocks: blocks.map((b, j) => (j === bi ? { ...b, ...patch } : b)) });
  const setItem = (bi, ii, patch) => setBlock(bi, { items: blocks[bi].items.map((it, j) => (j === ii ? { ...it, ...patch } : it)) });
  const addBlock = (heading) => set({ blocks: [...blocks, { id: uuid(), heading, text: '', items: [] }] });

  return (
    <div className="page editor">
      <TopBar onBack={() => back('/browse')} title={existing ? 'Edit' : isRoot ? 'New root' : 'New word'}
        right={<button className="btn primary sm" disabled={saving} onClick={save}>Save</button>} />
      {err && <div className="error">{err}</div>}

      <datalist id="cols">{collections.map((c) => <option key={c} value={c} />)}</datalist>
      <section className="panel">
        <F label="Collection" value={d.collection} onChange={(v) => set({ collection: v })} list="cols" />
        {isRoot ? (
          <>
            <F label="Root letters" ar value={d.root} onChange={(v) => set({ root: v })} placeholder="د ع و" />
            <F label="Core meaning" value={d.title} onChange={(v) => set({ title: v })} placeholder="To call, invite, pray" />
            <F label="My gloss (Urdu / Hindi)" value={d.myGloss} onChange={(v) => set({ myGloss: v })} />
            <F label="Frequency" value={d.frequency} onChange={(v) => set({ frequency: v })} placeholder="Appears 212 times" />
            <F label="Meaning (detail)" area value={d.meaning} onChange={(v) => set({ meaning: v })} />
            <F label="Usage" area value={d.usage} onChange={(v) => set({ usage: v })} />
          </>
        ) : (
          <>
            <F label="Arabic word" ar value={d.word} onChange={(v) => set({ word: v })} />
            <F label="Meaning" value={d.meaning} onChange={(v) => set({ meaning: v })} />
            <F label="My gloss (Urdu / Hindi)" value={d.myGloss} onChange={(v) => set({ myGloss: v })} />
            <F label="Ayah snippet" ar area rows={2} value={d.ayah} onChange={(v) => set({ ayah: v })} />
            <F label="References" value={d.refs} onChange={(v) => set({ refs: v })} placeholder="19:23, 12:10" />
          </>
        )}
      </section>

      {!isRoot && (
        <section className="panel">
          <h3>Related forms</h3>
          <p className="muted small">Other forms from the same family. Each one becomes its own flashcard.</p>
          {rel.map((r, i) => (
            <div key={r.id} className="subform">
              <F label="Arabic" ar value={r.ar} onChange={(v) => setRel(i, { ar: v })} />
              <F label="Meaning" value={r.en} onChange={(v) => setRel(i, { en: v })} />
              <F label="My gloss" value={r.myGloss} onChange={(v) => setRel(i, { myGloss: v })} />
              <F label="Ayah snippet" ar value={r.ayah} onChange={(v) => setRel(i, { ayah: v })} />
              <F label="References" value={r.refs} onChange={(v) => setRel(i, { refs: v })} />
              <F label="Note" value={r.note} onChange={(v) => setRel(i, { note: v })} />
              <RowTools i={i} n={rel.length} study={r.study} onStudy={(on) => setRel(i, { study: on })}
                onMove={(dir) => set({ related: move(rel, i, dir) })} onDelete={() => set({ related: rel.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <button type="button" className="btn ghost" onClick={() => set({ related: [...rel, { id: uuid(), ar: '', en: '', ayah: '', refs: '', note: '', study: true }] })}>
            <Icon name="plus" size={16} /> Add related form
          </button>
        </section>
      )}

      {isRoot && (
        <>
          {blocks.map((b, bi) => (
            <details key={b.id} className="panel block-edit" open={b.items.length < 8}>
              <summary><span>{b.heading || 'Untitled section'}</span><span className="muted small">{b.items.length} rows</span></summary>
              <F label="Section heading" value={b.heading} onChange={(v) => setBlock(bi, { heading: v })} />
              <F label="Section notes" area rows={2} value={b.text} onChange={(v) => setBlock(bi, { text: v })} />
              {b.items.map((it, ii) => (
                <div key={it.id} className="subform">
                  <F label="Arabic (form or ayah phrase)" ar value={it.ar} onChange={(v) => setItem(bi, ii, { ar: v })} />
                  <F label="Meaning / translation" value={it.en} onChange={(v) => setItem(bi, ii, { en: v })} />
                  <F label="My gloss" value={it.myGloss} onChange={(v) => setItem(bi, ii, { myGloss: v })} />
                  <div className="two">
                    <F label="Transliteration" value={it.tr} onChange={(v) => setItem(bi, ii, { tr: v })} />
                    <F label="Reference" value={it.ref} onChange={(v) => setItem(bi, ii, { ref: v })} />
                  </div>
                  <F label="Qur’an example (optional)" ar value={it.eg} onChange={(v) => setItem(bi, ii, { eg: v })} />
                  <RowTools i={ii} n={b.items.length} study={it.study} onStudy={(on) => setItem(bi, ii, { study: on })}
                    onMove={(dir) => setBlock(bi, { items: move(b.items, ii, dir) })}
                    onDelete={() => setBlock(bi, { items: b.items.filter((_, j) => j !== ii) })} />
                </div>
              ))}
              <div className="row-btns">
                <button type="button" className="btn ghost" onClick={() => setBlock(bi, { items: [...b.items, { id: uuid(), ar: '', tr: '', en: '', ref: '', eg: '', study: true }] })}>
                  <Icon name="plus" size={16} /> Add row
                </button>
                <span className="spacer" />
                <button type="button" className="icon-btn sm" disabled={bi === 0} onClick={() => set({ blocks: move(blocks, bi, -1) })} aria-label="Move section up"><Icon name="up" size={16} /></button>
                <button type="button" className="icon-btn sm" disabled={bi === blocks.length - 1} onClick={() => set({ blocks: move(blocks, bi, 1) })} aria-label="Move section down"><Icon name="down" size={16} /></button>
                <button type="button" className="icon-btn sm danger" aria-label="Delete section"
                  onClick={() => { if (!b.items.length || confirm(`Delete the "${b.heading}" section and its ${b.items.length} rows?`)) set({ blocks: blocks.filter((_, j) => j !== bi) }); }}>
                  <Icon name="trash" size={16} />
                </button>
              </div>
            </details>
          ))}
          <section className="panel">
            <h3>Add a section</h3>
            <div className="chips wrap">
              {BLOCK_TEMPLATES.filter((t) => !blocks.some((b) => b.heading === t)).map((t) => (
                <button type="button" key={t} className="fchip" onClick={() => addBlock(t)}>+ {t}</button>
              ))}
              <button type="button" className="fchip" onClick={() => addBlock('')}>+ Custom</button>
            </div>
          </section>
        </>
      )}

      <section className="panel">
        <F label="Notes" area rows={4} value={d.notes} onChange={(v) => set({ notes: v })} />
        <F label="Link" value={d.link} onChange={(v) => set({ link: v })} placeholder="https://…" />
        {isRoot && !d.link && d.root.trim() && (
          <button type="button" className="link-btn" onClick={() => set({ link: `https://web.analyzequran.com/qurandictionary/${d.root.trim()}` })}>
            Use the analyzequran.com link for this root
          </button>
        )}
      </section>
      <button className="btn primary big wide" disabled={saving} onClick={save}>Save</button>
    </div>
  );
}
