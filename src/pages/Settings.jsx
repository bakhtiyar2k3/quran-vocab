import { useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveSettings, restoreBackup, importPack, resetProgress, deleteEverything, memoryOnly } from '../db';
import { exportBackup } from './Today';
import { isNative } from '../platform';
import { Toggle, Icon } from '../ui';
import SyncPanel from './SyncPanel';
import { isDesk } from '../sync';

function Row({ label, hint, children }) {
  return (
    <div className="set-row">
      <div><div>{label}</div>{hint && <div className="muted small">{hint}</div>}</div>
      <div className="set-ctl">{children}</div>
    </div>
  );
}

function Select({ value, options, onChange }) {
  return (
    <select value={String(value)} onChange={(e) => onChange(e.target.value)}>
      {options.map(([v, l]) => <option key={v} value={String(v)}>{l}</option>)}
    </select>
  );
}

export default function Settings({ settings }) {
  const fileRef = useRef(null);
  const [msg, setMsg] = useState('');
  const counts = useLiveQuery(async () => ({
    entries: await db.entries.count(), cards: await db.cards.count(), logs: await db.logs.count(),
  }), [], null);
  const set = (patch) => saveSettings(patch);

  const onExport = async () => {
    setMsg('');
    try {
      const where = await exportBackup();
      setMsg(`Backup saved to ${where}.`);
    } catch (e) {
      setMsg(`Export failed: ${e.message || e}`);
    }
  };

  const onFile = async (ev) => {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setMsg('');
    let data;
    try {
      data = JSON.parse(await file.text());
    } catch {
      setMsg('That file is not valid JSON.');
      return;
    }
    if (data?.app !== 'quran-vocab') { setMsg('That file was not made by this app.'); return; }
    if (data.type === 'backup') {
      const when = data.exportedAt ? new Date(data.exportedAt).toLocaleString() : 'unknown date';
      if (!confirm(`Replace EVERYTHING on this device with the backup from ${when}?\n\n${data.entries?.length || 0} entries, ${data.logs?.length || 0} reviews.`)) return;
      await restoreBackup(data);
      setMsg('Backup restored.');
      location.hash = '#/';
    } else if (data.type === 'pack') {
      const r = await importPack(data);
      setMsg(`Added ${r.added} new, updated ${r.updated} (your notes kept)${r.skipped ? `, left ${r.skipped} alone (you already have them or edited them more recently)` : ''}.`);
    } else setMsg('Unknown file type.');
  };

  return (
    <div className="page">
      <header className="page-head"><h1>Settings</h1></header>
      {msg && <div className="notice-msg">{msg}</div>}

      <SyncPanel settings={settings} />

      <section className="panel">
        <h3>Study</h3>
        <Row label="New cards per day" hint="Reviews of old cards are never capped.">
          <div className="stepper">
            <button onClick={() => set({ newPerDay: Math.max(0, settings.newPerDay - 5) })}>−</button>
            <b>{settings.newPerDay}</b>
            <button onClick={() => set({ newPerDay: Math.min(200, settings.newPerDay + 5) })}>+</button>
          </div>
        </Row>
        <Row label="Target recall" hint="Higher = more reviews, fewer lapses.">
          <Select value={settings.retention} onChange={(v) => set({ retention: Number(v) })}
            options={[[0.8, '80%'], [0.85, '85%'], [0.9, '90%'], [0.93, '93%'], [0.95, '95%']]} />
        </Row>
        <Row label="Longest gap between reviews">
          <Select value={settings.maxInterval} onChange={(v) => set({ maxInterval: Number(v) })}
            options={[[180, '6 months'], [365, '1 year'], [1095, '3 years'], [3650, '10 years']]} />
        </Row>
        <Row label="New card order">
          <Select value={settings.newOrder} onChange={(v) => set({ newOrder: v })}
            options={[['added', 'In the order added'], ['random', 'Shuffled']]} />
        </Row>
        <Row label="Show the ayah on the front" hint="Context helps; turn off to test the bare word.">
          <Toggle on={settings.showContext} onChange={(on) => set({ showContext: on })} label="Show ayah on front" />
        </Row>
      </section>

      <section className="panel">
        <h3>Look</h3>
        <Row label="Theme">
          <Select value={settings.theme} onChange={(v) => set({ theme: v })} options={[['system', 'System'], ['light', 'Light'], ['dark', 'Dark']]} />
        </Row>
        <Row label="Arabic text size">
          <Select value={settings.arSize} onChange={(v) => set({ arSize: v })} options={[['s', 'Small'], ['m', 'Medium'], ['l', 'Large'], ['xl', 'Extra large']]} />
        </Row>
      </section>

      <section className="panel">
        <h3>Backup &amp; moving phones</h3>
        <p className="muted small">
          Everything lives only on this phone. One backup file holds all your words, notes and review history.
          Last backup: <b>{settings.lastExport ? new Date(settings.lastExport).toLocaleDateString() : 'never'}</b>.
        </p>
        <div className="row-btns">
          <button className="btn primary" onClick={onExport}>Export backup</button>
          <button className="btn" onClick={() => fileRef.current?.click()}>Import file</button>
        </div>
        <input ref={fileRef} type="file" hidden onChange={onFile} accept={isNative ? undefined : '.json,application/json'} />
        <ol className="steps small">
          <li>Old phone: <b>Export backup</b>{isNative ? ' (also saved to Documents/QuranVocab)' : ''}.</li>
          <li>Send the backup file and the app's APK to the new phone (Quick Share, Drive, cable).</li>
          <li>New phone: install the APK, open the app, <b>Import file</b>, pick the backup.</li>
        </ol>
        <p className="muted small">Import also accepts word packs — files of new entries. Those are added without touching your progress.</p>
      </section>

      <section className="panel">
        <h3>Danger zone</h3>
        <div className="row-btns">
          <button className="btn ghost" onClick={async () => { if (confirm('Reset all review progress? Your words and notes stay; every card goes back to New.')) { await resetProgress(); setMsg('Progress reset.'); } }}>Reset progress</button>
          <button className="btn danger" onClick={async () => {
            const synced = isDesk() || !!settings.sync;
            const q = synced
              ? 'Wipe this device? Synced data is safe on the laptop and comes back on the next sync.'
              : 'Delete ALL entries, cards and history from this device?';
            if (confirm(q) && (synced || confirm('Really? Export a backup first if you might want it.'))) { await deleteEverything(); setMsg('This device was wiped.'); }
          }}>
            <Icon name="trash" size={16} /> {isDesk() || settings.sync ? 'Wipe this device' : 'Delete everything'}
          </button>
        </div>
      </section>

      <p className="muted small about">
        Quran Vocab 1.0 · {counts ? `${counts.entries} entries · ${counts.cards} cards · ${counts.logs} reviews` : ''}
        {memoryOnly ? ' · preview mode (not saved)' : ''}
        <br />Scheduling: FSRS. Offline, no account.
        <br />Qur’an data: morphology from the <a href="https://corpus.quran.com" target="_blank" rel="noreferrer"><u>Quranic Arabic Corpus</u></a> (GPL);
        Uthmani text from <a href="https://tanzil.net" target="_blank" rel="noreferrer"><u>Tanzil.net</u></a> (CC BY-ND 3.0);
        word-by-word glosses from quran.com; translation: Sahih International.
      </p>
    </div>
  );
}
