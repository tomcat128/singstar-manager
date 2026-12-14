// SQLite storage (node:sqlite, built into Node >= 22.13 – no npm dependencies)
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const J = (v) => JSON.stringify(v ?? []);
const P = (v) => { try { return JSON.parse(v || '[]'); } catch { return []; } };

export function openDb(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
    CREATE TABLE IF NOT EXISTS releases (
      id TEXT PRIMARY KEY,
      platform TEXT NOT NULL,
      game TEXT NOT NULL,
      title TEXT NOT NULL,
      country TEXT NOT NULL,
      region TEXT NOT NULL,
      year INTEGER,
      languages TEXT, serials TEXT, variants TEXT, notes TEXT, sources TEXT,
      tracklist_status TEXT DEFAULT 'unknown',
      custom INTEGER DEFAULT 0,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS songs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      artist TEXT NOT NULL,
      title TEXT NOT NULL,
      custom INTEGER DEFAULT 0,
      UNIQUE(artist, title)
    );
    CREATE TABLE IF NOT EXISTS release_songs (
      release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
      song_id INTEGER NOT NULL REFERENCES songs(id) ON DELETE CASCADE,
      PRIMARY KEY (release_id, song_id)
    );
    CREATE INDEX IF NOT EXISTS rs_song ON release_songs(song_id);
    CREATE TABLE IF NOT EXISTS collection (
      release_id TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'owned',
      condition TEXT, quantity INTEGER DEFAULT 1, variant TEXT, notes TEXT,
      updated_at TEXT
    );
    CREATE TABLE IF NOT EXISTS favorites (
      song_id INTEGER PRIMARY KEY REFERENCES songs(id) ON DELETE CASCADE,
      created_at TEXT
    );
  `);
  migrateSongKeys(db);
  mergeDuplicateSongs(db);
  return db;
}

/**
 * Matching key for a song: spellings that differ only in case, apostrophes/quotes or whitespace
 * count as the same song (e.g. "Kein Bock Zu Geh’n" and "Kein Bock zu geh'n").
 */
export function songKey(artist, title) {
  const n = (v) => String(v ?? '').normalize('NFC').toLowerCase()
    .replace(/[’‘‚`´ʼ′]/g, "'").replace(/[“”„″]/g, '"').replace(/\s+/g, ' ').trim();
  return `${n(artist)}\t${n(title)}`; // tab: cannot occur after the whitespace collapse (NUL would cut the text in SQLite)
}

function migrateSongKeys(db) {
  if (!db.prepare('PRAGMA table_info(songs)').all().some((c) => c.name === 'song_key')) {
    db.exec('ALTER TABLE songs ADD COLUMN song_key TEXT');
  }
  const set = db.prepare('UPDATE songs SET song_key = ? WHERE id = ?');
  tx(db, () => {
    for (const r of db.prepare('SELECT id, artist, title, song_key FROM songs').all()) {
      const key = songKey(r.artist, r.title);
      if (r.song_key !== key) set.run(key, r.id);
    }
  });
  db.exec('CREATE INDEX IF NOT EXISTS songs_key ON songs(song_key)');
}

/**
 * Merge songs with the same songKey into one: the catalog entry (custom = 0) is kept, otherwise
 * the oldest. Track list links and favorites move to the kept song. Returns the number removed.
 */
export function mergeDuplicateSongs(db) {
  const dups = db.prepare(`SELECT song_key FROM songs GROUP BY song_key HAVING COUNT(*) > 1`).all();
  if (!dups.length) return 0;
  const rows = db.prepare('SELECT id FROM songs WHERE song_key = ? ORDER BY custom, id');
  const moveLinks = db.prepare('INSERT OR IGNORE INTO release_songs(release_id, song_id) SELECT release_id, ? FROM release_songs WHERE song_id = ?');
  const moveFav = db.prepare('INSERT OR IGNORE INTO favorites(song_id, created_at) SELECT ?, created_at FROM favorites WHERE song_id = ?');
  const del = db.prepare('DELETE FROM songs WHERE id = ?');
  let removed = 0;
  tx(db, () => {
    for (const { song_key: key } of dups) {
      const [keep, ...rest] = rows.all(key).map((r) => r.id);
      for (const id of rest) {
        moveLinks.run(keep, id);
        moveFav.run(keep, id);
        del.run(id); // links and favorites of the duplicate go with it (ON DELETE CASCADE)
        removed++;
      }
    }
  });
  return removed;
}

