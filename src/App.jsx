import { useEffect } from 'react';
import { startAutoSync } from './sync';
import { useSettings } from './db';
import { setupBackButton, syncSystemBars } from './platform';
import { useRoute, Tabs } from './ui';
import Today from './pages/Today';
import Study from './pages/Study';
import Browse from './pages/Browse';
import EntryView from './pages/EntryView';
import Editor from './pages/Editor';
import Strength from './pages/Strength';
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
  const [page, a, b] = route;
  const key = route.join('/');
  let body;
  let tab = page || 'today';
  let tabs = true;
  switch (page) {
    case 'study': body = <Study key={key} settings={settings} mode={a || 'normal'} arg={b} />; tabs = false; break;
    case 'browse': body = <Browse key={key} settings={settings} filter={a} value={b} />; break;
    case 'entry': body = <EntryView key={key} id={a} settings={settings} />; tab = 'browse'; break;
    case 'edit': body = <Editor key={key} id={a} />; tabs = false; break;
    case 'new': body = <Editor key={key} kind={a} />; tabs = false; break;
    case 'strength': body = <Strength settings={settings} />; break;
    case 'settings': body = <Settings settings={settings} />; break;
    default: body = <Today settings={settings} />; tab = 'today';
  }

  return (
    <div className="app">
      {storage?.memoryOnly && <div className="banner">Preview: this browser blocks storage here, so changes vanish on reload.</div>}
      <main className={tabs ? 'with-tabs' : ''}>{body}</main>
      {tabs && <Tabs tab={tab} />}
    </div>
  );
}
