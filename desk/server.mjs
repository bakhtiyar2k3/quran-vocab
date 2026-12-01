// Quran Vocab — laptop server ("desk").
//
// Serves the app to your laptop browser and keeps the master copy of your data as plain files
// on the laptop. The phone syncs with it over Wi-Fi using a pairing code.
// No dependencies beyond Node itself.
//
//   npm run desk                       start (builds the app first)
//   QV_DATA=D:\QuranVocabData ...      put the data folder somewhere else (default: ~/QuranVocabData)
//   QV_PORT=5179                       port
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const PORT = Number(process.env.QV_PORT || 5179);
const HOST = process.env.QV_HOST || '0.0.0.0';
const DATA = path.resolve(process.env.QV_DATA || path.join(os.homedir(), 'QuranVocabData'));
const DIST = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');
const MAX_BODY = 200 * 1024 * 1024;
const SCHEMA = 3; // roots-only data. Older data folders are moved aside, older apps are refused.

/* ---------------- storage ---------------- */

const P = {
  state: path.join(DATA, 'state.json'),
  entries: path.join(DATA, 'entries'),
  cards: path.join(DATA, 'cards.json'),
  logs: path.join(DATA, 'logs.jsonl'),
  conflicts: path.join(DATA, 'conflicts'),
};

