import { createRoot } from 'react-dom/client';
import './styles.css';
import { openDb } from './db';
import { detectDesk, setDesk } from './sync';
import { isNative } from './platform';
import App from './App';

const el = document.getElementById('root');
(async () => {
  // Served by the laptop server? Then the laptop's data folder is the source, so don't seed locally.
  const desk = isNative ? null : await detectDesk();
  setDesk(desk);
  const storage = await openDb({ skipSeed: !!desk });
  createRoot(el).render(<App storage={storage} />);
})().catch((e) => {
  console.error(e);
  el.textContent = `Could not open storage: ${e?.message || e}`;
});
