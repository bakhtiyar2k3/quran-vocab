import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  db, blankRoot, setStudying, setFormOff, setFormMeaning, setRootText, formActive,
  setGroupOn, setGroupText, addGroup, moveGroup, deleteGroup, setFormGroup, applyGroups, useStrengths,
} from '../db';
import { rootLevel, LEVELS } from '../strength';
import { WordPill, Dot } from '../colours';
import { navAround } from '../nav';
import { corpusLink } from '../quran';
import { parseGroups } from '../groups';
import { useQuran, FormOccurrences } from './Occurrences';
import { Ar, Icon, Loading, Toggle, back, go, useToast } from '../ui';

const iso = (s) => `⁨${s}⁩`;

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

// In an English line, each Arabic phrase is isolated so the numbers and brackets around it stay
// where they were typed (otherwise "خَلْف (22×)" shows up as "(×22) خَلْف").
const AR_RUN = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿](?:[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿\s]*[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿])?/g;
function LtrLine({ line }) {
  const out = [];
  let last = 0;
  for (const m of line.matchAll(AR_RUN)) {
    if (m.index > last) out.push(line.slice(last, m.index));
    out.push(<bdi key={m.index} dir="rtl" lang="ar">{m[0]}</bdi>);
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return <p dir="ltr">{out}</p>;
}

// Notes are read far more than written (on the phone), so show them as plain text that takes
// the space it needs; tap Edit for a box that grows with what you type.
export function NotesView({ value, clamp = false }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const ref = useRef(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && clamp && !open) setLong(el.scrollHeight > el.clientHeight + 4);
  }, [value, clamp, open]);
  return (
    <>
      <div ref={ref} className={`notes-view ${clamp && !open ? 'clamp' : ''} ${clamp && !open && long ? 'fade' : ''}`}>
        {value.split('\n').map((line, i) => (line.trim()
          // English lines with Arabic inside read left-to-right; pure Arabic lines right-to-left.
          ? (/[A-Za-z]/.test(line) ? <LtrLine key={i} line={line} /> : <p key={i} dir="rtl">{line}</p>)
          : <div key={i} className="gap" />))}
      </div>
      {clamp && (long || open) && <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show all notes'}</button>}
    </>
  );
}

function NotesBox({ value, onSave, placeholder = 'Anything that helps you remember this root…', addLabel = '+ Add notes', clamp = false }) {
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
        <textarea ref={ta} className="notes" autoFocus value={v} dir="ltr" placeholder={placeholder}
          onChange={(e) => setV(e.target.value)} onBlur={done} />
        <button className="btn sm" onMouseDown={(e) => e.preventDefault()} onClick={done}>Done</button>
      </>
    );
  }
  if (!value) {
    return <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(true)}>{addLabel}</button>;
  }
  return (
    <>
      <NotesView value={value} clamp={clamp} />
      <button className="link" style={{ alignSelf: 'flex-start' }} onClick={() => setEditing(true)}><Icon name="pencil" size={14} /> Edit notes</button>
    </>
  );
}

function FormRow({ q, bw, s, L, card, groups, editing, groupOn, str }) {
  const f = s.forms?.[L.bw] || {};
  const off = !!f.off;
  const active = formActive(s, L.bw);
  return (
    <div className={`form ${s.studying && !active ? 'off' : ''}`}>
      <div className="form-top">
        {s.studying && groupOn && <Toggle on={!off} label="Study this form" onChange={(on) => setFormOff(bw, L.bw, !on)} />}
        {s.studying && active && card && <WordPill s={str.get(card.id)} />}
        <Ar className="form-ar">{L.ar}</Ar>
      </div>
      <InlineEdit className="form-mean" value={f.myMeaning || L.gloss} placeholder="meaning" onSave={(v) => setFormMeaning(bw, L.bw, v === L.gloss ? '' : v)} />
      <div className="muted small">{L.tr} · {L.label} · {L.count}×</div>
      {editing && groups.length > 0 && (
        <label className="gpick">
          Group
          <select value={f.group && groups.some((g) => g.id === f.group) ? f.group : ''} onChange={(e) => setFormGroup(bw, L.bw, e.target.value || null)}>
            {groups.map((g) => <option key={g.id} value={g.id}>{g.title}</option>)}
            <option value="">Ungrouped</option>
          </select>
        </label>
      )}
      <FormOccurrences q={q} lemma={L} />
    </div>
  );
}

