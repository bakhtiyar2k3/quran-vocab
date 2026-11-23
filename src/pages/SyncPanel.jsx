import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, saveSettings } from '../db';
import { isDesk, syncNow, testConnection, deskInfo, normalizeUrl, normalizeCode } from '../sync';

function ago(t) {
  if (!t) return 'never';
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}

function useSyncState() {
  const status = useLiveQuery(async () => (await db.meta.get('syncStatus'))?.value ?? null, [], null);
  const pending = useLiveQuery(() => db.outbox.count(), [], 0);
  const [, tick] = useState(0);
  useEffect(() => { const iv = setInterval(() => tick((x) => x + 1), 30000); return () => clearInterval(iv); }, []);
  return { status, pending };
}

function statusText(status, pending) {
  if (!status) return pending ? `${pending} change${pending > 1 ? 's' : ''} waiting to sync` : 'Not synced yet';
  if (status.ok) return `Synced ${ago(status.at)}${pending ? ` · ${pending} waiting` : ''}`;
  return `Last sync failed ${ago(status.at)}: ${status.error}${pending ? ` · ${pending} waiting` : ''}`;
}

// One-line status for the Today screen.
export function SyncLine({ settings }) {
  const { status, pending } = useSyncState();
  const [busy, setBusy] = useState(false);
  if (!isDesk() && !settings.sync) return null;
  return (
    <button className={`syncline ${status && !status.ok ? 'bad' : ''}`} disabled={busy}
      onClick={async () => { setBusy(true); try { await syncNow(); } catch { /* shown in status */ } setBusy(false); }}>
      <span className={`dot ${status?.ok ? 'dot-strong' : status ? 'dot-weak' : 'dot-new'}`} />
      {busy ? 'Syncing…' : statusText(status, pending)}
    </button>
  );
}

function DeskPanel() {
  const { status, pending } = useSyncState();
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState('');
  useEffect(() => {
    let live = true;
    const load = () => deskInfo().then((i) => live && setInfo(i)).catch((e) => live && setErr(e.message));
    load();
    const iv = setInterval(load, 10000);
    return () => { live = false; clearInterval(iv); };
  }, []);
  return (
    <section className="panel">
      <h3>Laptop data &amp; phone pairing</h3>
      <p className="muted small">This laptop holds the master copy. The phone syncs with it over Wi-Fi.</p>
      {err && <div className="error">{err}</div>}
      {info && (
        <>
          <div className="pair">
            <div><span className="muted small">Phone address</span><b className="mono">{info.lanUrls[0]?.url || 'no Wi-Fi'}</b></div>
            <div><span className="muted small">Pairing code</span><b className="mono">{info.code}</b></div>
          </div>
          {info.lanUrls.length > 1 && <p className="muted small">Other addresses: {info.lanUrls.slice(1).map((u) => `${u.url}${u.tailscale ? ' (Tailscale)' : ''}`).join(', ')}</p>}
          <div className="kv"><span>Stored on laptop</span><b>{info.entries} entries · {info.cards} cards · {info.logs} reviews</b></div>
          <div className="kv"><span>Data folder</span><b className="mono small wrap">{info.dataDir}</b></div>
        </>
      )}
      <div className="kv"><span>This browser</span><b>{statusText(status, pending)}</b></div>
      <div className="row-btns"><button className="btn" onClick={() => syncNow().catch(() => {})}>Sync now</button></div>
    </section>
  );
}

function PhonePanel({ settings }) {
  const { status, pending } = useSyncState();
  const [url, setUrl] = useState(settings.sync?.url?.replace(/^http:\/\//, '') || '');
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const cfg = settings.sync;

  const connect = async () => {
    setBusy(true);
    setMsg('');
    try {
      const c = { url: normalizeUrl(url), token: normalizeCode(code) };
      if (!c.url || c.token.length < 8) throw new Error('Enter the address and the 8-character pairing code shown on the laptop.');
      const hello = await testConnection(c);
      await saveSettings({ sync: c });
      setMsg(`Connected to ${hello.laptop}. Syncing…`);
      const r = await syncNow();
      setMsg(`Connected to ${hello.laptop}. Sent ${r.pushed.entries} entries / ${r.pushed.logs} reviews, received ${r.pulled.entries} entries.`);
    } catch (e) {
      setMsg(e.message || String(e));
    }
    setBusy(false);
  };

  const sync = async () => {
    setBusy(true);
    setMsg('');
    try {
      const r = await syncNow();
      setMsg(`Done. Sent ${r.pushed.entries} entries, ${r.pushed.cards} cards, ${r.pushed.logs} reviews; received ${r.pulled.entries} entries, ${r.pulled.cards} cards.${r.conflicts ? ` ${r.conflicts} conflict(s) flagged.` : ''}`);
    } catch (e) {
      setMsg(e.message || String(e));
    }
    setBusy(false);
  };

  if (!cfg) {
    return (
      <section className="panel">
        <h3>Sync with laptop</h3>
        <p className="muted small">On the laptop, start the server and open Settings there: it shows the address and pairing code. Both devices must be on the same Wi-Fi (or on Tailscale).</p>
        <label className="field"><span>Laptop address</span><input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="192.168.1.23:5179" inputMode="url" autoCapitalize="off" autoCorrect="off" /></label>
        <label className="field"><span>Pairing code</span><input value={code} onChange={(e) => setCode(e.target.value)} placeholder="ABCD-EFGH" autoCapitalize="characters" autoCorrect="off" /></label>
        <button className="btn primary" disabled={busy} onClick={connect}>{busy ? 'Connecting…' : 'Connect & sync'}</button>
        {msg && <p className="small">{msg}</p>}
      </section>
    );
  }
  return (
    <section className="panel">
      <h3>Sync with laptop</h3>
      <div className="kv"><span>Laptop</span><b className="mono">{cfg.url.replace(/^http:\/\//, '')}</b></div>
      <div className="kv"><span>Status</span><b className={status && !status.ok ? 'bad-text' : ''}>{statusText(status, pending)}</b></div>
      <div className="row-btns">
        <button className="btn primary" disabled={busy} onClick={sync}>{busy ? 'Syncing…' : 'Sync now'}</button>
        <button className="btn ghost" onClick={() => { if (confirm('Disconnect from the laptop? Your data stays on this phone.')) saveSettings({ sync: null }); }}>Disconnect</button>
      </div>
      {msg && <p className="small">{msg}</p>}
      <p className="muted small">Syncs by itself when the app opens and after changes, whenever the laptop is reachable.</p>
    </section>
  );
}

export default function SyncPanel({ settings }) {
  return isDesk() ? <DeskPanel /> : <PhonePanel settings={settings} />;
}
