import { useEffect } from 'react';
import { useSettings } from './db';
import { startAutoSync } from './sync';
import { setupBackButton, syncSystemBars } from './platform';
import { useRoute, Tabs, ToastHost } from './ui';
import Learn from './pages/Learn';
import Roots from './pages/Roots';
import Root from './pages/Root';
import Lesson from './pages/Lesson';
import Settings from './pages/Settings';

export default function App({ storage }) {
  const route = useRoute();
  const settings = useSettings();

  useEffect(() => setupBackButton(), []);
  const syncKey = settings ? JSON.stringify(settings.sync || null) : 'x';
  useEffect(() => (settings ? startAutoSync() : undefined), [syncKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!settings) return;
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.arsize = settings.arSize;
    syncSystemBars(settings.theme);
  }, [settings]);

  if (!settings) return null;
  const [page, a, b, c] = route;
  const key = route.join('/');
  let body;
  let tab = 'learn';
  let tabs = true;
  switch (page) {
    case 'roots': body = <Roots settings={settings} />; tab = 'roots'; break;
    case 'root': body = <Root key={key} bw={a} settings={settings} />; tab = 'roots'; break;
    case 'lesson': body = <Lesson key={key} settings={settings} mode={a || 'normal'} arg={b} arg2={c} />; tabs = false; break;
    case 'settings': body = <Settings settings={settings} />; tab = 'settings'; break;
    default: body = <Learn settings={settings} />;
  }

  return (
    <ToastHost>
      <div className="app">
        {storage?.memoryOnly && <div className="banner">Preview: this browser blocks storage, so nothing is saved.</div>}
        <main className={tabs ? 'with-tabs' : ''}>{body}</main>
        {tabs && <Tabs tab={tab} />}
      </div>
    </ToastHost>
  );
}
