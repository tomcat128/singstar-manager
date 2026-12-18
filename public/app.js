// SingStar Manager – frontend (vanilla JS, no build step)
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PLATFORMS = ['PS2', 'PS3', 'PS4'];
const REGIONS = ['PAL', 'NTSC-U/C', 'NTSC-J/Asia'];
const COLL_OPTS = [['', 'Alle'], ['owned', 'Besitze ich'], ['wishlist', 'Wunschliste'], ['missing', 'Fehlt mir']];
const TRACK_OPTS = [['', 'Alle'], ['known', 'Bekannt'], ['inferred', 'Abgeleitet'], ['unknown', 'Unbekannt']];
const STATUS_LABEL = { known: 'Titelliste bekannt', inferred: 'Titelliste abgeleitet', unknown: 'Titelliste unbekannt' };
const CONDITIONS = ['', 'Neu / versiegelt', 'Sehr gut', 'Gut', 'Akzeptabel', 'Nur Disc', 'Defekt'];
const PAGE = 150;
const MAX_SEL = 5;
const LETTERS = ['A', 'B', 'C', 'D', 'E'];

const state = {
  data: null, releases: [], songs: new Map(), coll: new Map(), countries: {},
  fav: new Set(), // favorisierte Song-IDs
  songDiscs: new Map(), // song id -> [release]
  tab: 'discs',
  d: loadPrefs('d', { q: '', platform: [], region: [], country: [], game: '', lang: '', yfrom: '', yto: '', coll: '', track: '', song: '', sort: 'title', group: false }),
  s: loadPrefs('s', { artist: '', title: '', platform: [], region: [], country: [], coll: '', fav: '', min: 1, sort: 'artist' }),
  favQ: '',
  songLimit: PAGE, discLimit: 400,
  sel: [], // release ids selected for comparison (Strg+Klick)
  cmpQ: '', cmpDiffOnly: false, cmpMissing: false,
  coverBust: {}, // release id -> timestamp, erzwingt Neuladen nach Upload/Zurücksetzen
};

function loadPrefs(key, def) {
  try { return { ...def, ...JSON.parse(localStorage.getItem('ssm-' + key) || '{}') }; } catch { return def; }
}
function savePrefs() {
  localStorage.setItem('ssm-d', JSON.stringify(state.d));
  localStorage.setItem('ssm-s', JSON.stringify(state.s));
}

async function api(method, url, body) {
  const res = await fetch(url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || res.statusText);
  return out;
}

function toast(msg, err = false) {
  const t = $('#toast');
  t.textContent = msg; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => (t.hidden = true), 2600);
}

// ---------------------------------------------------------------- data
async function load() {
  const [data, prev] = await Promise.all([api('GET', 'api/catalog'), api('GET', 'api/previews').catch(() => ({}))]);
  state.prev = prev || {};
  state.data = data;
  state.countries = data.countries;
  state.releases = data.releases;
  state.songs = new Map(data.songs.map((s) => [s.id, s]));
  state.coll = new Map(data.collection.map((c) => [c.release_id, c]));
  state.fav = new Set(data.favorites || []);
  state.songDiscs = new Map();
  for (const r of state.releases) {
    r._search = norm([r.title, r.game, r.serials.join(' '), r.country, state.countries[r.country]?.name, r.notes.join(' ')].join(' '));
    for (const sid of r.songs) {
      if (!state.songDiscs.has(sid)) state.songDiscs.set(sid, []);
      state.songDiscs.get(sid).push(r);
    }
  }
  for (const s of state.songs.values()) s._a = norm(s.artist), s._t = norm(s.title);
  buildFilterUi();
  renderAll();
}

const countryName = (cc) => state.countries[cc]?.name || cc;
const collOf = (id) => state.coll.get(id);
const isOwned = (id) => collOf(id)?.status === 'owned';
const isFav = (songId) => state.fav.has(songId);
const hasPrev = (songId) => !!state.prev?.[songId];
// ▶ spielt die Vorschau mit Bild, ♪ nur den Ton (dieselbe Datei)
const prevBtn = (songId) => hasPrev(songId)
  ? `<button class="ico prev" type="button" data-prev="${songId}" title="Vorschau abspielen (20 s)">▶</button><button class="ico prev" type="button" data-prev="${songId}" data-audio title="Nur Ton abspielen (20 s)">♪</button>`
  : '';
const favBtn = (songId) => `<button class="ico fav ${isFav(songId) ? 'on-fav' : ''}" type="button" data-fav="${songId}" title="${isFav(songId) ? 'Aus den Favoriten entfernen' : 'Zu den Favoriten'}">${isFav(songId) ? '♥' : '♡'}</button>`;
// Discs aus der Sammlung, auf denen ein Song ist (optional ohne bestimmte Discs)
const ownedVia = (songId, exclude = []) => (state.songDiscs.get(songId) || []).filter((r) => isOwned(r.id) && !exclude.includes(r.id));
const coverUrl = (id) => `api/cover/${encodeURIComponent(id)}${state.coverBust[id] ? `?v=${state.coverBust[id]}` : ''}`;
// Cover-Bild mit Platzhalter, falls keines gefunden wird
const coverImg = (r, cls = 'cover') => `<div class="${cls} ${r.platform}"><img src="${coverUrl(r.id)}" alt="Cover ${esc(r.title)}" loading="lazy" onerror="const a=this.closest('a');if(a)a.removeAttribute('href');this.parentNode.classList.add('none');this.remove()"><span class="ph">${r.platform}<br>kein Cover</span></div>`;
const discLabel = (r) => `${r.platform} · ${shortTitle(r)} · ${r.country}`;
// Marker "über andere Disc der Sammlung verfügbar"
function viaBadge(via) {
  if (!via.length) return '';
  const tip = 'Schon in deiner Sammlung über: ' + via.map((r) => `${r.title} (${r.platform}, ${countryName(r.country)})`).join(', ');
  return `<span class="via" title="${esc(tip)}">↪ ${esc(discLabel(via[0]))}${via.length > 1 ? ` +${via.length - 1}` : ''}</span>`;
}

