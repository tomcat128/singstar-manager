// SingStar Manager – tiny HTTP server without external dependencies.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import {
  openDb, importCatalog, fullCatalog, setCollection, removeCollection, saveRelease, deleteRelease,
  updateSong, setFavorite, exportUserData, importUserData, getMeta, getRelease, httpError, catalogHash,
} from './db.js';
import { createCoverStore } from './covers.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = parseInt(process.env.PORT || '3000', 10);
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_FILE = process.env.DB_FILE || path.join(DATA_DIR, 'singstar.db');
const CATALOG = process.env.CATALOG_FILE || path.join(ROOT, 'data', 'catalog.json');
const AUTH_USER = process.env.AUTH_USER || '';
const AUTH_PASSWORD = process.env.AUTH_PASSWORD || '';
const PUBLIC = path.join(ROOT, 'public');
const PREVIEW_DIR = path.join(DATA_DIR, 'previews');
const PREVIEWS = process.env.PREVIEWS !== '0';

const db = openDb(DB_FILE);
// COVER_FETCH=0 schaltet das Nachladen von Covern aus dem Internet ab (nur eigene Uploads)
const covers = createCoverStore(DATA_DIR, { fetchRemote: process.env.COVER_FETCH !== '0' });
if (!getMeta(db, 'catalog_imported')) {
  const s = importCatalog(db, CATALOG);
  console.log(`Katalog importiert: ${s.releases} Releases, ${s.songs} Songs`);
} else if (process.env.AUTO_UPDATE_CATALOG !== '0') {
  // Katalog neu einlesen, sobald sich catalog.json geändert hat (Prüfsumme, nicht nur das Datum)
  if (catalogHash(CATALOG) !== getMeta(db, 'catalog_hash')) {
    const s = importCatalog(db, CATALOG);
    console.log(`Katalog aktualisiert: ${s.releases} Releases, ${s.skipped} eigene Änderungen behalten`);
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8', '.ico': 'image/x-icon', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  const data = isObj ? JSON.stringify(body) : body;
  res.writeHead(status, { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}

async function readBody(req, limit = 20 * 1024 * 1024) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Anfrage zu groß'), { status: 413 }); chunks.push(c); }
  if (!chunks.length) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw Object.assign(new Error('Ungültiges JSON'), { status: 400 }); }
}

async function readRaw(req, limit) {
  let size = 0; const chunks = [];
  for await (const c of req) { size += c.length; if (size > limit) throw Object.assign(new Error('Bild ist größer als 5 MB'), { status: 413 }); chunks.push(c); }
  return Buffer.concat(chunks);
}

function releaseOr404(id) {
  const r = getRelease(db, id);
  if (!r) throw httpError(404, 'Disc nicht gefunden');
  return r;
}

async function serveCover(req, res, id) {
  const c = await covers.get(releaseOr404(id));
  if (!c) return send(res, 404, { error: 'Kein Cover gefunden' });
  const st = fs.statSync(c.file);
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = { 'Content-Type': c.type, 'Cache-Control': 'private, no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff', 'X-Cover-Source': c.custom ? 'custom' : 'auto' };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(c.file).pipe(res);
}

// Song previews (docs/song-previews.md): DATA_DIR/previews/<hash>.mp4 plus index.json (songKey -> file)
let previewCache = { at: 0, mtime: 0, map: {} };
function previewMap() {
  const idx = path.join(PREVIEW_DIR, 'index.json');
  if (!PREVIEWS || !fs.existsSync(idx)) return {};
  const mtime = fs.statSync(idx).mtimeMs;
  if (mtime !== previewCache.mtime || Date.now() - previewCache.at > 60_000) {
    let index = {};
    try { index = JSON.parse(fs.readFileSync(idx, 'utf8')); } catch { /* half-written index: keep the old map */ return previewCache.map; }
    const map = {};
    for (const s of db.prepare('SELECT id, song_key FROM songs').all()) {
      const f = index[s.song_key]?.file;
      if (typeof f === 'string' && /^[0-9a-f]{16}\.mp4$/.test(f)) map[s.id] = f.slice(0, 16);
    }
    previewCache = { at: Date.now(), mtime, map };
  }
  return previewCache.map;
}

function servePreview(req, res, name) {
  const file = path.join(PREVIEW_DIR, `${name}.mp4`);
  if (!PREVIEWS || !fs.existsSync(file)) return send(res, 404, { error: 'Keine Vorschau' });
  const { size, mtimeMs } = fs.statSync(file);
  const etag = `"${size.toString(36)}-${Math.floor(mtimeMs).toString(36)}"`;
  const base = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=86400', ETag: etag, 'X-Content-Type-Options': 'nosniff' };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (m && (m[1] || m[2])) { // Range request (seeking, Safari)
    let start, end;
    if (m[1]) { start = parseInt(m[1], 10); end = m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1; }
    else { start = Math.max(0, size - parseInt(m[2], 10)); end = size - 1; }
    if (start > end || start >= size) { res.writeHead(416, { ...base, 'Content-Range': `bytes */${size}` }); return res.end(); }
    res.writeHead(206, { ...base, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') return res.end();
    return fs.createReadStream(file, { start, end }).pipe(res);
  }
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, base); return res.end(); }
  res.writeHead(200, { ...base, 'Content-Length': size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

function authorized(req) {
  if (!AUTH_PASSWORD) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const [u, ...p] = Buffer.from(h.slice(6), 'base64').toString().split(':');
  const ok = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y); };
  const userOk = ok(u, AUTH_USER || u);
  const passOk = ok(p.join(':'), AUTH_PASSWORD);
  return userOk && passOk;
}

function serveStatic(req, res, pathname) {
  let decoded;
  try { decoded = decodeURIComponent(pathname); } catch { return send(res, 400, 'Bad request'); }
  let file = path.normalize(path.join(PUBLIC, decoded));
  if (file !== PUBLIC && !file.startsWith(PUBLIC + path.sep)) return send(res, 403, 'Forbidden');
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  if (!fs.existsSync(file)) file = path.join(PUBLIC, 'index.html');
  const ext = path.extname(file);
  // Immer beim Server nachfragen (304 wenn unverändert), damit nach einem Update sofort die neue Version geladen wird
  const st = fs.statSync(file);
  const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
  const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
  if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
  res.writeHead(200, headers);
  fs.createReadStream(file).pipe(res);
}

const routes = [
  ['GET', /^\/api\/catalog$/, () => fullCatalog(db)],
  ['PUT', /^\/api\/collection\/(.+)$/, async (req, m) => setCollection(db, decodeURIComponent(m[1]), await readBody(req))],
  ['DELETE', /^\/api\/collection\/(.+)$/, (req, m) => { removeCollection(db, decodeURIComponent(m[1])); return { ok: true }; }],
  ['POST', /^\/api\/releases$/, async (req) => ({ id: saveRelease(db, null, await readBody(req)) })],
  ['PUT', /^\/api\/releases\/(.+)$/, async (req, m) => ({ id: saveRelease(db, decodeURIComponent(m[1]), await readBody(req)) })],
  ['DELETE', /^\/api\/releases\/(.+)$/, (req, m) => { deleteRelease(db, decodeURIComponent(m[1])); return { ok: true }; }],
  ['PUT', /^\/api\/songs\/(\d+)$/, async (req, m) => { updateSong(db, Number(m[1]), await readBody(req)); previewCache.at = 0; return { ok: true }; }],
  ['PUT', /^\/api\/favorites\/(\d+)$/, (req, m) => { setFavorite(db, Number(m[1]), true); return { ok: true }; }],
  ['DELETE', /^\/api\/favorites\/(\d+)$/, (req, m) => { setFavorite(db, Number(m[1]), false); return { ok: true }; }],
  ['GET', /^\/api\/export$/, (req, m, res) => {
    const name = `singstar-backup-${new Date().toISOString().slice(0, 10)}.json`;
    send(res, 200, exportUserData(db), { 'Content-Disposition': `attachment; filename="${name}"` });
  }],
  ['POST', /^\/api\/import$/, async (req) => importUserData(db, await readBody(req))],
  ['POST', /^\/api\/catalog\/reload$/, () => importCatalog(db, CATALOG)],
  ['GET', /^\/api\/cover\/(.+)$/, (req, m, res) => serveCover(req, res, decodeURIComponent(m[1]))],
  ['PUT', /^\/api\/cover\/(.+)$/, async (req, m) => { const id = decodeURIComponent(m[1]); releaseOr404(id); covers.saveCustom(id, await readRaw(req, 5 * 1024 * 1024)); return { ok: true }; }],
  ['DELETE', /^\/api\/cover\/(.+)$/, (req, m) => { const id = decodeURIComponent(m[1]); releaseOr404(id); covers.reset(id); return { ok: true }; }],
  ['GET', /^\/api\/previews$/, () => previewMap()],
  ['GET', /^\/api\/preview\/([0-9a-f]{16})\.mp4$/, (req, m, res) => servePreview(req, res, m[1])],
  ['HEAD', /^\/api\/preview\/([0-9a-f]{16})\.mp4$/, (req, m, res) => servePreview(req, res, m[1])],
  ['GET', /^\/api\/health$/, () => ({ ok: true })],
];

const server = http.createServer(async (req, res) => {
  try {
    if (!authorized(req)) return send(res, 401, 'Anmeldung erforderlich', { 'WWW-Authenticate': 'Basic realm="SingStar Manager", charset="UTF-8"' });
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      for (const [method, re, fn] of routes) {
        const m = url.pathname.match(re);
        if (m && method === req.method) {
          const out = await fn(req, m, res);
          if (!res.headersSent) send(res, 200, out ?? { ok: true });
          return;
        }
      }
      return send(res, 404, { error: 'Nicht gefunden' });
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    serveStatic(req, res, url.pathname);
  } catch (e) {
    if (!e.status) console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: e.message || 'Serverfehler' });
  }
});

server.listen(PORT, HOST, () => console.log(`SingStar Manager läuft auf http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { server.close(); db.close(); process.exit(0); });
