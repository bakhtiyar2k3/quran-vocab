// Phone-specific bits: saving the backup file, Android back button.
import { Capacitor, CapacitorHttp, SystemBars, SystemBarsStyle } from '@capacitor/core';
import { Filesystem, Directory, Encoding } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { App } from '@capacitor/app';

export const isNative = Capacitor.isNativePlatform();

// Returns a human description of where the file went.
export async function saveTextFile(filename, text) {
  if (isNative) {
    let where = null;
    try {
      await Filesystem.writeFile({
        path: `QuranVocab/${filename}`, data: text, directory: Directory.Documents,
        encoding: Encoding.UTF8, recursive: true,
      });
      where = `Documents/QuranVocab/${filename}`;
    } catch (e) {
      console.warn('Could not write to Documents', e);
    }
    const tmp = await Filesystem.writeFile({ path: filename, data: text, directory: Directory.Cache, encoding: Encoding.UTF8 });
    try {
      await Share.share({ title: 'Quran Vocab backup', dialogTitle: 'Save or send your backup', files: [tmp.uri] });
    } catch { /* share sheet dismissed */ }
    return where || 'the share sheet';
  }
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  return 'your Downloads';
}

export function setupBackButton() {
  if (!isNative) return () => {};
  const h = App.addListener('backButton', () => {
    const hash = location.hash.replace(/^#/, '');
    if (hash && hash !== '/' && hash !== '/today') history.back();
    else App.exitApp();
  });
  return () => { h.then((x) => x.remove()); };
}

// Keep status-bar icons readable when the app theme differs from the phone's theme.
export function syncSystemBars(theme) {
  if (!isNative) return;
  const dark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  SystemBars.setStyle({ style: dark ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
}

// JSON over HTTP to the laptop. On the phone this goes through native HTTP, because the app's own
// page is https://localhost and a WebView would block plain-http requests to a LAN address.
export async function httpJson(method, url, token, body, timeoutMs = 15000, extra = {}) {
  const headers = { 'x-qv-token': token || '', ...extra };
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (isNative) {
    let r;
    try {
      r = await CapacitorHttp.request({
        method, url, headers, data: body, connectTimeout: timeoutMs, readTimeout: Math.max(timeoutMs, 60000), responseType: 'json',
      });
    } catch (e) {
      throw new Error(`Laptop not reachable (${e.message || 'network error'})`);
    }
    const data = typeof r.data === 'string' ? safeJson(r.data) : r.data;
    if (r.status >= 400 || r.status === 0) throw new Error(data?.error || `Laptop answered ${r.status}`);
    return data;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers, body: body !== undefined ? JSON.stringify(body) : undefined, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Laptop answered ${res.status}`);
    return data;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('Laptop not reachable (timed out)');
    if (e instanceof TypeError) throw new Error('Laptop not reachable');
    throw e;
  } finally {
    clearTimeout(t);
  }
}

function safeJson(s) {
  try { return JSON.parse(s); } catch { return { error: s }; }
}