function writeAtomic(file, text) {
  const tmp = `${file}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  for (let i = 0; ; i++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (e) {
      // Windows: antivirus/indexer can briefly lock the target file.
      if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50 * (i + 1));
    }
  }
}

const readJson = (file, fallback) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
};

function makeCode() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from(crypto.randomBytes(8), (b) => A[b % A.length]).join('');
}

// Data from the old word-based version (schema < 3) is moved into a subfolder, not deleted.
fs.mkdirSync(DATA, { recursive: true });
{
  const prev = readJson(P.state, null);
  if (prev && (prev.schema || 2) < SCHEMA) {
    const stash = path.join(DATA, `old-version-${new Date().toISOString().slice(0, 10)}-${Date.now() % 100000}`);
    fs.mkdirSync(stash, { recursive: true });
    for (const name of fs.readdirSync(DATA)) {
      if (name.startsWith('old-version-')) continue;
      fs.renameSync(path.join(DATA, name), path.join(stash, name));
    }
    console.log(`  Old-version data moved to ${stash}`);
    // keep the pairing code so the phone doesn't need re-pairing
    if (prev.token) fs.writeFileSync(P.state, JSON.stringify({ token: prev.token, schema: SCHEMA }));
  }
}
fs.mkdirSync(P.entries, { recursive: true });
fs.mkdirSync(P.conflicts, { recursive: true });
const state = readJson(P.state, {});
state.schema = SCHEMA;
if (!state.token) state.token = makeCode();
if (!state.seq) state.seq = 0;
if (!state.createdAt) state.createdAt = Date.now();
const saveState = () => writeAtomic(P.state, JSON.stringify(state, null, 2));
saveState();

const entries = new Map();
for (const f of fs.readdirSync(P.entries)) {
  if (!f.endsWith('.json')) continue;
  const e = readJson(path.join(P.entries, f), null);
  if (e?.id) entries.set(e.id, e);
}
const cards = new Map(Object.entries(readJson(P.cards, {})));
const logs = [];
const logUids = new Set();
if (fs.existsSync(P.logs)) {
  for (const line of fs.readFileSync(P.logs, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const l = JSON.parse(line);
      if (!logUids.has(l.uid)) { logs.push(l); logUids.add(l.uid); }
    } catch { /* skip a torn last line */ }
  }
}
// Repair: never hand out a seq lower than what's already stored.
for (const x of [...entries.values(), ...cards.values(), ...logs]) state.seq = Math.max(state.seq, x._seq || 0);

// Root ids are Buckwalter ($bh, *kr…): encode anything that isn't a letter/digit so names never collide.
const safeName = (id) => id.replace(/[^A-Za-z0-9]/g, (c) => `_${c.charCodeAt(0).toString(16)}`);
const entryFile = (id) => path.join(P.entries, `${safeName(id)}.json`);
function storeEntry(e, src) {
  const rec = { ...e, _seq: ++state.seq, _src: src };
  entries.set(rec.id, rec);
  writeAtomic(entryFile(rec.id), JSON.stringify(rec, null, 1));
  return rec;
}

/* ---------------- merge rules ---------------- */

function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).filter((k) => !['_seq', '_src', 'updatedAt'].includes(k)).sort()
      .map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}
const sameContent = (a, b) => stable(a) === stable(b);

function conflictNote(kept, lost, file) {
  let note = 'This entry was edited on two devices before they synced. The newer edit was kept; '
    + `the other version is saved on the laptop in conflicts/${file}.`;
  if ((lost.notes || '') && lost.notes !== kept.notes) note += `\nNotes from the other version:\n${lost.notes}`;
  const keptGroups = new Map((kept.groups || []).map((g) => [g.id, g]));
  for (const g of lost.groups || []) {
    if ((g.notes || '') && g.notes !== keptGroups.get(g.id)?.notes) note += `\nNotes of group “${g.title}” from the other version:\n${g.notes}`;
  }
  return kept.flag ? `${kept.flag}\n\n${note}` : note;
}

function pushEntries(list, device) {
  let changed = 0;
  let conflicts = 0;
  for (const p of list) {
    if (!p?.id) continue;
    const cur = entries.get(p.id);
    const curIsEdit = cur && cur._src !== 'seed' && (cur._seq || 0) > (p.baseSeq || 0);

    if (p.seed) { // starter data: only fills gaps, never overrides
      if (!cur) { storeEntry(p.entry, 'seed'); changed++; }
      continue;
    }
    if (p.deleted) {
      if (!cur || cur._deleted) continue;
      if (curIsEdit) continue; // edited elsewhere after this device last saw it: the edit wins
      storeEntry({ id: p.id, _deleted: true, updatedAt: Date.now() }, 'edit');
      changed++;
      continue;
    }
    const inc = p.entry;
    if (!inc) continue;
    if (cur && !cur._deleted && sameContent(cur, inc)) continue;
    if (cur && !cur._deleted && curIsEdit) {
      const incNewer = (inc.updatedAt || 0) >= (cur.updatedAt || 0);
      const kept = incNewer ? inc : cur;
      const lost = incNewer ? cur : inc;
      const file = `${p.id}-${Date.now()}.json`;
      writeAtomic(path.join(P.conflicts, file), JSON.stringify({ savedAt: new Date().toISOString(), fromDevice: device, kept, discarded: lost }, null, 1));
      storeEntry({ ...kept, flag: conflictNote(kept, lost, file) }, 'edit');
      conflicts++;
      changed++;
      continue;
    }
    storeEntry(inc, 'edit');
    changed++;
  }
  return { changed, conflicts };
}

function pushCards(list) {
  let changed = 0;
  for (const c of list) {
    if (!c?.id) continue;
    const cur = cards.get(c.id);
    if (cur && (c.mtime || 0) <= (cur.mtime || 0)) continue;
    cards.set(c.id, { ...c, _seq: ++state.seq });
    changed++;
  }
  if (changed) writeAtomic(P.cards, JSON.stringify(Object.fromEntries(cards)));
  return changed;
}

function pushLogs(list) {
  const lines = [];
  for (const l of list) {
    if (!l?.uid || logUids.has(l.uid)) continue;
    const rec = { ...l, _seq: ++state.seq };
    logs.push(rec);
    logUids.add(l.uid);
    lines.push(JSON.stringify(rec));
  }
  if (lines.length) fs.appendFileSync(P.logs, `${lines.join('\n')}\n`);
  return lines.length;
}

function pull(since, limit) {
  const items = [];
  for (const e of entries.values()) if ((e._seq || 0) > since) items.push(['e', e]);
  for (const c of cards.values()) if ((c._seq || 0) > since) items.push(['c', c]);
  // logs are stored in seq order
  let lo = 0;
  let hi = logs.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if ((logs[m]._seq || 0) > since) hi = m; else lo = m + 1; }
  for (let i = lo; i < logs.length; i++) items.push(['l', logs[i]]);
  items.sort((a, b) => a[1]._seq - b[1]._seq);
  const page = items.slice(0, limit);
  const out = { entries: [], cards: [], logs: [], more: items.length > limit };
  for (const [t, x] of page) (t === 'e' ? out.entries : t === 'c' ? out.cards : out.logs).push(x);
  out.next = page.length ? page[page.length - 1][1]._seq : Math.max(since, state.seq);
  if (!out.more) out.next = Math.max(out.next, state.seq);
  return out;
}

/* ---------------- http ---------------- */

const fails = new Map(); // ip -> [timestamps]
function tooManyFails(ip) {
  const now = Date.now();
  const list = (fails.get(ip) || []).filter((t) => now - t < 10 * 60000);
  fails.set(ip, list);
  return list.length >= 20;
}

const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
// Blocks DNS-rebinding: a web page can't pretend to be localhost to read the pairing code.
const hostIsLocal = (req) => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(req.headers.host || '');

function send(res, code, obj, extra = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra });
  res.end(body);
}

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'content-type, x-qv-token, x-qv-schema',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(new Error('Body too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); }
    });
    req.on('error', reject);
  });
}

function lanUrls() {
  const out = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      const tailscale = a.address.startsWith('100.');
      out.push({ url: `${a.address}:${PORT}`, name, tailscale });
    }
  }
  const rank = (u) => (u.url.startsWith('192.168.') ? 0 : u.url.startsWith('10.') ? 1 : u.tailscale ? 3 : 2);
  return out.sort((a, b) => rank(a) - rank(b));
}

const fmtCode = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
const counts = () => ({
  entries: [...entries.values()].filter((e) => !e._deleted).length, cards: cards.size, logs: logs.length,
});

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon',
};

function serveStatic(req, res) {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  let file = path.join(DIST, path.normalize(urlPath).replace(/^([/\\])+/, ''));
  if (!file.startsWith(DIST)) { res.writeHead(403); res.end(); return; }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(DIST, 'index.html');
  if (!fs.existsSync(file)) {
    res.writeHead(500, { 'content-type': 'text/plain' });
    res.end('App not built. Run "npm run desk" (it builds first) or "npm run build".');
    return;
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': file.endsWith('index.html') ? 'no-cache' : 'max-age=3600' });
  fs.createReadStream(file).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  if (!url.pathname.startsWith('/api/')) return serveStatic(req, res);

  // Laptop-browser-only endpoints: no CORS headers, loopback + localhost Host required.
  if (url.pathname === '/api/local-token' || url.pathname === '/api/info') {
    if (!isLoopback(req) || !hostIsLocal(req)) return send(res, 403, { error: 'Only from this laptop.' });
    if (url.pathname === '/api/local-token') return send(res, 200, { token: state.token });
    return send(res, 200, { lanUrls: lanUrls(), code: fmtCode(state.token), dataDir: DATA, seq: state.seq, ...counts() });
  }

  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); res.end(); return; }
  const ip = req.socket.remoteAddress;
  if (tooManyFails(ip)) return send(res, 429, { error: 'Too many wrong pairing codes. Wait 10 minutes.' }, CORS);
  const given = String(req.headers['x-qv-token'] || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const ok = given.length === state.token.length && crypto.timingSafeEqual(Buffer.from(given), Buffer.from(state.token));
  if (!ok) {
    fails.get(ip)?.push(Date.now()) ?? fails.set(ip, [Date.now()]);
    return send(res, 401, { error: 'Wrong pairing code.' }, CORS);
  }

  try {
    if (url.pathname === '/api/hello' && req.method === 'GET') {
      return send(res, 200, { app: 'quran-vocab-desk', schema: SCHEMA, laptop: os.hostname(), seq: state.seq, ...counts() }, CORS);
    }
    if (Number(req.headers['x-qv-schema'] || 0) !== SCHEMA) {
      return send(res, 409, { error: 'This device has an old version of Quran Vocab. Install the new version before syncing.' }, CORS);
    }
    if (url.pathname === '/api/pull' && req.method === 'GET') {
      const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
      const limit = Math.min(10000, Math.max(100, Number(url.searchParams.get('limit')) || 3000));
      return send(res, 200, pull(since, limit), CORS);
    }
    if (url.pathname === '/api/push' && req.method === 'POST') {
      const body = await readBody(req);
      const r = pushEntries(body.entries || [], body.device || '?');
      const c = pushCards(body.cards || []);
      const l = pushLogs(body.logs || []);
      saveState();
      if (r.changed || c || l) log(`sync from ${body.device || '?'} (${ip}): ${r.changed} entries, ${c} cards, ${l} reviews${r.conflicts ? `, ${r.conflicts} conflict(s)` : ''}`);
      return send(res, 200, { ok: true, seq: state.seq, conflicts: r.conflicts }, CORS);
    }
    return send(res, 404, { error: 'Not found' }, CORS);
  } catch (e) {
    console.error(e);
    return send(res, 500, { error: e.message || 'Server error' }, CORS);
  }
});

function log(msg) {
  console.log(`[${new Date().toLocaleTimeString()}] ${msg}`);
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`Port ${PORT} is in use. Is the server already running in another window?`);
  else console.error(e);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const c = counts();
  console.log('');
  console.log('  Quran Vocab — laptop server');
  console.log('  ───────────────────────────');
  console.log(`  On this laptop:   http://localhost:${PORT}`);
  const urls = lanUrls();
  if (urls.length) {
    console.log(`  Phone address:    ${urls[0].url}${urls.length > 1 ? `   (others: ${urls.slice(1).map((u) => u.url).join(', ')})` : ''}`);
  } else console.log('  Phone address:    (no network found — connect to Wi-Fi)');
  console.log(`  Pairing code:     ${fmtCode(state.token)}`);
  console.log(`  Data folder:      ${DATA}`);
  console.log(`  Stored:           ${c.entries} roots touched, ${c.cards} cards, ${c.logs} answers`);
  console.log('');
  console.log('  Keep this window open while you use the app. Ctrl+C to stop.');
  console.log('');
});