function GroupSection({ q, bw, s, g, idx, count, forms, cmap, groups, editing, str }) {
  const on = g.on !== false;
  const [open, setOpen] = useState(on);
  const [sure, setSure] = useState(false);
  useEffect(() => { if (on) setOpen(true); }, [on]);
  const occ = forms.reduce((n, L) => n + L.count, 0);
  const activeCards = forms.filter((L) => formActive(s, L.bw) && cmap.get(L.bw)).length;
  return (
    <section className={`box group ${on ? '' : 'locked'}`}>
      <div className="ghead">
        <Toggle on={on} label="Study this group" onChange={(v) => setGroupOn(bw, g.id, v)} />
        <button className="gtitle" onClick={() => setOpen(!open)} aria-expanded={open}>
          <span className="gname">{g.title}</span>
          <span className="muted small">{forms.length} form{forms.length === 1 ? '' : 's'} · {occ}×{on ? '' : ' · off'}</span>
        </button>
        <button className="icon-btn sm" aria-label={open ? 'Collapse' : 'Expand'} onClick={() => setOpen(!open)}>
          <span className={`chev ${open ? 'down' : ''}`}><Icon name="chevron" size={18} /></span>
        </button>
      </div>
      {editing && (
        <div className="gedit">
          <InlineEdit className="ttl-sm" value={g.title} placeholder="group name" onSave={(v) => v && setGroupText(bw, g.id, { title: v })} />
          <div className="row-btns tight">
            <button className="btn ghost sm" disabled={idx === 0} onClick={() => moveGroup(bw, g.id, -1)}>↑ Up</button>
            <button className="btn ghost sm" disabled={idx === count - 1} onClick={() => moveGroup(bw, g.id, 1)}>↓ Down</button>
            {sure
              ? <button className="btn red sm" onClick={() => deleteGroup(bw, g.id)}>Yes, delete</button>
              : <button className="btn ghost sm" onClick={() => setSure(true)}>Delete group</button>}
          </div>
          {sure && <p className="muted small">Its forms become ungrouped; its notes move to the end of the root’s notes.</p>}
        </div>
      )}
      {open && (
        <>
          <NotesBox value={g.notes || ''} clamp onSave={(notes) => setGroupText(bw, g.id, { notes })}
            placeholder="Notes for this group…" addLabel="+ Add notes for this group" />
          {s.studying && on && activeCards > 0 && (
            <button className="btn sm blue" style={{ alignSelf: 'flex-start' }} onClick={() => go(`/lesson/group/${encodeURIComponent(bw)}/${g.id}`)}>
              Practice this group
            </button>
          )}
          {forms.length === 0 && <p className="muted small">No forms in this group yet{editing ? '' : '. Tap “Edit groups” to move some here'}.</p>}
          <div className="gforms">
            {forms.map((L) => <FormRow key={L.bw} q={q} bw={bw} s={s} L={L} card={cmap.get(L.bw)} groups={groups} editing={editing} groupOn={on} str={str} />)}
          </div>
        </>
      )}
    </section>
  );
}

