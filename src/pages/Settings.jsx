import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveSettings, makeBackup, restoreBackup, importRootsFile, resetProgress, wipeDevice, memoryOnly } from '../db';
import { saveTextFile } from '../platform';
import { isDesk } from '../sync';
import SyncPanel from './SyncPanel';
import { Toggle } from '../ui';

function Row({ label, hint, children }) {
  return (
    <div className="set-row">
      <div><div className="label">{label}</div>{hint && <div className="muted small">{hint}</div>}</div>
      <div>{children}</div>
    </div>
  );
}

function Seg({ value, options, onChange }) {
  return (
    <div className="seg">
      {options.map(([v, l]) => <button key={v} className={value === v ? 'on' : ''} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

export default function Settings({ settings }) {
  const fileRef = useRef(null);
  const rootsRef = useRef(null);
  const [msg, setMsg] = useState('');
  const counts = useLiveQuery(async () => ({
    roots: (await db.roots.toArray()).filter((r) => r.studying).length, cards: await db.cards.count(), logs: await db.logs.count(),
  }), [], null);
  const set = (patch) => saveSettings(patch);
  const synced = isDesk() || !!settings.sync;

  const onExport = async () => {
    try {
      const d = new Date();
      const name = `quran-vocab-backup-${d.toISOString().slice(0, 10)}.json`;
      const where = await saveTextFile(name, JSON.stringify(await makeBackup()));
      await saveSettings({ lastExport: Date.now() });
      setMsg(`Backup saved to ${where}.`);
    } catch (e) {
      setMsg(`Export failed: ${e.message || e}`);
    }
  };

  const onFile = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.app !== 'quran-vocab' || data.type !== 'backup') throw new Error('That isn’t a Quran Vocab backup.');
      if (!confirm(`Replace everything on this device with the backup from ${new Date(data.exportedAt).toLocaleString()}?`)) return;
      await restoreBackup(data);
      setMsg('Backup restored.');
    } catch (e) {
      setMsg(e.message || String(e));
    }
  };

  const onRootsFile = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data?.app !== 'quran-vocab' || data.type !== 'roots') throw new Error('That isn’t a Quran Vocab roots file.');
      const n = (data.roots || []).length;
      if (!confirm(`Add ${n} root${n === 1 ? '' : 's'} with their notes? Nothing you already wrote is changed.`)) return;
      const r = await importRootsFile(data);
      const parts = [];
      if (r.added.length) parts.push(`Added ${r.added.length}: ${r.added.join(', ')}.`);
      if (r.filled.length) parts.push(`Already had ${r.filled.length}, filled in what was empty: ${r.filled.join(', ')}.`);
      if (r.keptNotes.length) parts.push(`Kept your own notes for ${r.keptNotes.join(', ')}.`);
      if (r.skipped.length) parts.push(`Skipped: ${r.skipped.join('; ')}.`);
      setMsg(parts.join(' ') || 'Nothing to add.');
    } catch (e) {
      setMsg(e.message || String(e));
    }
  };

  return (
    <div className="page">
      <h1>Settings</h1>
      {msg && <div className="note">{msg}</div>}

      <section className="box">
        <h3>Learning</h3>
        <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div className="label">Daily goal <span className="muted small">(answers a day — hit it to keep your streak)</span></div>
          <Seg value={settings.dailyGoal} onChange={(v) => set({ dailyGoal: v })} options={[[10, '10'], [20, '20'], [30, '30'], [50, '50']]} />
        </div>
        <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div className="label">Lesson length</div>
          <Seg value={settings.lessonSize} onChange={(v) => set({ lessonSize: v })} options={[[10, '10'], [20, '20'], [30, '30']]} />
        </div>
        <Row label="Show the ayah with each word" hint="Turn off to test the bare word.">
          <Toggle on={settings.showContext} onChange={(on) => set({ showContext: on })} label="Show ayah" />
        </Row>
        <Row label="Target recall" hint="Higher means more reviews, fewer forgotten words.">
          <select value={String(settings.retention)} onChange={(e) => set({ retention: Number(e.target.value) })}>
            {[[0.85, '85%'], [0.9, '90%'], [0.93, '93%'], [0.95, '95%']].map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
          </select>
        </Row>
      </section>

      <section className="box">
        <h3>Look</h3>
        <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div className="label">Theme</div>
          <Seg value={settings.theme} onChange={(v) => set({ theme: v })} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} />
        </div>
        <div className="set-row" style={{ flexDirection: 'column', alignItems: 'stretch' }}>
          <div className="label">Arabic size</div>
          <Seg value={settings.arSize} onChange={(v) => set({ arSize: v })} options={[['s', 'S'], ['m', 'M'], ['l', 'L'], ['xl', 'XL']]} />
        </div>
      </section>

      <SyncPanel settings={settings} />

      <section className="box">
        <h3>Backup file</h3>
        <p className="muted small">
          {synced ? 'Your laptop already keeps a full copy. A file is only needed if you want an extra one.' : 'Everything lives only on this device. A backup file is your safety net.'}
          {' '}Last export: {settings.lastExport ? new Date(settings.lastExport).toLocaleDateString() : 'never'}.
        </p>
        <div className="row-btns">
          <button className="btn ghost" onClick={onExport}>Export</button>
          <button className="btn ghost" onClick={() => fileRef.current?.click()}>Import</button>
        </div>
        <input ref={fileRef} type="file" hidden onChange={onFile} />
      </section>

      <section className="box">
        <h3>Add roots from a file</h3>
        <p className="muted small">A roots file adds roots with their notes and switches them on. Unlike Import, it doesn’t replace anything: your progress and anything you already wrote stay as they are.</p>
        <div className="row-btns">
          <button className="btn ghost" onClick={() => rootsRef.current?.click()}>Add roots</button>
        </div>
        <input ref={rootsRef} type="file" hidden onChange={onRootsFile} />
      </section>

      <section className="box">
        <h3>Start over</h3>
        <div className="row-btns">
          <button className="btn ghost" onClick={async () => { if (confirm('Reset all progress? The roots you picked stay picked; every form goes back to new.')) { await resetProgress(); setMsg('Progress reset.'); } }}>Reset progress</button>
          <button className="btn red" onClick={async () => {
            const qn = synced ? 'Wipe this device? Your laptop keeps its copy and the next sync brings it back.' : 'Delete everything on this device? This can’t be undone.';
            if (confirm(qn)) { await wipeDevice(); setMsg('This device was wiped.'); }
          }}>Wipe device</button>
        </div>
      </section>

      <p className="about">
        Quran Vocab 3 · {counts ? `${counts.roots} roots studying · ${counts.cards} cards · ${counts.logs} answers` : ''}{memoryOnly ? ' · preview (not saved)' : ''}
        <br />Scheduling: FSRS. Morphology: <a href="https://corpus.quran.com" target="_blank" rel="noreferrer">Quranic Arabic Corpus</a> (GPL).
        Text: <a href="https://tanzil.net" target="_blank" rel="noreferrer">Tanzil.net</a> (CC BY-ND 3.0). Word meanings: quran.com word-by-word. Translation: Sahih International.
      </p>
    </div>
  );
}
