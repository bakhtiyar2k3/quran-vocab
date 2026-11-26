// Shared UI pieces + hash router.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';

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
export const back = (fallback = '/') => {
  if (history.length > 1) history.back();
  else go(fallback);
};

export function Ar({ children, className = '', as: Tag = 'span', ...rest }) {
  return <Tag className={`ar ${className}`} dir="rtl" lang="ar" {...rest}>{children}</Tag>;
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

export function ProgressRing({ value, max, size = 132, stroke = 14, children }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = max ? Math.min(1, value / max) : 0;
  return (
    <div className="ring" style={{ width: size, height: size }}>
      <svg width={size} height={size}>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={p >= 1 ? 'var(--orange)' : 'var(--green)'} strokeWidth={stroke}
          strokeLinecap="round" strokeDasharray={c} strokeDashoffset={c * (1 - p)} style={{ transition: 'stroke-dashoffset 0.4s' }} />
      </svg>
      <div className="ring-txt">{children}</div>
    </div>
  );
}

/* ---------- toasts ---------- */
const ToastCtx = createContext(() => {});
export function ToastHost({ children }) {
  const [msg, setMsg] = useState(null);
  const t = useRef(null);
  const show = useCallback((m) => {
    setMsg(m);
    clearTimeout(t.current);
    t.current = setTimeout(() => setMsg(null), 2200);
  }, []);
  return (
    <ToastCtx.Provider value={show}>
      {children}
      {msg && <div className="toast" dir="auto">{msg}</div>}
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

/* ---------- icons ---------- */
const PATHS = {
  learn: 'M12 3 2 8l10 5 10-5-10-5zM6 10.5V16c0 1.5 2.7 3 6 3s6-1.5 6-3v-5.5',
  roots: 'M4 6h16M4 12h16M4 18h10',
  settings: 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM19.4 13a7.6 7.6 0 0 0 0-2l2-1.6-2-3.4-2.4 1a7.7 7.7 0 0 0-1.7-1L15 3.5h-4L10.6 6a7.7 7.7 0 0 0-1.7 1l-2.4-1-2 3.4L4.6 11a7.6 7.6 0 0 0 0 2l-2 1.6 2 3.4 2.4-1c.5.4 1.1.7 1.7 1l.4 2.5h4l.4-2.5c.6-.3 1.2-.6 1.7-1l2.4 1 2-3.4z',
  back: 'M15 5l-7 7 7 7',
  close: 'M6 6l12 12M18 6 6 18',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  x: 'M6 6l12 12M18 6 6 18',
  pencil: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
  link: 'M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1',
  sort: 'M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4',
  chevron: 'M9 5l7 7-7 7',
  play: 'M8 5v14l11-7z',
};

export function Icon({ name, size = 22, stroke = 2.4 }) {
  if (name === 'flame') {
    return (
      <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
        <path fill="currentColor" d="M12 2c1 3.5 5.5 5.6 5.5 11.2A5.6 5.6 0 0 1 12 19c-3.3 0-5.6-2.4-5.6-5.6 0-2.4 1.3-4 2.6-5 .1 1.8.8 3 2 3.6C10.3 9 10.6 5.4 12 2z" />
        <path fill="#fff" opacity="0.55" d="M12 11.5c.6 1.6 2.4 2.4 2.4 4.3A2.4 2.4 0 0 1 12 18.2a2.4 2.4 0 0 1-2.4-2.4c0-1.4 1.2-2.4 2.4-4.3z" />
      </svg>
    );
  }
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Tabs({ tab }) {
  const items = [['learn', 'Learning', '/'], ['roots', 'All roots', '/roots'], ['settings', 'Settings', '/settings']];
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