// ---------------------------------------------------------------- filter UI
function chipGroup(el, options, selected, onChange, multi = true) {
  el.innerHTML = options.map(([v, label, n]) =>
    `<button type="button" class="chip${(multi ? selected.includes(v) : selected === v) ? ' on' : ''}" data-v="${esc(v)}">${esc(label)}${n != null ? `<span class="n">${n}</span>` : ''}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    const v = b.dataset.v;
    if (multi) {
      const i = selected.indexOf(v);
      i >= 0 ? selected.splice(i, 1) : selected.push(v);
      onChange(selected);
    } else onChange(v);
  };
}

function countryOptions() {
  const counts = {};
  for (const r of state.releases) counts[r.country] = (counts[r.country] || 0) + 1;
  return Object.keys(counts).sort((a, b) => countryName(a).localeCompare(countryName(b), 'de'))
    .map((cc) => [cc, cc === 'UK' ? 'UK/EU' : cc, counts[cc]]);
}

function buildFilterUi() {
  const d = state.d, s = state.s;
  const cOpts = countryOptions();
  const titleFor = (el) => { for (const b of $$('.chip', el)) b.title = countryName(b.dataset.v); };
  const redrawD = () => { savePrefs(); buildFilterUi(); renderDiscs(); };
  const redrawS = () => { savePrefs(); buildFilterUi(); renderSongs(); };

  chipGroup($('#d-platform'), PLATFORMS.map((p) => [p, p]), d.platform, redrawD);
  chipGroup($('#d-region'), REGIONS.map((p) => [p, p]), d.region, redrawD);
  chipGroup($('#d-country'), cOpts, d.country, redrawD); titleFor($('#d-country'));
  chipGroup($('#d-coll'), COLL_OPTS, d.coll, (v) => { d.coll = v; redrawD(); }, false);
  chipGroup($('#d-track'), TRACK_OPTS, d.track, (v) => { d.track = v; redrawD(); }, false);
  chipGroup($('#s-platform'), PLATFORMS.map((p) => [p, p]), s.platform, redrawS);
  chipGroup($('#s-region'), REGIONS.map((p) => [p, p]), s.region, redrawS);
  chipGroup($('#s-country'), cOpts, s.country, redrawS); titleFor($('#s-country'));
  chipGroup($('#s-coll'), [['', 'Alle'], ['owned', 'In meiner Sammlung'], ['wishlist', 'Auf Wunschliste'], ['missing', 'Nicht in Sammlung']], s.coll, (v) => { s.coll = v; redrawS(); }, false);
  chipGroup($('#s-fav'), [['', 'Alle'], ['only', '♥ Nur Favoriten', state.fav.size], ['none', 'Ohne Favoriten']], s.fav, (v) => { s.fav = v; redrawS(); }, false);

  const games = [...new Set(state.releases.map((r) => r.game))].sort((a, b) => a.localeCompare(b, 'de'));
  $('#d-game').innerHTML = '<option value="">Alle</option>' + games.map((g) => `<option${g === d.game ? ' selected' : ''}>${esc(g)}</option>`).join('');
  const langs = [...new Set(state.releases.flatMap((r) => r.languages))].sort((a, b) => a.localeCompare(b, 'de'));
  $('#d-lang').innerHTML = '<option value="">Alle</option>' + langs.map((g) => `<option${g === d.lang ? ' selected' : ''}>${esc(g)}</option>`).join('');
}

function bindInputs() {
  const d = state.d, s = state.s;
  const bind = (id, obj, key, render, ev = 'input', cast = (v) => v) => {
    const el = $(id);
    if (el.type === 'checkbox') el.checked = !!obj[key]; else el.value = obj[key] ?? '';
    el.addEventListener(ev, () => { obj[key] = el.type === 'checkbox' ? el.checked : cast(el.value); savePrefs(); render(); });
  };
  bind('#d-q', d, 'q', renderDiscs);
  bind('#d-song', d, 'song', renderDiscs);
  bind('#d-game', d, 'game', renderDiscs, 'change');
  bind('#d-lang', d, 'lang', renderDiscs, 'change');
  bind('#d-yfrom', d, 'yfrom', renderDiscs);
  bind('#d-yto', d, 'yto', renderDiscs);
  bind('#d-sort', d, 'sort', renderDiscs, 'change');
  bind('#d-group', d, 'group', renderDiscs, 'change');
  const sr = () => { state.songLimit = PAGE; renderSongs(); };
  bind('#s-artist', s, 'artist', sr);
  bind('#s-title', s, 'title', sr);
  bind('#s-min', s, 'min', sr, 'input', (v) => Math.max(1, parseInt(v, 10) || 1));
  bind('#s-sort', s, 'sort', sr, 'change');

  $$('[data-reset]').forEach((b) => b.addEventListener('click', () => {
    const which = b.dataset.reset;
    if (which === 'discs') Object.assign(state.d, { q: '', platform: [], region: [], country: [], game: '', lang: '', yfrom: '', yto: '', coll: '', track: '', song: '' });
    else Object.assign(state.s, { artist: '', title: '', platform: [], region: [], country: [], coll: '', fav: '', min: 1 });
    savePrefs();
    for (const id of ['#d-q', '#d-song', '#d-yfrom', '#d-yto', '#s-artist', '#s-title']) $(id).value = '';
    $('#s-min').value = state.s.min;
    buildFilterUi(); renderAll();
  }));
  $$('[data-toggle-filters]').forEach((b) => b.addEventListener('click', (e) => {
    e.stopPropagation(); $('#' + b.dataset.toggleFilters).classList.toggle('open');
  }));
  document.addEventListener('click', (e) => {
    for (const f of $$('.filters.open')) if (!f.contains(e.target)) f.classList.remove('open');
  });
}

// ---------------------------------------------------------------- discs
function filterDiscs() {
  const d = state.d;
  const q = norm(d.q).trim();
  const sq = norm(d.song).trim();
  let songIds = null;
  if (sq) {
    songIds = new Set();
    for (const s of state.songs.values()) if ((s._a + ' ' + s._t).includes(sq) || (s._a + ' - ' + s._t).includes(sq)) songIds.add(s.id);
  }
  return state.releases.filter((r) => {
    if (d.platform.length && !d.platform.includes(r.platform)) return false;
    if (d.region.length && !d.region.includes(r.region)) return false;
    if (d.country.length && !d.country.includes(r.country)) return false;
    if (d.game && r.game !== d.game) return false;
    if (d.lang && !r.languages.includes(d.lang)) return false;
    if (d.yfrom && (!r.year || r.year < +d.yfrom)) return false;
    if (d.yto && (!r.year || r.year > +d.yto)) return false;
    if (d.track && r.tracklist_status !== d.track) return false;
    const c = collOf(r.id);
    if (d.coll === 'owned' && c?.status !== 'owned') return false;
    if (d.coll === 'wishlist' && c?.status !== 'wishlist') return false;
    if (d.coll === 'missing' && c?.status === 'owned') return false;
    if (q && !q.split(/\s+/).every((w) => r._search.includes(w))) return false;
    if (songIds && !r.songs.some((id) => songIds.has(id))) return false;
    return true;
  });
}

function sortDiscs(list) {
  const by = state.d.sort;
  const cmp = {
    title: (a, b) => a.title.localeCompare(b.title, 'de') || a.platform.localeCompare(b.platform) || a.country.localeCompare(b.country),
    year: (a, b) => (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title, 'de'),
    country: (a, b) => countryName(a.country).localeCompare(countryName(b.country), 'de') || a.title.localeCompare(b.title, 'de'),
    platform: (a, b) => a.platform.localeCompare(b.platform) || a.title.localeCompare(b.title, 'de'),
    songs: (a, b) => b.songs.length - a.songs.length || a.title.localeCompare(b.title, 'de'),
  }[by];
  return list.sort(cmp);
}

function discRow(r) {
  const c = collOf(r.id);
  const sub = r.title !== r.game ? r.game : (r.notes.find((n) => n.startsWith('Lokaler Titel')) || '');
  const si = state.sel.indexOf(r.id);
  return `<div class="row ${c?.status || ''} ${si >= 0 ? 'selected' : ''}" data-id="${esc(r.id)}" ${si >= 0 ? `data-letter="${LETTERS[si]}"` : ''}>
    <div><span class="badge ${r.platform}">${r.platform}</span></div>
    <div><div class="t">${esc(r.title)}${c?.status === 'owned' ? ' <span class="badge own">✓ Besitz</span>' : c?.status === 'wishlist' ? ' <span class="badge wish">★ Wunsch</span>' : ''}</div><div class="sub">${esc(sub)}${r.custom ? ' <span class="badge custom">eigene</span>' : ''}</div></div>
    <div class="cc-cell ccol"><span class="badge cc">${esc(r.country)}</span><span>${esc(countryName(r.country))}</span></div>
    <div class="regcol"><span class="badge reg ${esc(r.region)}">${esc(r.region)}</span></div>
    <div class="yearcol muted">${r.year || '–'}</div>
    <div class="serial" title="${esc(r.serials.join(', '))}">${esc(r.serials.filter((s) => !/^SCED/.test(s))[0] || r.serials[0] || '–')}</div>
    <div class="num ${r.songs.length ? '' : 'zero'}" title="${esc(STATUS_LABEL[r.tracklist_status])}">${r.songs.length || '?'}${r.tracklist_status === 'inferred' ? '*' : ''}</div>
    <div class="coll-btns">
      <button class="ico ${c?.status === 'owned' ? 'on-owned' : ''}" data-act="owned" title="Besitze ich">✓</button>
      <button class="ico ${c?.status === 'wishlist' ? 'on-wish' : ''}" data-act="wishlist" title="Wunschliste">★</button>
    </div>
  </div>`;
}

const LIST_HEAD = `<div class="list-head"><div></div><div>Titel</div><div class="ccol">Land / Ausgabe</div><div class="regcol">Region</div><div class="yearcol">Jahr</div><div class="serial">Seriennummer</div><div class="num">Songs</div><div></div></div>`;

function renderDiscs() {
  const list = sortDiscs(filterDiscs());
  const owned = list.filter((r) => collOf(r.id)?.status === 'owned').length;
  $('#d-count').innerHTML = `<b>${list.length}</b> von ${state.releases.length} Discs · ${owned} im Besitz`;
  const el = $('#disc-list');
  if (!list.length) { el.innerHTML = '<div class="empty">Keine Discs gefunden. Filter anpassen?</div>'; return; }
  if (state.d.group) {
    const groups = new Map();
    for (const r of list) { const k = r.game; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); }
    const keys = [...groups.keys()].sort((a, b) => a.localeCompare(b, 'de'));
    el.innerHTML = keys.map((k) => {
      const g = groups.get(k);
      const plats = [...new Set(g.map((r) => r.platform))].join(', ');
      return `<div class="group-title">${esc(k)} <span class="muted">${g.length} Ausgaben · ${plats}</span></div>${g.map(discRow).join('')}`;
    }).join('');
  } else {
    el.innerHTML = LIST_HEAD + list.slice(0, state.discLimit).map(discRow).join('') +
      (list.length > state.discLimit ? `<button class="btn more" id="disc-more">Weitere ${list.length - state.discLimit} anzeigen</button>` : '');
    $('#disc-more')?.addEventListener('click', () => { state.discLimit += 400; renderDiscs(); });
  }
}

async function toggleColl(id, status) {
  const c = collOf(id);
  try {
    if (c?.status === status) {
      await api('DELETE', 'api/collection/' + encodeURIComponent(id));
      state.coll.delete(id);
      toast(status === 'owned' ? 'Aus der Sammlung entfernt' : 'Von der Wunschliste entfernt');
    } else {
      const saved = await api('PUT', 'api/collection/' + encodeURIComponent(id), { ...(c || {}), status });
      state.coll.set(id, saved);
      toast(status === 'owned' ? 'Zur Sammlung hinzugefügt' : 'Auf die Wunschliste gesetzt');
    }
  } catch (e) { toast(e.message, true); }
  renderAll(true);
}

// ---------------------------------------------------------------- songs
function filterSongs() {
  const s = state.s;
  const a = norm(s.artist).trim(), t = norm(s.title).trim();
  const relOk = (r) => (!s.platform.length || s.platform.includes(r.platform)) && (!s.region.length || s.region.includes(r.region)) && (!s.country.length || s.country.includes(r.country));
  const out = [];
  for (const song of state.songs.values()) {
    if (a && !song._a.includes(a)) continue;
    if (t && !song._t.includes(t)) continue;
    if (s.fav === 'only' && !isFav(song.id)) continue;
    if (s.fav === 'none' && isFav(song.id)) continue;
    const discs = (state.songDiscs.get(song.id) || []).filter(relOk);
    if (!discs.length) continue;
    if (discs.length < s.min) continue;
    const owned = discs.some((r) => collOf(r.id)?.status === 'owned');
    const wish = discs.some((r) => collOf(r.id)?.status === 'wishlist');
    if (s.coll === 'owned' && !owned) continue;
    if (s.coll === 'wishlist' && !wish) continue;
    if (s.coll === 'missing' && owned) continue;
    out.push({ song, discs, owned });
  }
  const cmp = {
    artist: (x, y) => x.song.artist.localeCompare(y.song.artist, 'de') || x.song.title.localeCompare(y.song.title, 'de'),
    title: (x, y) => x.song.title.localeCompare(y.song.title, 'de') || x.song.artist.localeCompare(y.song.artist, 'de'),
    discs: (x, y) => y.discs.length - x.discs.length || x.song.artist.localeCompare(y.song.artist, 'de'),
  }[s.sort];
  return out.sort(cmp);
}

function renderSongs() {
  const list = filterSongs();
  const owned = list.filter((x) => x.owned).length;
  $('#s-count').innerHTML = `<b>${list.length}</b> von ${state.songs.size} Songs · ${owned} in deiner Sammlung`;
  const el = $('#song-list');
  if (!list.length) { el.innerHTML = '<div class="empty">Keine Songs gefunden.</div>'; return; }
  el.innerHTML = list.slice(0, state.songLimit).map(songRow).join('') +
    (list.length > state.songLimit ? `<button class="btn more" id="song-more">Weitere ${Math.min(PAGE, list.length - state.songLimit)} von ${list.length - state.songLimit} anzeigen</button>` : '');
  $('#song-more')?.addEventListener('click', () => { state.songLimit += PAGE; renderSongs(); });
}
function songRow({ song, discs, owned }) {
  return `
    <div class="srow ${owned ? 'owned' : ''} ${isFav(song.id) ? 'fav' : ''}" data-song="${song.id}">
      <div class="a">${esc(song.artist)}</div>
      <div class="t">${esc(song.title)}</div>
      <div class="discchips">${discs.length ? discs.slice(0, 8).map((r) => `<span class="dchip ${collOf(r.id)?.status === 'owned' ? 'owned' : ''}" title="${esc(r.title)} (${esc(countryName(r.country))})">${r.platform} · ${esc(shortTitle(r))} · ${r.country}</span>`).join('') : '<span class="muted small">auf keiner Disc</span>'}${discs.length > 8 ? `<span class="dchip">+${discs.length - 8}</span>` : ''}</div>
      <div class="favcol">${prevBtn(song.id)}${favBtn(song.id)}</div>
    </div>`;
}

async function toggleFav(id) {
  const on = !isFav(id);
  try {
    await api(on ? 'PUT' : 'DELETE', 'api/favorites/' + id);
    on ? state.fav.add(id) : state.fav.delete(id);
    toast(on ? 'Zu den Favoriten hinzugefügt' : 'Aus den Favoriten entfernt');
  } catch (e) { toast(e.message, true); return; }
  // alle sichtbaren Herz-Knöpfe und Markierungen dieses Songs aktualisieren
  for (const b of $$(`[data-fav="${id}"]`)) b.outerHTML = b.classList.contains('btn') ? favBigBtn(id) : favBtn(id);
  $$(`.srow[data-song="${id}"], #tracks li[data-song="${id}"]`).forEach((el) => el.classList.toggle('fav', on));
  const y = window.scrollY;
  buildFilterUi(); renderSongs(); renderFavorites(); renderTopStats();
  window.scrollTo(0, y);
}
const favBigBtn = (id) => `<button class="btn ${isFav(id) ? 'on-fav' : ''}" type="button" data-fav="${id}">${isFav(id) ? '♥ Favorit' : '♡ Zu den Favoriten'}</button>`;

// ---------------------------------------------------------------- favorites view
const favMatch = (song, q) => !q || (song._a + ' ' + song._t).includes(q) || (song._a + ' - ' + song._t).includes(q);
function renderFavorites() {
  const el = $('#favorites-view');
  const q = norm(state.favQ).trim();
  const all = [...state.fav].map((id) => state.songs.get(id)).filter(Boolean)
    .sort((a, b) => a.artist.localeCompare(b.artist, 'de') || a.title.localeCompare(b.title, 'de'));
  const items = all.map((song) => {
    const discs = (state.songDiscs.get(song.id) || []).slice().sort((a, b) => a.platform.localeCompare(b.platform) || a.title.localeCompare(b.title, 'de'));
    return { song, discs, owned: discs.some((r) => isOwned(r.id)) };
  });
  const missing = items.filter((x) => !x.owned);
  $('#fav-tab-n').textContent = all.length ? all.length : '';
  if (!all.length) {
    el.innerHTML = '<div class="empty">Noch keine Favoriten. Markiere Songs mit ♡ in der Song-Liste, in der Titelliste einer Disc oder in der Song-Ansicht.</div>';
    return;
  }
  // Discs, die ich nicht besitze, nach Anzahl fehlender Favoriten
  const gain = new Map();
  for (const x of missing) for (const r of x.discs) if (!isOwned(r.id)) gain.set(r, (gain.get(r) || 0) + 1);
  const best = [...gain.entries()].sort((a, b) => b[1] - a[1] || a[0].title.localeCompare(b[0].title, 'de')).slice(0, 8);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const list = items.filter(({ song }) => favMatch(song, q));
  el.innerHTML = `
    <div class="cards">
      <div class="card"><h3>Favoriten</h3><div class="stat">${all.length} <small>Songs</small></div></div>
      <div class="card"><h3>In meiner Sammlung</h3><div class="stat">${all.length - missing.length} <small>von ${all.length}</small></div><div class="bar"><i style="width:${pct(all.length - missing.length, all.length)}%"></i></div></div>
      ${best.length ? `<div class="card wide-card"><h3>Diese Discs bringen dir die meisten fehlenden Favoriten</h3>
        <div class="disc-links">${best.map(([r, n]) => `<div class="disc-link ${collOf(r.id)?.status || ''}" data-id="${esc(r.id)}"><span class="badge ${r.platform}">${r.platform}</span><span class="badge cc">${esc(r.country)}</span><span>${esc(r.title)}</span>${collOf(r.id)?.status === 'wishlist' ? '<span class="badge wish">★ Wunsch</span>' : ''}<b class="plus" style="margin-left:auto">+${n}</b></div>`).join('')}</div></div>` : ''}
    </div>
    <div class="toolbar">
      <input type="search" id="fav-q" placeholder="Favoriten durchsuchen …" value="${esc(state.favQ)}" style="max-width:320px">
      <div class="count"><b>${list.length}</b> von ${all.length} Favoriten · ${missing.length} fehlen dir noch</div>
      <div class="spacer"></div>
      <button class="btn small" id="go-fav-songs">In Song-Liste filtern</button>
    </div>
    <div class="list">${list.map(songRow).join('') || '<div class="empty">Keine Favoriten für diese Suche.</div>'}</div>`;
  const inp = $('#fav-q');
  inp.oninput = () => {
    state.favQ = inp.value; const pos = inp.selectionStart;
    renderFavorites();
    const n = $('#fav-q'); n.focus(); n.setSelectionRange(pos, pos);
  };
  $$('.disc-link', el).forEach((d) => d.addEventListener('click', () => showRelease(d.dataset.id)));
  $('#go-fav-songs').onclick = () => { state.s.fav = 'only'; savePrefs(); buildFilterUi(); renderSongs(); switchTab('songs'); };
}

// Reihenfolge der Titelliste einer Disc (wie in der Disc-Ansicht) und der Discs (alphabetisch)
const trackOrder = (r) => r.songs.map((sid) => state.songs.get(sid)).filter(Boolean).sort((a, b) => a.artist.localeCompare(b.artist, 'de') || a.title.localeCompare(b.title, 'de'));
const discAlpha = (a, b) => a.title.localeCompare(b.title, 'de') || a.platform.localeCompare(b.platform) || a.country.localeCompare(b.country);
const shortTitle = (r) => r.title.replace(/^SingStar:?\s*/i, '') || 'SingStar';

// ---------------------------------------------------------------- drawer: release
function openDrawer(html, wide = false) {
  $('#drawer-body').innerHTML = html;
  $('#drawer').classList.toggle('wide', !!wide);
  $('#drawer').classList.toggle('xwide', wide === 'x');
  $('#drawer').classList.add('open'); $('#drawer').setAttribute('aria-hidden', 'false');
  $('#drawer-backdrop').hidden = false;
  $('#drawer').scrollTop = 0;
}
function closeDrawer() {
  $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true');
  $('#drawer-backdrop').hidden = true;
}

function showRelease(id) {
  const r = state.releases.find((x) => x.id === id);
  if (!r) return;
  const c = collOf(id) || {};
  const songs = trackOrder(r);
  const siblings = state.releases.filter((x) => x.game === r.game && x.id !== r.id);
  const variantOpts = r.variants.flatMap((v) => v.serials.length ? [v.serials[0]] : []);
  const haveVia = isOwned(r.id) ? 0 : songs.filter((s) => ownedVia(s.id, [r.id]).length).length;
  openDrawer(`
    <div class="rel-head">
    <div class="rel-cover">
      <a href="${coverUrl(r.id)}" target="_blank" rel="noopener" title="Cover groß anzeigen">${coverImg(r)}</a>
      <div class="cover-actions">
        <label class="link">Cover hochladen<input type="file" id="cover-file" accept="image/jpeg,image/png,image/webp,image/gif" hidden></label>
        <button class="link" id="cover-reset" type="button" title="Eigenes Cover entfernen und automatisch neu suchen">neu suchen</button>
      </div>
    </div>
    <div class="rel-info">
    <div class="badges">
      <span class="badge ${r.platform}">${r.platform}</span>
      <span class="badge reg ${esc(r.region)}">${esc(r.region)}</span>
      <span class="badge cc">${esc(r.country)}</span>
      <span class="badge status-${r.tracklist_status}">${STATUS_LABEL[r.tracklist_status]}</span>
      ${isOwned(r.id) ? '<span class="badge own">✓ In meiner Sammlung</span>' : collOf(r.id)?.status === 'wishlist' ? '<span class="badge wish">★ Wunschliste</span>' : ''}
      ${r.custom ? '<span class="badge custom">selbst bearbeitet</span>' : ''}
    </div>
    <h2>${esc(r.title)}</h2>
    <dl class="kv">
      <dt>Spiel / Reihe</dt><dd>${esc(r.game)}</dd>
      <dt>Ausgabe</dt><dd>${esc(countryName(r.country))}</dd>
      <dt>Region</dt><dd>${esc(r.region)}${r.platform === 'PS2' ? (r.region === 'PAL' ? ' – läuft auf PAL-PS2 (EU/AU)' : r.region === 'NTSC-U/C' ? ' – läuft auf US-PS2' : ' – läuft auf asiatischen/japanischen PS2') : ' – regionsfrei'}</dd>
      <dt>Erscheinungsjahr</dt><dd>${r.year || 'unbekannt'}</dd>
      <dt>Menüsprachen</dt><dd>${r.languages.length ? esc(r.languages.join(', ')) : 'unbekannt'}</dd>
      <dt>Seriennummern</dt><dd>${r.serials.length ? esc(r.serials.join(', ')) : 'unbekannt'}</dd>
    </dl>
    </div>
    </div>

    <h3>Meine Sammlung</h3>
    <div class="collbox" id="collbox">
      <div class="grid">
        <div class="full"><div class="seg" id="coll-seg">
          <button type="button" data-v="" class="${!c.status ? 'on' : ''}">Nicht in Sammlung</button>
          <button type="button" data-v="owned" class="${c.status === 'owned' ? 'on' : ''}">Besitze ich</button>
          <button type="button" data-v="wishlist" class="${c.status === 'wishlist' ? 'on' : ''}">Wunschliste</button>
        </div></div>
        <label><span>Zustand</span><select id="c-cond">${CONDITIONS.map((x) => `<option${x === (c.condition || '') ? ' selected' : ''} value="${esc(x)}">${esc(x || '–')}</option>`).join('')}</select></label>
        <label><span>Anzahl</span><input type="number" id="c-qty" min="1" max="99" value="${c.quantity || 1}"></label>
        <label class="full"><span>Meine Variante (Seriennummer)</span>
          <input id="c-var" list="c-var-list" value="${esc(c.variant || '')}" placeholder="z. B. ${esc(variantOpts[0] || 'SCES-…')}">
          <datalist id="c-var-list">${variantOpts.map((v) => `<option value="${esc(v)}">`).join('')}</datalist></label>
        <label class="full"><span>Notizen</span><textarea id="c-notes" rows="2" placeholder="z. B. mit Mikrofonen, Hülle beschädigt …">${esc(c.notes || '')}</textarea></label>
        <div class="full"><button class="btn primary small" id="c-save" type="button">Speichern</button></div>
      </div>
    </div>

    ${r.variants.length ? `<h3>Disc-Varianten (${r.variants.length})</h3>
    <table class="t"><thead><tr><th>Seriennummer(n)</th><th>Edition</th><th>Version</th><th>Region (Quelle)</th><th></th></tr></thead><tbody>
      ${r.variants.map((v) => `<tr><td class="mono">${esc(v.serials.join(', ') || '–')}</td><td>${esc(v.edition)}</td><td>${esc(v.version)}</td><td>${esc(v.region_label)}</td>
      <td>${v.redump_url ? `<a href="${esc(v.redump_url)}" target="_blank" rel="noopener">redump</a>` : ''}</td></tr>`).join('')}
    </tbody></table>` : ''}

    <h3>Titelliste (${songs.length || 'unbekannt'})</h3>
    ${songs.length && !isOwned(r.id) && haveVia ? `<p class="havebox"><b>${haveVia}</b> von ${songs.length} Songs hast du schon über andere Discs deiner Sammlung (↪) · <b>${songs.length - haveVia}</b> wären neu für dich.</p>` : ''}
    ${songs.length ? `<input type="search" id="track-filter" placeholder="In der Titelliste suchen …" style="margin-bottom:8px">
      <ol class="tracks" id="tracks" data-rid="${esc(r.id)}">${songs.map((s) => { const via = isOwned(r.id) ? [] : ownedVia(s.id, [r.id]); return `<li data-song="${s.id}" data-k="${esc(norm(s.artist + ' ' + s.title))}" class="${via.length ? 'have' : ''} ${isFav(s.id) ? 'fav' : ''}">${favBtn(s.id)}${prevBtn(s.id)}<span class="a">${esc(s.artist)}</span> – ${esc(s.title)} ${viaBadge(via)}</li>`; }).join('')}</ol>`
      : '<p class="muted">Für diese Disc ist keine Titelliste bekannt. Du kannst sie über „Bearbeiten“ ergänzen.</p>'}

    ${r.notes.length ? `<h3>Hinweise</h3><ul class="notes">${r.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}

    ${siblings.length ? `<h3>Andere Ausgaben von „${esc(r.game)}“ – Vergleich</h3>
      <p class="muted" style="margin-top:-4px">Länderausgaben unterscheiden sich oft in einigen Songs. Aufklappen zeigt die Unterschiede zu dieser Disc.</p>
      <div class="disc-links">${siblings.map((x) => compareBlock(r, x)).join('')}</div>` : ''}

    <h3>Quellen</h3>
    <ul class="notes">${r.sources.map((s) => `<li>${s.url ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : esc(s.name)}</li>`).join('') || '<li>–</li>'}</ul>

    <div class="btn-row" style="margin-top:22px">
      <button class="btn" id="r-edit" type="button">Bearbeiten</button>
      <button class="btn" id="r-copy" type="button">Als neue Ausgabe kopieren</button>
      <button class="btn" id="r-sel" type="button">${state.sel.includes(r.id) ? 'Aus Vergleich entfernen' : 'Zum Vergleich hinzufügen'}</button>
      <button class="btn danger" id="r-del" type="button">Löschen</button>
    </div>
  `);

  let status = c.status || '';
  $('#coll-seg').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    status = b.dataset.v;
    $$('#coll-seg button').forEach((x) => x.classList.toggle('on', x === b));
  };
  $('#c-save').onclick = async () => {
    try {
      if (!status) {
        await api('DELETE', 'api/collection/' + encodeURIComponent(id)); state.coll.delete(id);
      } else {
        const saved = await api('PUT', 'api/collection/' + encodeURIComponent(id), {
          status, condition: $('#c-cond').value, quantity: $('#c-qty').value, variant: $('#c-var').value, notes: $('#c-notes').value,
        });
        state.coll.set(id, saved);
      }
      toast('Gespeichert'); renderAll(true);
    } catch (e) { toast(e.message, true); }
  };
  $('#track-filter')?.addEventListener('input', (e) => {
    const q = norm(e.target.value).trim();
    $$('#tracks li').forEach((li) => { li.hidden = q && !li.dataset.k.includes(q); });
  });
  $('#tracks')?.addEventListener('click', (e) => {
    if (e.target.closest('[data-fav], [data-prev]')) return; // heart and ▶ are handled globally, not the song view
    const li = e.target.closest('li'); if (li) showSong(+li.dataset.song);
  });
  $$('.disc-link', $('#drawer-body')).forEach((el) => el.addEventListener('click', () => showRelease(el.dataset.id)));
  $$('.cmp li[data-song]', $('#drawer-body')).forEach((el) => el.addEventListener('click', () => showSong(+el.dataset.song)));
  $$('.open-disc', $('#drawer-body')).forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); showRelease(el.dataset.open); }));
  $('#r-edit').onclick = () => editRelease(r);
  $('#cover-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    if (f.size > 5 * 1024 * 1024) { toast('Bild ist größer als 5 MB', true); return; }
    try {
      const res = await fetch(`api/cover/${encodeURIComponent(r.id)}`, { method: 'PUT', body: f, headers: { 'Content-Type': f.type || 'application/octet-stream' } });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.statusText);
      state.coverBust[r.id] = Date.now(); toast('Cover gespeichert'); showRelease(r.id);
    } catch (err) { toast('Upload fehlgeschlagen: ' + err.message, true); }
  };
  $('#cover-reset').onclick = async () => {
    try { await api('DELETE', `api/cover/${encodeURIComponent(r.id)}`); state.coverBust[r.id] = Date.now(); toast('Cover wird neu gesucht'); showRelease(r.id); } catch (err) { toast(err.message, true); }
  };
  $('#r-sel').onclick = () => { toggleSel(r.id); $('#r-sel').textContent = state.sel.includes(r.id) ? 'Aus Vergleich entfernen' : 'Zum Vergleich hinzufügen'; };
  $('#r-copy').onclick = () => editRelease({ ...r, id: null, title: r.title, serials: [], variants: [], custom: 1 }, true);
  $('#r-del').onclick = async () => {
    if (!confirm(`„${r.title}“ (${r.platform}, ${countryName(r.country)}) wirklich löschen? Katalog-Discs kommen beim nächsten Neu-Einlesen des Katalogs zurück.`)) return;
    try { await api('DELETE', 'api/releases/' + encodeURIComponent(r.id)); closeDrawer(); toast('Gelöscht'); await load(); } catch (e) { toast(e.message, true); }
  };
}

function compareBlock(r, x) {
  const head = `<span class="badge ${x.platform}">${x.platform}</span><span class="badge cc">${esc(x.country)}</span><span>${esc(x.title)}</span>`;
  const link = `<a class="link open-disc" data-open="${esc(x.id)}">öffnen</a>`;
  if (!r.songs.length || !x.songs.length) {
    return `<div class="cmp"><div class="cmp-head ${collOf(x.id)?.status === 'owned' ? 'owned' : ''}">${head}<span class="muted" style="margin-left:auto">${x.songs.length ? x.songs.length + ' Songs' : 'Titelliste unbekannt'}</span>${link}</div></div>`;
  }
  const a = new Set(r.songs), b = new Set(x.songs);
  const onlyHere = r.songs.filter((id) => !b.has(id)), onlyThere = x.songs.filter((id) => !a.has(id));
  const shared = r.songs.length - onlyHere.length;
  const li = (id) => { const s = state.songs.get(id); return s ? `<li data-song="${id}"><span class="a">${esc(s.artist)}</span> – ${esc(s.title)}</li>` : ''; };
  const same = !onlyHere.length && !onlyThere.length;
  return `<details class="cmp"><summary class="cmp-head ${collOf(x.id)?.status === 'owned' ? 'owned' : ''}">${head}
      <span class="muted" style="margin-left:auto">${same ? 'identische Titelliste' : `${shared} gemeinsam · <span class="plus">+${onlyThere.length}</span> / <span class="minus">−${onlyHere.length}</span>`}</span>${link}</summary>
    ${same ? '' : `<div class="cmp-body">
      <div><b>Nur auf dieser Disc (${onlyHere.length})</b><ol class="tracks">${onlyHere.map(li).join('') || '<li class="muted">–</li>'}</ol></div>
      <div><b>Nur auf ${esc(x.country)}-Ausgabe (${onlyThere.length})</b><ol class="tracks">${onlyThere.map(li).join('') || '<li class="muted">–</li>'}</ol></div>
    </div>`}</details>`;
}

// ---------------------------------------------------------------- disc comparison (Strg+Klick)
function toggleSel(id) {
  const i = state.sel.indexOf(id);
  if (i >= 0) state.sel.splice(i, 1);
  else if (state.sel.length >= MAX_SEL) { toast(`Maximal ${MAX_SEL} Discs gleichzeitig vergleichbar`, true); return; }
  else state.sel.push(id);
  updateSel();
}

function updateSel() {
  state.sel = state.sel.filter((id) => state.releases.some((r) => r.id === id));
  $$('.row[data-id]').forEach((el) => {
    const i = state.sel.indexOf(el.dataset.id);
    el.classList.toggle('selected', i >= 0);
    if (i >= 0) el.dataset.letter = LETTERS[i]; else delete el.dataset.letter;
  });
  const bar = $('#selbar');
  document.body.classList.toggle('has-sel', state.sel.length > 0);
  if (!state.sel.length) { bar.hidden = true; return; }
  const discs = state.sel.map((id) => state.releases.find((r) => r.id === id));
  bar.innerHTML = `${discs.map((r, i) => `
      <span class="selchip L${i} ${isOwned(r.id) ? 'owned' : ''}" data-sel="open" data-id="${esc(r.id)}" title="${esc(r.title)} öffnen">
        <b class="letter">${LETTERS[i]}</b><span class="badge ${r.platform}">${r.platform}</span><span class="badge cc">${esc(r.country)}</span>
        <span class="selt">${esc(r.title)}</span>${isOwned(r.id) ? '<span class="own-dot" title="In meiner Sammlung">✓</span>' : ''}<button class="x" data-sel="drop" data-id="${esc(r.id)}" title="Entfernen">×</button>
      </span>`).join('')}
    ${discs.length < 2 ? '<span class="muted selhint">Strg/⌘ + Klick auf eine weitere Disc</span>' : '<button class="btn primary small" data-sel="compare">Songs vergleichen</button>'}
    <button class="btn ghost small" data-sel="clear">Auswahl aufheben</button>
    <button class="selclose" type="button" data-sel="clear" title="Schließen" aria-label="Vergleichsauswahl schließen">×</button>`;
  bar.hidden = false;
}

function showCompare() {
  const discs = state.sel.map((id) => state.releases.find((r) => r.id === id)).filter(Boolean);
  if (discs.length < 2) { toast('Mindestens 2 Discs auswählen (Strg/⌘ + Klick)', true); return; }
  const n = discs.length, full = (1 << n) - 1;
  const masks = new Map(); // song id -> bitmask
  discs.forEach((r, i) => r.songs.forEach((id) => masks.set(id, (masks.get(id) || 0) | (1 << i))));
  const counts = new Map();
  for (const m of masks.values()) counts.set(m, (counts.get(m) || 0) + 1);
  const diff = masks.size - (counts.get(full) || 0);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const unknown = discs.filter((r) => !r.songs.length);

  const cmpIds = discs.map((r) => r.id);
  const ownedMask = discs.reduce((m, r, i) => (isOwned(r.id) ? m | (1 << i) : m), 0);
  // Verfügbarkeit pro Song: 'direct' = auf einer Disc im Vergleich, die ich besitze; 'via' = über eine andere Disc der Sammlung
  const avail = new Map();
  for (const [id, m] of masks) {
    if (m & ownedMask) avail.set(id, { kind: 'direct' });
    else { const via = ownedVia(id, cmpIds); avail.set(id, via.length ? { kind: 'via', via } : { kind: 'none' }); }
  }
  const newFor = (r) => r.songs.filter((id) => avail.get(id)?.kind === 'none').length;
  const heads = discs.map((r, i) => {
    const excl = counts.get(1 << i) || 0;
    const own = isOwned(r.id);
    return `<div class="cmp-card L${i} ${own ? 'owned' : ''}">${coverImg(r, 'cover mini')}
      ${own ? '<div class="own-flag">✓ In meiner Sammlung</div>' : collOf(r.id)?.status === 'wishlist' ? '<div class="own-flag wish">★ Wunschliste</div>' : ''}
      <div class="cmp-card-top"><b class="letter">${LETTERS[i]}</b><span class="badge ${r.platform}">${r.platform}</span><span class="badge cc">${esc(r.country)}</span><span class="badge reg ${esc(r.region)}">${esc(r.region)}</span>${r.year ? `<span class="muted">${r.year}</span>` : ''}</div>
      <a class="link cmp-title" data-open="${esc(r.id)}">${esc(r.title)}</a>
      <div class="muted small">${esc(countryName(r.country))}</div>
      <div class="cmp-nums">${r.songs.length ? `<b>${r.songs.length}</b> Songs · <b>${excl}</b> nur hier` : '<span class="minus">Titelliste unbekannt</span>'}${r.tracklist_status === 'inferred' ? ' <span class="badge status-inferred">abgeleitet</span>' : ''}</div>
      ${!own && r.songs.length ? `<div class="cmp-nums">${newFor(r) ? `<b class="plus">${newFor(r)}</b> neu für deine Sammlung` : '<span class="muted">Alle Songs hast du schon</span>'}</div>` : ''}
    </div>`;
  }).join('');

  const pairs = [];
  if (n >= 3) for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (!discs[i].songs.length || !discs[j].songs.length) continue; // ohne Titelliste nicht aussagekräftig
    const a = new Set(discs[i].songs), shared = discs[j].songs.filter((id) => a.has(id)).length;
    pairs.push(`<span><b>${LETTERS[i]}</b> ∩ <b>${LETTERS[j]}</b>: ${shared}</span>`);
  }
  // Eine Spalte pro Disc, eine Zeile pro Song; gemeinsame Songs stehen in derselben Zeile.
  // Reihenfolge wie auf den Discs: Titelliste von A, die Songs der weiteren Discs werden
  // jeweils hinter ihrem Vorgänger auf derselben Disc eingefügt.
  const order = [];
  const pos = new Map(); // song id -> index in order
  for (const r of discs) {
    let last = -1;
    for (const id of r.songs) {
      if (pos.has(id)) { last = pos.get(id); continue; }
      order.splice(last + 1, 0, id);
      last += 1;
      order.forEach((sid, k) => pos.set(sid, k));
    }
  }
  const rows = order.map((id) => ({ s: state.songs.get(id), m: masks.get(id) })).filter((x) => x.s);
  openDrawer(`
    <h2>Vergleich: ${n} Discs</h2>
    <div class="cmp-cards" style="--n:${n}">${heads}</div>
    ${unknown.length ? `<p class="warnbox">Für ${unknown.map((r) => `<b>${LETTERS[discs.indexOf(r)]}</b>`).join(', ')} ist keine Titelliste bekannt – der Vergleich ist dadurch unvollständig.</p>` : ''}
    <div class="cmp-summary">
      <span><b>${counts.get(full) || 0}</b> ${n === 2 ? 'gemeinsam' : 'auf allen'} · <b>${diff}</b> unterschiedlich · <b>${masks.size}</b> Songs insgesamt</span>
      ${n === 2 && discs.every((r) => r.songs.length) ? `<span class="muted">Übereinstimmung ${pct(counts.get(full) || 0, masks.size)} %</span>` : ''}
      ${pairs.length ? `<span class="muted">${pairs.join(' · ')}</span>` : ''}
    </div>
    <div class="cmp-tools">
      <input type="search" id="cmp-q" placeholder="Songs filtern: Interpret oder Titel …" value="${esc(state.cmpQ)}">
      <label class="inline"><input type="checkbox" id="cmp-diff" ${state.cmpDiffOnly ? 'checked' : ''}> Nur Unterschiede</label>
      <label class="inline"><input type="checkbox" id="cmp-missing" ${state.cmpMissing ? 'checked' : ''}> Nur Songs, die mir fehlen</label>
      <span class="muted" id="cmp-count"></span>
    </div>
    <p class="legend muted small"><span class="badge own">✓ Besitz</span> Disc in deiner Sammlung · <span class="via">↪</span> Song hast du schon über eine andere Disc deiner Sammlung</p>
    <table class="t cmp-grid n${n}"><thead><tr>${discs.map((r, i) => `<th class="L${i} ${isOwned(r.id) ? 'owned' : ''}"><b class="letter">${LETTERS[i]}</b> <span class="badge ${r.platform}">${r.platform}</span> <span class="badge cc">${esc(r.country)}</span> ${isOwned(r.id) ? '<span class="badge own">✓ Besitz</span>' : `<span class="muted">${r.songs.length} Songs</span>`}</th>`).join('')}</tr></thead><tbody id="cmp-rows"></tbody></table>
  `, n >= 4 ? 'x' : true);

  const cell = (x) => `<span class="st">${esc(x.title)}</span><span class="sa">${esc(x.artist)}</span>`;
  const renderRows = () => {
    const q = norm(state.cmpQ);
    const list = rows.filter((x) => (!state.cmpDiffOnly || x.m !== full) && (!state.cmpMissing || avail.get(x.s.id).kind === 'none') && (!q || (x.s._a + ' ' + x.s._t).includes(q)));
    // Markierung in der Zelle einer Disc, die ich nicht besitze: ↪ = über eine andere Disc meiner Sammlung verfügbar
    // (gemeinsame Songs mit einer Disc im Besitz sind schon an der grünen Spalte in derselben Zeile erkennbar)
    const mark = (x, r) => {
      if (isOwned(r.id)) return '';
      const a = avail.get(x.s.id);
      if (a.kind === 'via') return viaBadge(a.via);
      return '';
    };
    $('#cmp-rows').innerHTML = list.map((x) => `<tr data-song="${x.s.id}" class="${x.m === full ? 'shared' : 'diff'} have-${avail.get(x.s.id).kind}">${discs.map((r, i) => (x.m & (1 << i) ? `<td class="L${i} ${isOwned(r.id) ? 'owned' : ''}">${cell(x.s)}${mark(x, r)}</td>` : '<td class="gap"></td>')).join('')}</tr>`).join('')
      || `<tr><td colspan="${n}" class="muted">Keine Songs für diesen Filter.</td></tr>`;
    $('#cmp-count').textContent = `${list.length} von ${rows.length} Songs`;
  };
  renderRows();
  $('#cmp-q').oninput = (e) => { state.cmpQ = e.target.value; renderRows(); };
  $('#cmp-diff').onchange = (e) => { state.cmpDiffOnly = e.target.checked; renderRows(); };
  $('#cmp-missing').onchange = (e) => { state.cmpMissing = e.target.checked; renderRows(); };
  $('#cmp-rows').onclick = (e) => {
    const tr = e.target.closest('tr[data-song]'); if (!tr) return;
    showSong(+tr.dataset.song); addBackToCompare();
  };
  $$('.cmp-title', $('#drawer-body')).forEach((a) => a.addEventListener('click', () => { showRelease(a.dataset.open); addBackToCompare(); }));
}


function addBackToCompare() {
  $('#drawer-body').insertAdjacentHTML('afterbegin', '<button class="link back-cmp" type="button">← Zurück zum Vergleich</button>');
  $('.back-cmp', $('#drawer-body')).onclick = showCompare;
}

// ---------------------------------------------------------------- drawer: song
function showSong(id) {
  const s = state.songs.get(id);
  if (!s) return;
  const discs = (state.songDiscs.get(id) || []).slice().sort((a, b) => a.platform.localeCompare(b.platform) || a.title.localeCompare(b.title, 'de'));
  const owned = discs.filter((r) => collOf(r.id)?.status === 'owned');
  const others = [...state.songs.values()].filter((x) => x.id !== id && x._a === s._a).sort((a, b) => a.title.localeCompare(b.title, 'de'));
  openDrawer(`
    <div class="badges">${owned.length ? '<span class="badge status-known">In deiner Sammlung</span>' : '<span class="badge reg">Nicht in deiner Sammlung</span>'}</div>
    <div class="song-fav">${hasPrev(id) ? `<button class="btn" type="button" data-prev="${id}">▶ Vorschau</button> <button class="btn" type="button" data-prev="${id}" data-audio>♪ Nur Ton</button> ` : ''}${favBigBtn(id)}</div>
    <h2>${esc(s.title)}</h2>
    <p class="muted" style="font-size:16px;margin:0">${esc(s.artist)}</p>
    <h3>Enthalten auf ${discs.length} Disc${discs.length === 1 ? '' : 's'}</h3>
    <div class="disc-links">${discs.map((x) => `
      <div class="disc-link ${collOf(x.id)?.status === 'owned' ? 'owned' : ''}" data-id="${esc(x.id)}"><span class="badge ${x.platform}">${x.platform}</span><span class="badge cc">${esc(x.country)}</span><span>${esc(x.title)}</span><span class="badge reg ${esc(x.region)}" style="margin-left:auto">${esc(x.region)}</span></div>`).join('')}</div>
    ${others.length ? `<h3>Weitere Songs von ${esc(s.artist)}</h3><ol class="tracks">${others.map((o) => `<li data-song="${o.id}" class="${isFav(o.id) ? 'fav' : ''}">${esc(o.title)} <span class="muted">(${(state.songDiscs.get(o.id) || []).length} Discs)</span></li>`).join('')}</ol>` : ''}
    <div class="btn-row" style="margin-top:22px"><button class="btn" id="s-edit" type="button">Schreibweise korrigieren</button></div>
  `);
  $$('.disc-link', $('#drawer-body')).forEach((el) => el.addEventListener('click', () => showRelease(el.dataset.id)));
  $$('ol.tracks li', $('#drawer-body')).forEach((el) => el.addEventListener('click', () => showSong(+el.dataset.song)));
  $('#s-edit').onclick = () => editSong(s);
}

// ---------------------------------------------------------------- editors
function modal(html, onSubmit) {
  const dlg = $('#modal'), form = $('#modal-form');
  form.innerHTML = html;
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (e.submitter?.value === 'cancel') { dlg.close(); return; }
    try { await onSubmit(new FormData(form)); dlg.close(); } catch (err) { toast(err.message, true); }
  };
  dlg.showModal();
}

function editRelease(r, isCopy = false) {
  const isNew = !r || !r.id;
  r = r || { platform: 'PS2', title: 'SingStar ', game: '', country: 'DE', region: 'PAL', year: '', serials: [], languages: [], notes: [], songs: [] };
  const songsTxt = (r.songs || []).map((sid) => state.songs.get(sid)).filter(Boolean).map((s) => `${s.artist} - ${s.title}`).join('\n');
  const games = [...new Set(state.releases.map((x) => x.game))].sort((a, b) => a.localeCompare(b, 'de'));
  const ccs = Object.keys(state.countries).sort((a, b) => countryName(a).localeCompare(countryName(b), 'de'));
  modal(`
    <h2>${isNew ? (isCopy ? 'Neue Ausgabe (Kopie)' : 'Neue Disc') : 'Disc bearbeiten'}</h2>
    <div class="form-grid">
      <label><span>Plattform</span><select name="platform">${PLATFORMS.map((p) => `<option${p === r.platform ? ' selected' : ''}>${p}</option>`).join('')}</select></label>
      <label><span>Erscheinungsjahr</span><input name="year" type="number" min="2004" max="2030" value="${esc(r.year || '')}"></label>
      <label class="full"><span>Titel (wie auf der Disc)</span><input name="title" required value="${esc(r.title)}"></label>
      <label class="full"><span>Spiel / Reihe (zum Gruppieren von Länderausgaben)</span><input name="game" list="games-dl" value="${esc(r.game || '')}"><datalist id="games-dl">${games.map((g) => `<option value="${esc(g)}">`).join('')}</datalist></label>
      <label><span>Land / Ausgabe</span><select name="country" id="e-country">${ccs.map((cc) => `<option value="${cc}"${cc === r.country ? ' selected' : ''}>${esc(countryName(cc))} (${cc})</option>`).join('')}</select></label>
      <label><span>Region</span><select name="region" id="e-region">${REGIONS.map((p) => `<option${p === r.region ? ' selected' : ''}>${p}</option>`).join('')}</select></label>
      <label class="full"><span>Seriennummern (kommagetrennt)</span><input name="serials" value="${esc((r.serials || []).join(', '))}" placeholder="SCES-12345, SCES-12345/GER"></label>
      <label class="full"><span>Menüsprachen (kommagetrennt)</span><input name="languages" value="${esc((r.languages || []).join(', '))}" placeholder="Deutsch, Englisch"></label>
      <label class="full"><span>Titelliste – ein Song pro Zeile: <code>Interpret - Titel</code></span><textarea class="tracks" name="songs" placeholder="Queen - Bohemian Rhapsody">${esc(songsTxt)}</textarea></label>
      <label class="full"><span>Hinweise (eine pro Zeile)</span><textarea name="notes" rows="3">${esc((r.notes || []).join('\n'))}</textarea></label>
    </div>
    <div class="form-actions"><span class="muted" style="align-self:center">${isNew ? '' : 'Bearbeitete Discs werden beim Katalog-Update nicht überschrieben.'}</span>
      <div class="right"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn primary" value="save">Speichern</button></div></div>
  `, async (fd) => {
    const songs = [];
    const unparsed = [];
    for (const line of String(fd.get('songs')).split('\n').map((l) => l.trim()).filter(Boolean)) {
      const m = line.match(/^(.+?)\s+[-–—]\s+(.+)$/);
      if (m) songs.push({ artist: m[1].trim(), title: m[2].trim() }); else unparsed.push(line);
    }
    if (unparsed.length) throw new Error(`Zeile ohne „Interpret - Titel“: ${unparsed[0]}`);
    // reuse existing song ids when spelling matches
    const byKey = new Map([...state.songs.values()].map((s) => [s.artist + '\u0000' + s.title, s.id]));
    const payload = Object.fromEntries(['platform', 'year', 'title', 'game', 'country', 'region', 'serials', 'languages', 'notes'].map((k) => [k, fd.get(k)]));
    payload.songs = songs.map((s) => (byKey.has(s.artist + '\u0000' + s.title) ? { id: byKey.get(s.artist + '\u0000' + s.title) } : s));
    const out = isNew ? await api('POST', 'api/releases', payload) : await api('PUT', 'api/releases/' + encodeURIComponent(r.id), payload);
    toast('Disc gespeichert');
    await load();
    showRelease(out.id);
  });
  $('#e-country').onchange = (e) => { const reg = state.countries[e.target.value]?.region; if (reg) $('#e-region').value = reg; };
}

function editSong(s) {
  modal(`
    <h2>Song korrigieren</h2>
    <div class="form-grid">
      <label class="full"><span>Interpret</span><input name="artist" required value="${esc(s.artist)}"></label>
      <label class="full"><span>Titel</span><input name="title" required value="${esc(s.title)}"></label>
    </div>
    <div class="form-actions"><span></span><div class="right"><button class="btn" value="cancel" formnovalidate>Abbrechen</button><button class="btn primary" value="save">Speichern</button></div></div>
  `, async (fd) => {
    await api('PUT', 'api/songs/' + s.id, { artist: fd.get('artist'), title: fd.get('title') });
    toast('Song gespeichert'); await load(); showSong(s.id);
  });
}

// ---------------------------------------------------------------- collection view
function renderCollection() {
  const owned = state.releases.filter((r) => collOf(r.id)?.status === 'owned');
  const wish = state.releases.filter((r) => collOf(r.id)?.status === 'wishlist');
  const ownedSongs = new Set(owned.flatMap((r) => r.songs));
  const copies = owned.reduce((n, r) => n + (collOf(r.id)?.quantity || 1), 0);
  const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0);
  const platRows = PLATFORMS.map((p) => {
    const all = state.releases.filter((r) => r.platform === p);
    const o = all.filter((r) => collOf(r.id)?.status === 'owned').length;
    return `<div class="prow"><span class="badge ${p}" style="justify-self:start">${p}</span><div class="bar"><i style="width:${pct(o, all.length)}%"></i></div><span class="num">${o} / ${all.length}</span></div>`;
  }).join('');
  const byCountry = {};
  for (const r of owned) byCountry[r.country] = (byCountry[r.country] || 0) + 1;
  const missingGames = new Set(state.releases.map((r) => r.platform + '|' + r.game));
  for (const r of owned) missingGames.delete(r.platform + '|' + r.game);

  $('#collection-view').innerHTML = `
    <div class="cards">
      <div class="card"><h3>Discs im Besitz</h3><div class="stat">${owned.length} <small>Ausgaben · ${copies} Exemplare</small></div></div>
      <div class="card"><h3>Wunschliste</h3><div class="stat">${wish.length} <small>Discs</small></div></div>
      <div class="card"><h3>Verschiedene Songs</h3><div class="stat">${ownedSongs.size} <small>von ${state.songs.size}</small></div><div class="bar"><i style="width:${pct(ownedSongs.size, state.songs.size)}%"></i></div></div>
      <div class="card"><h3>Pro Plattform</h3>${platRows}</div>
    </div>
    ${owned.length ? `
      <div class="toolbar"><h2 style="margin:0;font-size:17px">Meine Discs</h2><div class="spacer"></div>
        <button class="btn small" id="go-owned-songs">Meine Songs anzeigen</button>
        <button class="btn small" id="go-owned-discs">In Disc-Liste filtern</button></div>
      <p class="muted">Nach Land: ${Object.entries(byCountry).sort((a, b) => b[1] - a[1]).map(([cc, n]) => `${esc(countryName(cc))} ${n}`).join(' · ')}</p>
      <div class="list">${LIST_HEAD}${sortDiscs(owned.slice()).map(discRow).join('')}</div>`
      : '<div class="empty">Noch keine Discs in der Sammlung. Markiere Discs in der Liste mit ✓ (besitze ich) oder ★ (Wunschliste).</div>'}
    ${wish.length ? `<h2 style="font-size:17px;margin-top:26px">Wunschliste</h2><div class="list">${LIST_HEAD}${sortDiscs(wish.slice()).map(discRow).join('')}</div>` : ''}
  `;
  $('#go-owned-songs')?.addEventListener('click', () => { Object.assign(state.s, { coll: 'owned' }); savePrefs(); buildFilterUi(); switchTab('songs'); });
  $('#go-owned-discs')?.addEventListener('click', () => { Object.assign(state.d, { coll: 'owned' }); savePrefs(); buildFilterUi(); switchTab('discs'); });
}

function renderTopStats() {
  const owned = [...state.coll.values()].filter((c) => c.status === 'owned').length;
  $('#topstats').innerHTML = `<b>${state.releases.length}</b> Discs · <b>${state.songs.size}</b> Songs · <b>${owned}</b> im Besitz · <b>${state.fav.size}</b> ♥`;
  const m = state.data.meta;
  $('#catalog-info').innerHTML = `Katalogstand: <b>${esc(m.catalog_generated || '–')}</b>, eingelesen am ${m.catalog_imported ? new Date(m.catalog_imported).toLocaleString('de-DE') : '–'}.<br>
    ${state.releases.filter((r) => r.tracklist_status !== 'unknown').length} von ${state.releases.length} Discs mit Titelliste.`;
}

function renderAll(keepScroll = false) {
  const y = window.scrollY;
  renderTopStats();
  renderDiscs();
  renderSongs();
  renderCollection();
  renderFavorites();
  if (keepScroll) window.scrollTo(0, y);
}

function switchTab(tab) {
  state.tab = tab;
  $$('.tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  $$('.tab').forEach((s) => s.classList.toggle('active', s.id === 'tab-' + tab));
  if (location.hash !== '#' + tab) history.replaceState(null, '', '#' + tab);
  window.scrollTo(0, 0);
}

// ---------------------------------------------------------------- preview player (only one clip plays at a time)
/*
 * Vorheriges/Nächstes Lied, jeweils nur Songs mit Vorschau. Die Reihenfolge hängt davon ab, wo das
 * Abspielen begann:
 *  - Disc-Titelliste, Discs-Tab, Sammlung: Titelliste der Disc, danach das 1. Lied der nächsten Disc
 *    (alphabetisch) aus dem Disc-Filter; die gestartete Disc ist immer dabei
 *  - Songs-Tab: die gefilterte Song-Liste in ihrer Sortierung
 *  - Favoriten-Tab: die Favoriten-Liste (mit Suchfeld)
 * Die Liste wird bei jedem Klick neu berechnet, ein geänderter Filter wirkt also sofort.
 */
// Disc, die im Player zu einem Song aus einer Liste angezeigt wird: eigene zuerst, sonst alphabetisch
const showDisc = (discs) => discs.slice().sort((a, b) => isOwned(b.id) - isOwned(a.id) || discAlpha(a, b))[0];
function previewQueue(ctx) {
  if (ctx.kind === 'songs' || ctx.kind === 'fav') {
    const q = norm(state.favQ).trim();
    const rows = ctx.kind === 'songs' ? filterSongs()
      : [...state.fav].map((id) => state.songs.get(id)).filter((s) => s && favMatch(s, q))
        .sort((a, b) => a.artist.localeCompare(b.artist, 'de') || a.title.localeCompare(b.title, 'de'))
        .map((song) => ({ song, discs: state.songDiscs.get(song.id) || [] }));
    return rows.filter((x) => hasPrev(x.song.id)).map((x) => ({ id: x.song.id, rid: showDisc(x.discs)?.id || null }));
  }
  const discs = filterDiscs();
  const start = ctx.rid && state.releases.find((r) => r.id === ctx.rid);
  if (start && !discs.includes(start)) discs.push(start);
  const q = [];
  for (const r of discs.slice().sort(discAlpha)) for (const s of trackOrder(r)) if (hasPrev(s.id)) q.push({ id: s.id, rid: r.id });
  return q;
}
function queuePos(q, id, rid) {
  const i = rid ? q.findIndex((x) => x.id === id && x.rid === rid) : -1;
  return i >= 0 ? i : q.findIndex((x) => x.id === id);
}
function stepPreview(dir) {
  const pv = state.pv;
  if (!pv) return;
  const q = previewQueue(pv.ctx), i = queuePos(q, pv.id, pv.rid), n = q[i + dir];
  if (i < 0 || !n) return;
  playPreview(n.id, pv.audio, { ...pv.ctx, rid: n.rid });
}

function playPreview(id, audioOnly = false, ctx = { kind: 'disc', rid: null }) {
  const s = state.songs.get(id), f = state.prev?.[id];
  if (!s || !f) return;
  const box = $('#preview');
  const q = previewQueue(ctx), i = queuePos(q, id, ctx.rid);
  const rid = i >= 0 ? q[i].rid : ctx.rid;
  const r = rid && state.releases.find((x) => x.id === rid);
  state.pv = { id, rid, audio: audioOnly, ctx };
  const navBtn = (dir, sym, label) => `<button class="ico pv-nav" type="button" data-pv-step="${dir}" title="${label}" ${i < 0 || !q[i + dir] ? 'disabled' : ''}>${sym}</button>`;
  // Nur Ton: dieselbe MP4 in einem <audio>-Element, das Bild wird nicht gezeigt
  const media = audioOnly
    ? `<audio src="api/preview/${f}.mp4" controls autoplay preload="none"></audio>`
    : `<video src="api/preview/${f}.mp4" controls autoplay playsinline preload="none"></video>`;
  box.innerHTML = `<div class="pv-box ${audioOnly ? 'pv-audio' : ''}" role="dialog" aria-label="${audioOnly ? 'Vorschau (nur Ton)' : 'Vorschau'}">
    <div class="pv-head"><div class="pv-title">${audioOnly ? '<span class="pv-note">♪</span>' : ''}<b>${esc(s.title)}</b><span class="muted"> · ${esc(s.artist)}</span>
      ${r ? `<div class="pv-disc muted">${esc(discLabel(r))}${i >= 0 ? ` · ${i + 1} von ${q.length}` : ''}</div>` : ''}</div>
    <div class="pv-actions">${navBtn(-1, '⏮\uFE0E', 'Vorheriges Lied')}${navBtn(1, '⏭\uFE0E', 'Nächstes Lied')}${favBtn(id)}<button class="ico" type="button" data-prev-close title="Schließen (Esc)">✕</button></div></div>
    ${media}</div>`;
  box.hidden = false;
}
function closePreview() {
  const box = $('#preview');
  box.querySelector('video, audio')?.pause();
  box.innerHTML = '';
  box.hidden = true;
  state.pv = null;
}

// ---------------------------------------------------------------- events
function bindGlobal() {
  $$('.tabs button').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
  document.addEventListener('click', (e) => {
    const fav = e.target.closest('[data-fav]');
    if (fav) { e.stopPropagation(); toggleFav(+fav.dataset.fav); return; }
    const pv = e.target.closest('[data-prev]');
    if (pv) {
      e.stopPropagation();
      const tracks = pv.closest('#tracks');
      const kind = tracks ? 'disc' : state.tab === 'songs' ? 'songs' : state.tab === 'favorites' ? 'fav' : 'disc';
      playPreview(+pv.dataset.prev, 'audio' in pv.dataset, { kind, rid: tracks?.dataset.rid || null });
      return;
    }
    const act = e.target.closest('[data-act]');
    const row = e.target.closest('.row');
    if (act && row) { e.stopPropagation(); toggleColl(row.dataset.id, act.dataset.act); return; }
    if (row && (e.ctrlKey || e.metaKey)) { e.preventDefault(); toggleSel(row.dataset.id); return; }
    if (row) { showRelease(row.dataset.id); return; }
    const srow = e.target.closest('.srow');
    if (srow) showSong(+srow.dataset.song);
  });
  $('#selbar').addEventListener('click', (e) => {
    const b = e.target.closest('[data-sel]');
    if (!b) return;
    if (b.dataset.sel === 'compare') showCompare();
    else if (b.dataset.sel === 'clear') { state.sel = []; updateSel(); }
    else if (b.dataset.sel === 'open') showRelease(b.dataset.id);
    else if (b.dataset.sel === 'drop') { e.stopPropagation(); toggleSel(b.dataset.id); }
  });
  $('#drawer-close').onclick = closeDrawer;
  $('#drawer-backdrop').onclick = closeDrawer;
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('#preview').hidden) { closePreview(); return; }
    if (!$('#modal').open) closeDrawer();
  });
  $('#preview').addEventListener('click', (e) => {
    if (e.target.id === 'preview' || e.target.closest('[data-prev-close]')) { closePreview(); return; }
    const st = e.target.closest('[data-pv-step]');
    if (st) stepPreview(+st.dataset.pvStep);
  });
  $('#btn-new-release').onclick = () => editRelease(null);
  $('#btn-reload').onclick = async () => {
    if (!confirm('Katalog aus data/catalog.json neu einlesen?')) return;
    try { const s = await api('POST', 'api/catalog/reload'); toast(`${s.releases} Discs aktualisiert, ${s.skipped} eigene behalten`); await load(); } catch (e) { toast(e.message, true); }
  };
  $('#import-file').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      const s = await api('POST', 'api/import', data);
      toast(`Backup eingespielt: ${s.collection} Sammlungseinträge, ${s.releases} eigene Discs`);
      await load();
    } catch (err) { toast('Import fehlgeschlagen: ' + err.message, true); }
    e.target.value = '';
  };
}

bindGlobal();
bindInputs();
const initial = location.hash.slice(1);
if (['discs', 'songs', 'favorites', 'collection', 'admin'].includes(initial)) switchTab(initial);
load().catch((e) => { document.body.insertAdjacentHTML('beforeend', `<div class="empty">Fehler beim Laden: ${esc(e.message)}</div>`); });