export function getMeta(db, key) {
  return db.prepare('SELECT value FROM meta WHERE key = ?').get(key)?.value ?? null;
}
function setMeta(db, key, value) {
  db.prepare('INSERT INTO meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function upsertSong(db, artist, title, custom = 0) {
  artist = String(artist).trim(); title = String(title).trim();
  const key = songKey(artist, title);
  const row = db.prepare('SELECT id FROM songs WHERE song_key = ? ORDER BY custom, id').get(key);
  if (row) return row.id;
  return Number(db.prepare('INSERT INTO songs(artist, title, custom, song_key) VALUES(?, ?, ?, ?)').run(artist, title, custom, key).lastInsertRowid);
}

/** Import (or update from) data/catalog.json. Releases edited by the user (custom = 1) are left alone. */
export function catalogHash(catalogFile) {
  return crypto.createHash('sha1').update(fs.readFileSync(catalogFile)).digest('hex');
}

export function importCatalog(db, catalogFile) {
  const cat = JSON.parse(fs.readFileSync(catalogFile, 'utf8'));
  const hash = catalogHash(catalogFile);
  const songById = new Map(cat.songs.map((s) => [s.id, s]));
  const stats = { releases: 0, skipped: 0, songs: 0 };
  tx(db, () => {
    const now = new Date().toISOString();
    const ins = db.prepare(`INSERT INTO releases (id, platform, game, title, country, region, year, languages, serials, variants, notes, sources, tracklist_status, custom, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
      ON CONFLICT(id) DO UPDATE SET platform=excluded.platform, game=excluded.game, title=excluded.title, country=excluded.country,
        region=excluded.region, year=excluded.year, languages=excluded.languages, serials=excluded.serials, variants=excluded.variants,
        notes=excluded.notes, sources=excluded.sources, tracklist_status=excluded.tracklist_status, updated_at=excluded.updated_at`);
    const isCustom = db.prepare('SELECT custom FROM releases WHERE id = ?');
    const delLinks = db.prepare('DELETE FROM release_songs WHERE release_id = ?');
    const link = db.prepare('INSERT OR IGNORE INTO release_songs(release_id, song_id) VALUES(?, ?)');
    for (const r of cat.releases) {
      if (isCustom.get(r.id)?.custom) { stats.skipped++; continue; }
      const sources = [...(r.tracklist_sources || []), ...(r.disc_sources || [])];
      ins.run(r.id, r.platform, r.game, r.title, r.country, r.region, r.year ?? null, J(r.languages), J(r.serials), J(r.variants),
        J(r.notes), J(sources), r.tracklist_status || 'unknown', now);
      delLinks.run(r.id);
      for (const sid of r.songs) {
        const s = songById.get(sid);
        if (s) link.run(r.id, upsertSong(db, s.artist, s.title));
      }
      stats.releases++;
    }
    // remove orphaned catalog songs (not custom, not linked)
    db.exec('DELETE FROM songs WHERE custom = 0 AND id NOT IN (SELECT song_id FROM release_songs)');
    stats.songs = db.prepare('SELECT COUNT(*) AS n FROM songs').get().n;
    setMeta(db, 'catalog_generated', cat.generated);
    setMeta(db, 'catalog_hash', hash);
    setMeta(db, 'catalog_imported', now);
    setMeta(db, 'countries', JSON.stringify(cat.countries));
    setMeta(db, 'license_note', cat.license_note || '');
  });
  return stats;
}

export function getRelease(db, id) {
  const r = db.prepare('SELECT id, platform, country, serials FROM releases WHERE id = ?').get(id);
  return r ? { ...r, serials: P(r.serials) } : null;
}

export function fullCatalog(db) {
  const releases = db.prepare('SELECT * FROM releases ORDER BY platform, game, country, title').all().map((r) => ({
    ...r, languages: P(r.languages), serials: P(r.serials), variants: P(r.variants), notes: P(r.notes), sources: P(r.sources), songs: [],
  }));
  const byId = new Map(releases.map((r) => [r.id, r]));
  for (const l of db.prepare('SELECT release_id, song_id FROM release_songs').all()) byId.get(l.release_id)?.songs.push(l.song_id);
  const songs = db.prepare('SELECT id, artist, title, custom FROM songs ORDER BY artist COLLATE NOCASE, title COLLATE NOCASE').all();
  const collection = db.prepare('SELECT * FROM collection').all();
  const favorites = db.prepare('SELECT song_id FROM favorites ORDER BY created_at').all().map((f) => f.song_id);
  return {
    meta: {
      catalog_generated: getMeta(db, 'catalog_generated'),
      catalog_imported: getMeta(db, 'catalog_imported'),
      license_note: getMeta(db, 'license_note'),
    },
    countries: JSON.parse(getMeta(db, 'countries') || '{}'),
    releases, songs, collection, favorites,
  };
}

export function setCollection(db, releaseId, data) {
  if (!db.prepare('SELECT 1 FROM releases WHERE id = ?').get(releaseId)) throw httpError(404, 'Release nicht gefunden');
  const status = ['owned', 'wishlist'].includes(data.status) ? data.status : 'owned';
  const qty = Math.max(1, Math.min(99, parseInt(data.quantity ?? 1, 10) || 1));
  db.prepare(`INSERT INTO collection(release_id, status, condition, quantity, variant, notes, updated_at) VALUES(?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(release_id) DO UPDATE SET status=excluded.status, condition=excluded.condition, quantity=excluded.quantity,
    variant=excluded.variant, notes=excluded.notes, updated_at=excluded.updated_at`)
    .run(releaseId, status, str(data.condition), qty, str(data.variant), str(data.notes), new Date().toISOString());
  return db.prepare('SELECT * FROM collection WHERE release_id = ?').get(releaseId);
}

export function removeCollection(db, releaseId) {
  db.prepare('DELETE FROM collection WHERE release_id = ?').run(releaseId);
}

export function setFavorite(db, songId, on) {
  if (!db.prepare('SELECT 1 FROM songs WHERE id = ?').get(songId)) throw httpError(404, 'Song nicht gefunden');
  if (on) db.prepare('INSERT OR IGNORE INTO favorites(song_id, created_at) VALUES(?, ?)').run(songId, new Date().toISOString());
  else db.prepare('DELETE FROM favorites WHERE song_id = ?').run(songId);
}

const str = (v) => (v == null || v === '' ? null : String(v).slice(0, 2000));
export function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function slug(s) {
  return String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** Create or update a release including its track list. data.songs = [{id} | {artist, title}] */
export function saveRelease(db, id, data) {
  const required = ['platform', 'title', 'country', 'region'];
  for (const k of required) if (!data[k]) throw httpError(400, `Feld fehlt: ${k}`);
  return tx(db, () => {
    let rid = id;
    if (!rid) {
      rid = `${data.platform}-${slug(data.title)}-${data.country}`.toLowerCase();
      if (db.prepare('SELECT 1 FROM releases WHERE id = ?').get(rid)) rid += '-' + Date.now().toString(36);
    }
    const existing = db.prepare('SELECT * FROM releases WHERE id = ?').get(rid);
    const year = data.year ? parseInt(data.year, 10) || null : null;
    const listify = (v) => (Array.isArray(v) ? v : String(v || '').split(',')).map((x) => String(x).trim()).filter(Boolean);
    const serials = listify(data.serials);
    const variants = existing ? P(existing.variants) : [];
    if (!existing && serials.length) variants.push({ serials, edition: 'Manuell erfasst', version: '', region_label: data.country });
    db.prepare(`INSERT INTO releases (id, platform, game, title, country, region, year, languages, serials, variants, notes, sources, tracklist_status, custom, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
      ON CONFLICT(id) DO UPDATE SET platform=excluded.platform, game=excluded.game, title=excluded.title, country=excluded.country,
      region=excluded.region, year=excluded.year, languages=excluded.languages, serials=excluded.serials, variants=excluded.variants, notes=excluded.notes,
      tracklist_status=excluded.tracklist_status, custom=1, updated_at=excluded.updated_at`)
      .run(rid, data.platform, data.game || data.title, data.title, data.country, data.region, year, J(listify(data.languages)), J(serials), J(variants),
        J(Array.isArray(data.notes) ? data.notes : String(data.notes || '').split('\n').map((s) => s.trim()).filter(Boolean)),
        existing ? existing.sources : J([{ name: 'Manuell erfasst' }]),
        null, new Date().toISOString());
    if (Array.isArray(data.songs)) {
      db.prepare('DELETE FROM release_songs WHERE release_id = ?').run(rid);
      const link = db.prepare('INSERT OR IGNORE INTO release_songs(release_id, song_id) VALUES(?, ?)');
      for (const s of data.songs) {
        let sid = s.id ? Number(s.id) : null;
        if (!sid && s.artist && s.title) sid = upsertSong(db, s.artist, s.title, 1);
        if (sid) link.run(rid, sid);
      }
    }
    const n = db.prepare('SELECT COUNT(*) AS n FROM release_songs WHERE release_id = ?').get(rid).n;
    const status = data.tracklist_status || (n ? 'known' : 'unknown');
    db.prepare('UPDATE releases SET tracklist_status = ? WHERE id = ?').run(status, rid);
    return rid;
  });
}

export function deleteRelease(db, id) {
  tx(db, () => {
    db.prepare('DELETE FROM collection WHERE release_id = ?').run(id);
    db.prepare('DELETE FROM releases WHERE id = ?').run(id);
    db.exec('DELETE FROM songs WHERE custom = 1 AND id NOT IN (SELECT song_id FROM release_songs)');
  });
}

export function updateSong(db, id, data) {
  if (!data.artist || !data.title) throw httpError(400, 'Interpret und Titel erforderlich');
  const artist = data.artist.trim(), title = data.title.trim(), key = songKey(artist, title);
  const clash = db.prepare('SELECT id FROM songs WHERE song_key = ? AND id != ?').get(key, id);
  if (clash) throw httpError(409, 'Diesen Song gibt es bereits');
  db.prepare('UPDATE songs SET artist = ?, title = ?, custom = 1, song_key = ? WHERE id = ?').run(artist, title, key, id);
}

/** Backup: collection + user-created/edited releases */
export function exportUserData(db) {
  const cat = fullCatalog(db);
  const songMap = new Map(cat.songs.map((s) => [s.id, s]));
  return {
    app: 'singstar-manager', version: 1, exported: new Date().toISOString(),
    collection: cat.collection,
    favorites: cat.favorites.map((id) => ({ artist: songMap.get(id)?.artist, title: songMap.get(id)?.title })),
    custom_releases: cat.releases.filter((r) => r.custom).map((r) => ({
      ...r, songs: r.songs.map((id) => ({ artist: songMap.get(id)?.artist, title: songMap.get(id)?.title })),
    })),
  };
}

export function importUserData(db, data) {
  if (!data || data.app !== 'singstar-manager') throw httpError(400, 'Keine gültige Backup-Datei');
  let rel = 0, col = 0, fav = 0;
  for (const r of data.custom_releases || []) {
    saveRelease(db, r.id, { ...r, songs: r.songs });
    rel++;
  }
  for (const c of data.collection || []) {
    try { setCollection(db, c.release_id, c); col++; } catch { /* release missing */ }
  }
  const findSong = db.prepare('SELECT id FROM songs WHERE song_key = ? ORDER BY custom, id');
  for (const f of data.favorites || []) {
    const row = f?.artist && f?.title ? findSong.get(songKey(f.artist, f.title)) : null;
    if (row) { setFavorite(db, row.id, true); fav++; }
  }
  return { releases: rel, collection: col, favorites: fav };
}
