import { useLiveQuery } from 'dexie-react-hooks';
import { todayStats, makeBackup, saveSettings } from '../db';
import { saveTextFile } from '../platform';
import { STRENGTH_LABEL } from '../srs';
import { go, Loading, Icon } from '../ui';
import { SyncLine } from './SyncPanel';
import RootLibrary from './RootLibrary';
import { isDesk } from '../sync';

const BAR_ORDER = ['weak', 'learning', 'okay', 'strong', 'new'];

export async function exportBackup() {
  const data = await makeBackup();
  const d = new Date();
  const name = `quran-vocab-backup-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  const where = await saveTextFile(name, JSON.stringify(data));
  await saveSettings({ lastExport: Date.now() });
  return where;
}

function when(ts) {
  if (!ts) return 'never';
  const days = Math.floor((Date.now() - ts) / 864e5);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  return `${days} days ago`;
}

function nextDueText(ts) {
  if (!ts) return null;
  const ms = ts - Date.now();
  if (ms < 3600e3) return `in ${Math.max(1, Math.round(ms / 60000))} min`;
  if (ms < 864e5) return `in ${Math.round(ms / 3600e3)} h`;
  return `in ${Math.round(ms / 864e5)} days`;
}

export default function Today({ settings }) {
  const st = useLiveQuery(() => todayStats(settings), [settings]);
  if (!st) return <Loading />;
  const total = st.dueNow + st.newAvail;
  const nudgeBackup = !isDesk() && !settings.sync && st.totalCards > 0 && st.sinceExport >= 30
    && (!settings.lastExport || Date.now() - settings.lastExport > 14 * 864e5);
  const date = new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>Today</h1>
          <p className="muted">{date}</p>
        </div>
        {st.streak > 0 && <div className="streak"><b>{st.streak}</b> day{st.streak > 1 ? 's' : ''} streak</div>}
      </header>

      <SyncLine settings={settings} />

      <section className="panel hero">
        <div className="hero-nums">
          <div><b>{st.dueNow}</b><span>Due</span></div>
          <div><b>{st.newAvail}</b><span>New</span></div>
          <div><b>{st.reviewedToday}</b><span>Done today</span></div>
        </div>
        {total > 0 ? (
          <button className="btn primary big" onClick={() => go('/study')}>
            <Icon name="play" size={18} /> Start studying
          </button>
        ) : (
          <p className="caught-up">All caught up.{st.nextDue ? ` Next review ${nextDueText(st.nextDue)}.` : ''}</p>
        )}
        {total === 0 && st.totalCards > 0 && (
          <button className="btn ghost" onClick={() => go('/study/weak')}>Drill weak words anyway</button>
        )}
      </section>

      <RootLibrary />

      {nudgeBackup && (
        <section className="panel notice">
          <div>
            <b>Back up your progress</b>
            <p className="muted small">Last backup: {when(settings.lastExport)}. {st.sinceExport} reviews since. If this phone dies, that's what you lose.</p>
          </div>
          <button className="btn" onClick={async () => alert(`Backup saved to ${await exportBackup()}.`)}>Back up</button>
        </section>
      )}

      {st.flagged > 0 && (
        <a className="panel notice link" href="#/browse/f/flag">
          <Icon name="flag" />
          <div>
            <b>{st.flagged} {st.flagged === 1 ? 'entry has' : 'entries have'} a correction to check</b>
            <p className="muted small">Errors in your notes get drilled in too. Fix or dismiss them.</p>
          </div>
        </a>
      )}

      <section className="panel">
        <h2>Strength <span className="muted small">{st.totalCards} cards</span></h2>
        <div className="sbar">
          {BAR_ORDER.map((k) => st.strength[k] > 0 && (
            <div key={k} className={`seg seg-${k}`} style={{ flex: st.strength[k] }} title={`${STRENGTH_LABEL[k]}: ${st.strength[k]}`} />
          ))}
        </div>
        <div className="legend">
          {BAR_ORDER.map((k) => (
            <a key={k} href={k === 'new' ? '#/browse/f/new' : '#/strength'}>
              <span className={`dot dot-${k}`} />{STRENGTH_LABEL[k]} <b>{st.strength[k]}</b>
            </a>
          ))}
        </div>
      </section>

      <section className="panel">
        <h2>Coming up</h2>
        <div className="kv"><span>Tomorrow</span><b>{st.tomorrow} reviews</b></div>
        <div className="kv"><span>Next 7 days</span><b>{st.week} reviews</b></div>
        <div className="kv"><span>New cards not started</span><b>{st.newTotal}</b></div>
      </section>

      <section className="panel">
        <h2>Collections</h2>
        {st.collections.map((c) => (
          <a key={c.name} className="kv link" href={`#/browse/c/${encodeURIComponent(c.name)}`}>
            <span>{c.name}</span><b>{c.entries} entries · {c.cards} cards</b>
          </a>
        ))}
        <div className="row-btns">
          <button className="btn ghost" onClick={() => go('/new/word')}><Icon name="plus" size={18} /> Word</button>
          <button className="btn ghost" onClick={() => go('/new/root')}><Icon name="plus" size={18} /> Root</button>
        </div>
      </section>
    </div>
  );
}
