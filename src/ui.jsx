// Small shared UI pieces + hash router.
import { useEffect, useState } from 'react';
import { STRENGTH_LABEL } from './srs';

export function useRoute() {
  const read = () => (location.hash.replace(/^#/, '') || '/').split('/').filter(Boolean).map(decodeURIComponent);
  const [r, setR] = useState(read);
  useEffect(() => {
    const f = () => { setR(read()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', f);
    return () => window.removeEventListener('hashchange', f);
  }, []);
  return r;
}

export const go = (path) => { location.hash = path; };
export const replace = (path) => { location.replace(`#${path}`); };
export const back = (fallback = '/') => {
  if (history.length > 1) history.back();
  else go(fallback);
};

export function Ar({ children, className = '', as: Tag = 'span', ...rest }) {
  return <Tag className={`ar ${className}`} dir="rtl" lang="ar" {...rest}>{children}</Tag>;
}

// Plain text with *emphasis* and line breaks; Arabic runs render in the Arabic font automatically.
export function Rich({ text, className = '' }) {
  if (!text) return null;
  return (
    <div className={`rich ${className}`}>
      {String(text).split('\n').map((line, i) => (
        <p key={i} dir="auto">
          {line.split(/(\*[^*\n]+\*)/g).map((part, j) =>
            /^\*[^*]+\*$/.test(part) ? <em key={j}>{part.slice(1, -1)}</em> : <span key={j}>{part}</span>,
          )}
        </p>
      ))}
    </div>
  );
}

export function Chip({ kind, children }) {
  return <span className={`chip chip-${kind}`}>{children ?? STRENGTH_LABEL[kind]}</span>;
}

export function Dot({ kind }) {
  return <span className={`dot dot-${kind}`} title={STRENGTH_LABEL[kind]} />;
}

export function Toggle({ on, onChange, label }) {
  return (
    <button type="button" role="switch" aria-checked={!!on} aria-label={label} className={`toggle ${on ? 'on' : ''}`}
      onClick={(e) => { e.stopPropagation(); onChange(!on); }}>
      <span />
    </button>
  );
}

export function Loading() {
  return <div className="loading">Loading…</div>;
}

export function TopBar({ title, onBack, right }) {
  return (
    <div className="topbar">
      {onBack ? <button className="icon-btn" onClick={onBack} aria-label="Back"><Icon name="back" /></button> : <span />}
      <div className="topbar-title">{title}</div>
      <div className="topbar-right">{right}</div>
    </div>
  );
}

const PATHS = {
  today: 'M4 11.5 12 5l8 6.5V20a1 1 0 0 1-1 1h-5v-6h-4v6H5a1 1 0 0 1-1-1z',
  browse: 'M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11',
  strength: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.7 7.7 0 0 0-1.7-1L15 3.5h-4L10.6 6a7.7 7.7 0 0 0-1.7 1l-2.4-1-2 3.4L4.6 11a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1c.5.4 1.1.7 1.7 1l.4 2.5h4l.4-2.5c.6-.3 1.2-.6 1.7-1l2.4 1 2-3.4z',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6 6 18',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13',
  up: 'M6 15l6-6 6 6',
  down: 'M6 9l6 6 6-6',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  play: 'M8 5v14l11-7z',
  flag: 'M5 21V4h11l-2 4 2 4H5',
};

export function Icon({ name, size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Tabs({ tab }) {
  const items = [
    ['today', 'Today', '/'],
    ['browse', 'Words', '/browse'],
    ['strength', 'Strength', '/strength'],
    ['settings', 'Settings', '/settings'],
  ];
  return (
    <nav className="tabs">
      {items.map(([k, label, path]) => (
        <a key={k} href={`#${path}`} className={tab === k ? 'active' : ''}>
          <Icon name={k} />
          <span>{label}</span>
        </a>
      ))}
    </nav>
  );
}
