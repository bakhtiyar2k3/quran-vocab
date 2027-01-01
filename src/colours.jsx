import { LEVELS, levelOf } from './strength';

const v = (lv) => (lv == null ? 'var(--lv-new)' : `var(--lv-${lv})`);

// One word: "New", or its colour with the mistake count.
export function WordPill({ s }) {
  if (!s) return <span className="pill">New</span>;
  const lv = levelOf(s.n);
  return (
    <span className="pill lv" style={{ '--lv': v(lv) }}>
      <i className="dot" />{LEVELS[lv].label}{s.n ? ` · ${s.n}` : ''}
    </span>
  );
}

export function Dot({ level, title }) {
  return <i className="dot" style={{ '--lv': v(level) }} title={title} />;
}

// How a set of words splits into colours, weakest on the left; grey = not practised yet.
export function ColourBar({ t }) {
  if (!t?.total) return <div className="cbar" />;
  const parts = [...[4, 3, 2, 1, 0].map((i) => [i, t.levels[i]]), [null, t.new]].filter(([, n]) => n);
  return (
    <div className="cbar">
      {parts.map(([lv, n]) => <span key={lv ?? 'new'} style={{ flex: n, background: v(lv) }} />)}
    </div>
  );
}

export function Legend({ t }) {
  const items = [[null, 'New', t.new], ...[4, 3, 2, 1, 0].map((i) => [i, LEVELS[i].label, t.levels[i]])].filter(([, , n]) => n);
  return (
    <div className="legend">
      {items.map(([lv, label, n]) => (
        <span key={label} className="pill lv" style={{ '--lv': v(lv) }}><i className="dot" />{label} {n}</span>
      ))}
    </div>
  );
}
