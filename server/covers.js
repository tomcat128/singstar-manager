// Cover-Bilder: werden beim ersten Aufruf aus öffentlichen Quellen geholt und in DATA_DIR/covers zwischengespeichert.
// Eigene Uploads (DATA_DIR/covers/custom) haben Vorrang. Es werden keine Bilder mit der App ausgeliefert.
//  - PS2: Cover-Sammlung nach Seriennummer (github.com/xlenore/ps2-covers, auch von PCSX2 genutzt),
//         ersatzweise deren 3D-Ansicht der Hülle
//  - PS3: GameTDB (art.gametdb.com) nach Seriennummer und Sprache
//  - PS4: keine Quelle bekannt -> nur Upload
import fs from 'node:fs';
import path from 'node:path';

const MAX_BYTES = 5 * 1024 * 1024;
const MISS_TTL = 7 * 24 * 3600 * 1000; // nach erfolgloser Suche 7 Tage nicht erneut suchen
const TYPES = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif' };
// GameTDB-Sprachordner je Land (Fallback: EN, dann US)
const GAMETDB_LANG = {
  UK: 'EN', IE: 'EN', ZA: 'EN', AU: 'AU', US: 'US', DE: 'DE', FR: 'FR', BE: 'FR', ES: 'ES', IT: 'IT', NL: 'NL', PT: 'PT',
  PL: 'PL', SE: 'SE', NO: 'NO', DK: 'DK', FI: 'FI', SCAN: 'SE', RU: 'RU', TR: 'EN', HR: 'EN', ASIA: 'ZH',
};

// Bildtyp anhand der ersten Bytes (kein SVG, damit kein Skript ausgeliefert werden kann)
export function sniffImage(buf) {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf[0] === 0x89 && buf.toString('ascii', 1, 4) === 'PNG') return 'png';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif';
  return null;
}

export function coverCandidates(release) {
  // "SCES-53604/GER#2" -> "SCES-53604", "SCUS 97622" -> "SCUS-97622"
  const all = [...new Set((release.serials || []).map((s) => String(s).replace(/[/#].*$/, '').trim().toUpperCase().replace(/^([A-Z]{4})[\s_-]*(\d+)$/, '$1-$2')).filter(Boolean))];
  // Demo-Discs (SCED) nur, wenn es sonst nichts gibt
  const serials = all.filter((s) => !/^SCED/i.test(s)).concat(all.filter((s) => /^SCED/i.test(s)));
  const urls = [];
  if (release.platform === 'PS2') {
    for (const s of serials) urls.push(`https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/${encodeURIComponent(s)}.jpg`);
    for (const s of serials) urls.push(`https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/3d/${encodeURIComponent(s)}.png`);
  } else if (release.platform === 'PS3') {
    const langs = [...new Set([GAMETDB_LANG[release.country], 'EN', 'US'].filter(Boolean))];
    for (const s of serials) for (const l of langs) urls.push(`https://art.gametdb.com/ps3/cover/${l}/${encodeURIComponent(s.replace(/-/g, ''))}.jpg`);
  }
  return urls.slice(0, 15);
}

export function createCoverStore(dataDir, { fetchRemote = true, log = console.log } = {}) {
  const dir = path.join(dataDir, 'covers');
  const customDir = path.join(dir, 'custom');
  fs.mkdirSync(customDir, { recursive: true });
  const missFile = path.join(dir, 'misses.json');
  let misses = {};
  try { misses = JSON.parse(fs.readFileSync(missFile, 'utf8')); } catch {}
  const saveMisses = () => fs.writeFileSync(missFile, JSON.stringify(misses));
  const inflight = new Map();
  const safe = (id) => String(id).replace(/[^a-zA-Z0-9._-]/g, '_');

  const findFile = (d, id) => {
    for (const ext of Object.keys(TYPES)) {
      const f = path.join(d, `${safe(id)}.${ext}`);
      if (fs.existsSync(f)) return { file: f, type: TYPES[ext] };
    }
    return null;
  };
  const removeIn = (d, id) => { for (const ext of Object.keys(TYPES)) fs.rmSync(path.join(d, `${safe(id)}.${ext}`), { force: true }); };

  async function fetchCover(release) {
    for (const url of coverCandidates(release)) {
      try {
        const r = await fetch(url, { signal: AbortSignal.timeout(10000), headers: { 'User-Agent': 'singstar-manager (private collection tool)' } });
        if (!r.ok) continue;
        const buf = Buffer.from(await r.arrayBuffer());
        const ext = buf.length <= MAX_BYTES && sniffImage(buf);
        if (!ext) continue;
        removeIn(dir, release.id);
        fs.writeFileSync(path.join(dir, `${safe(release.id)}.${ext}`), buf);
        log(`Cover geladen: ${release.id} <- ${url}`);
        return true;
      } catch { /* nächste Quelle */ }
    }
    return false;
  }

  return {
    // liefert { file, type, custom } oder null
    async get(release) {
      const own = findFile(customDir, release.id);
      if (own) return { ...own, custom: true };
      const cached = findFile(dir, release.id);
      if (cached) return cached;
      if (!fetchRemote) return null;
      const miss = misses[release.id];
      if (miss && Date.now() - miss < MISS_TTL) return null;
      if (!inflight.has(release.id)) {
        inflight.set(release.id, fetchCover(release).finally(() => inflight.delete(release.id)));
      }
      const ok = await inflight.get(release.id);
      if (!ok) { misses[release.id] = Date.now(); saveMisses(); return null; }
      return findFile(dir, release.id);
    },
    saveCustom(id, buf) {
      if (!buf.length || buf.length > MAX_BYTES) throw Object.assign(new Error('Bild fehlt oder ist größer als 5 MB'), { status: 413 });
      const ext = sniffImage(buf);
      if (!ext) throw Object.assign(new Error('Nur JPEG, PNG, WebP oder GIF'), { status: 415 });
      removeIn(customDir, id);
      fs.writeFileSync(path.join(customDir, `${safe(id)}.${ext}`), buf);
    },
    // eigenes Cover und Zwischenspeicher entfernen -> beim nächsten Aufruf wird neu gesucht
    reset(id) {
      removeIn(customDir, id);
      removeIn(dir, id);
      if (misses[id]) { delete misses[id]; saveMisses(); }
    },
  };
}
