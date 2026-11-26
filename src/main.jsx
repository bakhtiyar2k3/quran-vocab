import { createRoot } from 'react-dom/client';
import './styles.css';
import { openDb } from './db';
import { detectDesk, setDesk } from './sync';
import { isNative } from './platform';
import App from './App';

const el = document.getElementById('root');
(async () => {
  setDesk(isNative ? null : await detectDesk());
  const storage = await openDb();
  createRoot(el).render(<App storage={storage} />);
})().catch((e) => {
  console.error(e);
  el.textContent = `Could not open storage: ${e?.message || e}`;
});