function PasteGroups({ q, bw, s, onDone }) {
  const [text, setText] = useState('');
  const toast = useToast();
  const plan = useMemo(() => (text.trim() ? parseGroups(text, q, bw) : null), [text, q, bw]);
  const warnings = [];
  if (plan) {
    if (plan.overview.trim() && (s.notes || '').trim() && plan.overview.trim() !== s.notes.trim()) warnings.push('Replaces this root’s current notes with the text above the first group.');
    const byTitle = new Map((s.groups || []).map((g) => [g.title.trim().toLowerCase(), g]));
    const replaced = plan.groups.filter((p) => { const o = byTitle.get(p.title.trim().toLowerCase()); return o && (o.notes || '').trim() && p.notes.trim() && o.notes.trim() !== p.notes.trim(); }).length;
    if (replaced) warnings.push(`Replaces the notes of ${replaced} existing group${replaced > 1 ? 's' : ''}.`);
    const titles = new Set(plan.groups.map((p) => p.title.trim().toLowerCase()));
    const dropped = (s.groups || []).filter((g) => !titles.has(g.title.trim().toLowerCase()));
    if (dropped.length) warnings.push(`Removes ${dropped.length} group${dropped.length > 1 ? 's' : ''} not in the paste (their notes move to the root’s notes).`);
  }
  const placed = plan ? plan.groups.reduce((n, g) => n + g.lemmas.length, 0) : 0;
  const total = q.rootByBw(bw).lemmas.length;
  const apply = async () => {
    await applyGroups(bw, plan);
    toast(`${plan.groups.length} group${plan.groups.length > 1 ? 's' : ''} set up · ${placed} of ${total} forms placed`);
    onDone();
  };
  return (
    <div className="paste">
      <textarea className="notes" style={{ minHeight: 140 }} value={text} onChange={(e) => setText(e.target.value)} dir="ltr"
        placeholder={'Paste a groups block, e.g.\n\n## A. Behind / left behind\nforms: خَلْف (khalf), خِلَٰف (khilāf)\nNotes for this group…\n\n## B. …'} />
      {plan && (
        <div className="paste-preview">
          <b>{plan.groups.length} group{plan.groups.length === 1 ? '' : 's'} · {placed} of {total} forms placed</b>
          {plan.groups.map((g, i) => <div key={i} className="small">{g.title} — {g.lemmas.length} form{g.lemmas.length === 1 ? '' : 's'}{g.notes ? ', with notes' : ''}</div>)}
          {plan.missing.length > 0 && plan.groups.length > 0 && (
            <div className="small muted">Ungrouped: <Ar>{plan.missing.map((L) => L.ar).join('، ')}</Ar></div>
          )}
          {plan.problems.map((p, i) => <div key={i} className="small err">{p}</div>)}
          {warnings.map((w, i) => <div key={i} className="small warn">{w}</div>)}
          {plan.groups.length === 0 && <div className="small err">No groups found. Each group starts with a line like “## A. Behind”.</div>}
        </div>
      )}
      <div className="row-btns tight">
        <button className="btn sm" disabled={!plan || !plan.groups.length} onClick={apply}>Apply</button>
        <button className="btn ghost sm" onClick={onDone}>Cancel</button>
      </div>
    </div>
  );
}

export default function Root({ bw }) {
  const { q, err } = useQuran();
  const stored = useLiveQuery(async () => (await db.roots.get(bw)) ?? null, [bw], 'loading');
  const cards = useLiveQuery(() => db.cards.where('rootId').equals(bw).toArray(), [bw], []);
  const str = useStrengths();
  const [editing, setEditing] = useState(false);
  const [pasting, setPasting] = useState(false);
  const toast = useToast();

  if (err) return <div className="page"><p className="err">{err}</p></div>;
  if (!q || stored === 'loading' || !str) return <Loading />;
  const r = q.rootByBw(bw);
  if (!r) return <div className="page"><p className="empty">Unknown root.</p></div>;
  const s = stored || blankRoot(bw);
  const cmap = new Map(cards.map((c) => [c.lemma, c]));
  const letters = iso(r.letters.replace(/ /g, ''));
  const groups = s.groups || [];
  const hasGroups = groups.length > 0;
  const forms = r.lemmas.map((li) => q.lemmas[li]);
  const gids = new Set(groups.map((g) => g.id));
  const ungrouped = forms.filter((L) => !gids.has(s.forms?.[L.bw]?.group));
  const onForms = forms.filter((L) => { const gid = s.forms?.[L.bw]?.group; const g = groups.find((x) => x.id === gid); return !g || g.on !== false; }).length;
  const level = s.studying ? rootLevel(cards.filter((c) => !c.suspended), str) : null;
  // Arrows walk the list you opened this root from (e.g. only Studying); otherwise by rank.
  const nav = navAround(bw);
  const prev = nav ? (nav.prev && q.rootByBw(nav.prev)) : q.rootByRank(r.rank - 1);
  const next = nav ? (nav.next && q.rootByBw(nav.next)) : q.rootByRank(r.rank + 1);

  const notesBox = (
    <section className="box">
      <h3>{hasGroups ? 'Overview notes' : 'My notes'}</h3>
      <NotesBox value={s.notes || ''} clamp={hasGroups} onSave={(notes) => setRootText(bw, { notes })} />
    </section>
  );

  return (
    <div className="page">
      <div className="topbar">
        <button className="icon-btn" aria-label="Back" onClick={() => back('/roots')}><Icon name="back" /></button>
        <span className="t">Root #{r.rank}</span>
        <span style={{ width: 44 }} />
      </div>
      <div className="rootnav">
        {prev ? (
          <button className="btn ghost sm" onClick={() => location.replace(`#/root/${encodeURIComponent(prev.bw)}`)}>
            <Icon name="back" size={16} />#{prev.rank} <Ar>{prev.letters.replace(/ /g, '')}</Ar>
          </button>
        ) : <span />}
        {nav && <span className="navpos">{nav.label} · {nav.pos} of {nav.total}</span>}
        {next ? (
          <button className="btn ghost sm" onClick={() => location.replace(`#/root/${encodeURIComponent(next.bw)}`)}>
            #{next.rank} <Ar>{next.letters.replace(/ /g, '')}</Ar><Icon name="chevron" size={16} />
          </button>
        ) : <span />}
      </div>

      <section className="rhead">
        <Ar as="div" className="big root-letters">{r.letters}</Ar>
        <InlineEdit className="ttl" value={s.myTitle || r.title} placeholder="meaning" onSave={(v) => setRootText(bw, { myTitle: v === r.title ? '' : v })} />
        <div className="chips">
          <span className="pill blue">{r.count.toLocaleString()}× in the Qur’an</span>
          <span className="pill">#{r.rank} of {q.roots.length.toLocaleString()}</span>
          <span className="pill">{r.lemmas.length} form{r.lemmas.length > 1 ? 's' : ''}</span>
          {hasGroups && <span className="pill">{groups.length} group{groups.length > 1 ? 's' : ''}</span>}
          {level != null && <span className="pill lv" style={{ '--lv': `var(--lv-${level})` }}><Dot level={level} />Weakest word: {LEVELS[level].label}</span>}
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
        <button className="btn big wide" onClick={async () => {
          await setStudying(bw, true);
          toast(hasGroups ? `Added ${letters} · ${onForms} form${onForms === 1 ? '' : 's'} in the groups that are on` : `Added ${letters} · ${r.lemmas.length} form${r.lemmas.length > 1 ? 's' : ''}`);
        }}>
          {s.startedAt ? 'Resume studying' : 'Start studying'}
        </button>
      )}

      {hasGroups ? (
        <>
          {notesBox}
          <div className="groups-bar">
            <h3>Meaning groups</h3>
            <button className="link" onClick={() => setEditing(!editing)}>{editing ? 'Done editing' : 'Edit groups'}</button>
          </div>
          {groups.map((g, i) => (
            <GroupSection key={g.id} q={q} bw={bw} s={s} g={g} idx={i} count={groups.length}
              forms={forms.filter((L) => s.forms?.[L.bw]?.group === g.id)} cmap={cmap} groups={groups} editing={editing} str={str} />
          ))}
          {ungrouped.length > 0 && (
            <section className="box">
              <h3>Ungrouped</h3>
              {ungrouped.map((L) => <FormRow key={L.bw} q={q} bw={bw} s={s} L={L} card={cmap.get(L.bw)} groups={groups} editing={editing} groupOn str={str} />)}
            </section>
          )}
          {editing && (
            <div className="row-btns tight">
              <button className="btn ghost sm" onClick={async () => { await addGroup(bw); toast('Group added. Move forms into it with the Group menus.'); }}>+ Add group</button>
              <button className="btn ghost sm" onClick={() => setPasting(true)}>Paste groups</button>
            </div>
          )}
          {pasting && <section className="box"><h3>Paste groups</h3><PasteGroups q={q} bw={bw} s={s} onDone={() => setPasting(false)} /></section>}
        </>
      ) : (
        <>
          <section className="box">
            <h3>Forms in the Qur’an</h3>
            {forms.map((L) => <FormRow key={L.bw} q={q} bw={bw} s={s} L={L} card={cmap.get(L.bw)} groups={groups} editing={false} groupOn str={str} />)}
          </section>
          {notesBox}
          {forms.length > 1 && (
            <section className="box">
              <h3>Meaning groups</h3>
              {pasting
                ? <PasteGroups q={q} bw={bw} s={s} onDone={() => setPasting(false)} />
                : (
                  <>
                    <p className="muted small">Split the forms into meaning groups, each with its own notes and on/off switch. Paste a groups block, or make them by hand.</p>
                    <div className="row-btns tight">
                      <button className="btn sm" onClick={() => setPasting(true)}>Paste groups</button>
                      <button className="btn ghost sm" onClick={async () => { await addGroup(bw, 'Group 1'); setEditing(true); toast('Group added. Move forms into it with the Group menus.'); }}>+ Add group</button>
                    </div>
                  </>
                )}
            </section>
          )}
        </>
      )}

      <a className="btn ghost wide" href={corpusLink(bw)} target="_blank" rel="noreferrer"><Icon name="link" size={16} /> corpus.quran.com</a>
    </div>
  );
}
