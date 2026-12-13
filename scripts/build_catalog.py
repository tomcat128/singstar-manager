#!/usr/bin/env python3
"""Build data/catalog.json from public sources.

Sources (cached in scripts/.cache, downloaded on demand):
  * Wikipedia (en, de, es, it, fr, fi, pl, no) – track lists per game and country
  * redump.org – disc serials, regions, languages, editions (PS2/PS3)

Usage:  python3 scripts/build_catalog.py [--refresh]
"""
import datetime
import glob
import html
import json
import os
import re
import sys
import time
import unicodedata
import urllib.parse
import urllib.request

sys.path.insert(0, os.path.dirname(__file__))
from wikitable import clean, parse_tables, sections  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "scripts", ".cache")
OUT = os.path.join(ROOT, "data", "catalog.json")
UA = {"User-Agent": "singstar-catalog-builder/1.0 (open source catalog tool)"}
REFRESH = "--refresh" in sys.argv

# --------------------------------------------------------------------------
# Countries / regions
# --------------------------------------------------------------------------
COUNTRIES = {
    "UK": ("UK / Europa (englisch)", "PAL"),
    "IE": ("Irland", "PAL"),
    "AU": ("Australien / Neuseeland", "PAL"),
    "DE": ("Deutschland / Österreich / Schweiz", "PAL"),
    "FR": ("Frankreich", "PAL"),
    "ES": ("Spanien", "PAL"),
    "IT": ("Italien", "PAL"),
    "NL": ("Niederlande", "PAL"),
    "BE": ("Belgien", "PAL"),
    "PT": ("Portugal", "PAL"),
    "PL": ("Polen", "PAL"),
    "SE": ("Schweden", "PAL"),
    "NO": ("Norwegen", "PAL"),
    "DK": ("Dänemark", "PAL"),
    "FI": ("Finnland", "PAL"),
    "SCAN": ("Skandinavien", "PAL"),
    "HR": ("Kroatien", "PAL"),
    "RU": ("Russland", "PAL"),
    "TR": ("Türkei", "PAL"),
    "ZA": ("Südafrika", "PAL"),
    "US": ("USA / Kanada", "NTSC-U/C"),
    "ASIA": ("Asien", "NTSC-J/Asia"),
}

WIKI_COL = {"UK": ["UK"], "NA": ["US"], "US": ["US"], "DK/SE/NO/FI": ["SCAN"], "US/UK": ["US", "UK"]}

ARTIST_FIX = {
    "Pink": "P!nk", "Corrine Bailey Rae": "Corinne Bailey Rae",
    "Marvin Gaye & Tammi Tarrell": "Marvin Gaye & Tammi Terrell", "Marcela Moreno": "Marcela Morelo",
}
DISAMBIG = r"\s*\((banda|cantante|músico|grupo|singer|band|cantautor|cantautora|rapper|sängerin|sänger|musician|group|duo|zespół|muzyk|piosenkarka|piosenkarz|yhtye|laulaja|muusikko|gruppo|chanteur|chanteuse|groupe|musicien|artista|English band|American band|Australian band|singer-songwriter)\)$"

REDUMP_REGION = {
    "Europe": "UK", "Europe, Australia": "UK", "UK": "UK", "Australia": "AU", "USA": "US",
    "Germany": "DE", "France": "FR", "Spain": "ES", "Italy": "IT", "Netherlands": "NL",
    "Portugal": "PT", "Poland": "PL", "Sweden": "SE", "Norway": "NO", "Denmark": "DK",
    "Finland": "FI", "Scandinavia": "SCAN", "Croatia": "HR", "Russia": "RU",
    "South Africa": "ZA", "Ireland": "IE", "Asia": "ASIA",
}

LANG_DE = {
    "English": "Englisch", "German": "Deutsch", "French": "Französisch", "Spanish": "Spanisch",
    "Italian": "Italienisch", "Dutch": "Niederländisch", "Portuguese": "Portugiesisch",
    "Polish": "Polnisch", "Swedish": "Schwedisch", "Norwegian": "Norwegisch", "Danish": "Dänisch",
    "Finnish": "Finnisch", "Croatian": "Kroatisch", "Russian": "Russisch", "Turkish": "Türkisch",
    "Afrikaans": "Afrikaans",
}

# --------------------------------------------------------------------------
# Game grouping: local titles that are country editions of one base game.
# (platform, redump/local title) -> (game, country or None)
# Derived from serial number blocks (e.g. SCES-53178..53185 = SingStar Pop).
# --------------------------------------------------------------------------
ALIASES = {
    ("PS2", "SingStar The Dome"): ("SingStar Pop", "DE"),
    ("PS2", "SingStar Norske Hits"): ("SingStar Pop", "NO"),
    ("PS2", "SingStar Svenska Hits"): ("SingStar Pop", "SE"),
    ("PS2", "SingStar Radio 105"): ("SingStar Pop", "IT"),
    ("PS2", "SingStar NRJ Music Tour"): ("SingStar Party", "FR"),
    ("PS2", "SingStar Rocks! TMF"): ("SingStar Rocks!", "NL"),
    ("PS2", "SingStar Rocks! with RTE 2fm"): ("SingStar Rocks!", "IE"),
    ("PS2", "SingStar Legendat"): ("SingStar Legends", "FI"),
    ("PS2", "SingStar ESKA: Hity na Czasie"): ("SingStar Pop Hits", "PL"),
    ("PS2", "SingStar Pop Hits: 40 Principales"): ("SingStar Pop Hits", "ES"),
    ("PS2", "SingStar Party Hits"): ("SingStar Summer Party", "AU"),
    ("PS2", "SingStar Wakacyjna Impreza!"): ("SingStar Summer Party", "PL"),
    ("PS2", "SingStar Best of Disney"): ("SingStar Disney", "DE"),
    ("PS2", "SingStar Singalong with Disney"): ("SingStar Disney", None),
    ("PS2", "SingStar Canciones Disney"): ("SingStar Disney", "ES"),
    ("PS2", "SingStar Canções Disney"): ("SingStar Disney", "PT"),
    ("PS2", "SingStar e la Magia Disney"): ("SingStar Disney", "IT"),
    ("PS2", "SingStar Sjung med Disney"): ("SingStar Disney", "SE"),
    ("PS2", "SingStar Syng med Disney"): ("SingStar Disney", "DK"),
    ("PS2", "SingStar Zingt met Disney"): ("SingStar Disney", "NL"),
    ("PS2", "SingStar: Chansons Magiques de Disney"): ("SingStar Disney", "FR"),
    ("PS2", "SingStar Turkish Party"): ("SingStar Turkish Party", "TR"),
    ("PS2", "SingStar Fussballhits"): ("SingStar Fußballhits", "DE"),
    ("PS3", "SingStar Fussballhits"): ("SingStar Fußballhits", "DE"),
    ("PS3", "SingStar Pop 2009"): ("SingStar Pop Edition", "ES"),
    ("PS3", "SingStar Svenska Stjärnor"): ("SingStar Pop Edition", "SE"),
    ("PS3", "SingStar SuomiPop"): ("SingStar Pop Edition", "FI"),
    ("PS3", "SingStar A Tutto Pop"): ("SingStar Pop Edition", "IT"),
    ("PS3", "SingStar Hits 2"): ("SingStar Pop Edition", "FR"),
    ("PS3", "SingStar Hits"): ("SingStar Vol. 3", "FR"),
    ("PS3", "SingStar Intro"): ("SingStar Starter Pack", "IT"),
    ("PS3", "SingStar Chartbreaker"): ("SingStar Chartbreaker", "DE"),
    ("PS3", "SingStar Return to the 80s"): ("SingStar Back to the 80s", "NL"),
    ("PS3", "SingStar Grandes Éxitos"): ("SingStar Back to the 80s", "ES"),
    ("PS3", "SingStar MegaHits"): ("SingStar Ultimate Party", "ES"),
    ("PS3", "SingStar Nova Geração"): ("SingStar Ultimate Party", "PT"),
    ("PS3", "SingStar SuomiBileet"): ("SingStar Ultimate Party", "FI"),
    ("PS3", "SingStar Mistrzowska Impreza"): ("SingStar Ultimate Party", "PL"),
    ("PS3", "SingStar Die Eiskönigin: Völlig unverfroren"): ("SingStar Frozen", "DE"),
    ("PS3", "SingStar Frozen: El Reino del Hielo"): ("SingStar Frozen", "ES"),
    ("PS3", "SingStar Frozen: Il Regno di Ghiaccio"): ("SingStar Frozen", "IT"),
    ("PS3", "SingStar Frozen: Kraina Lodu"): ("SingStar Frozen", "PL"),
    ("PS3", "SingStar Frozen: O Reino do Gelo"): ("SingStar Frozen", "PT"),
    ("PS3", "SingStar Vol. 3: Party Edition"): ("SingStar Vol. 3", None),
}

# Local title of a wiki column when it differs from the base game name
LOCAL_TITLES = {}
for (plat, title), (game, cc) in ALIASES.items():
    if cc:
        LOCAL_TITLES[(plat, game, cc)] = title

# Wiki section heading -> canonical game name
SECTION_NAMES = {
    "SingStar Summer Party (known as SingStar Party Hits in Australia)": "SingStar Summer Party",
    "Singstar Chart Hits": "SingStar Chart Hits",
    "SingStar Pop Vol 2": "SingStar Pop Vol. 2",
    "SingStar Made In Germany": "SingStar Made in Germany",
    "SingStar Morangos com Açucar": "SingStar Morangos com Açúcar",
    "SingStar Singalong With Disney": "SingStar Disney",
    "SingStar Vol. 3: Party Edition": "SingStar Vol. 3",
}

# Approximate first release year per (platform, game) – from de/it/nl/sv/no Wikipedia
YEARS = {
    "PS2": {
        "SingStar": 2004, "SingStar Party": 2004, "SingStar Pop": 2005, "SingStar '80s": 2005,
        "SingStar Rocks!": 2006, "SingStar Anthems": 2006, "SingStar Legends": 2006,
        "SingStar Deutsch Rock-Pop": 2006, "SingStar top.it": 2006, "SingStar Norsk på Norsk": 2006,
        "SingStar La Edad de Oro del Pop Español": 2006, "SingStar Pop Hits": 2007, "SingStar '90s": 2007,
        "SingStar Die Toten Hosen": 2007, "SingStar Svenska Hits Schlager": 2007, "SingStar Amped": 2007,
        "SingStar Rock Ballads": 2007, "SingStar Deutsch Rock-Pop Vol. 2": 2007, "SingStar R&B": 2007,
        "SingStar Bollywood": 2007, "SingStar Après-Ski Party": 2007, "SingStar Latino": 2007,
        "SingStar Italian Party": 2007, "SingStar Pop Hits 2": 2007, "SingStar Popworld": 2005,
        "SingStar Summer Party": 2008, "SingStar Hottest Hits": 2008, "SingStar Turkish Party": 2008,
        "SingStar Boy Bands vs Girl Bands": 2008, "SingStar ABBA": 2008, "SingStar Disney": 2008,
        "SingStar Schlager": 2008, "SingStar Italian Greatest Hits": 2008, "SingStar Italian Party 2": 2008,
        "SingStar Pop Vol. 2": 2008, "SingStar Country": 2008, "SingStar SuomiRock": 2008,
        "SingStar Pop Hits 3": 2008, "SingStar Pop Hits 4": 2008, "SingStar Clásicos": 2008,
        "SingStar Operación Triunfo": 2008, "SingStar Russkij Xit": 2008,
        "SingStar Queen": 2009, "SingStar Mallorca Party": 2009, "SingStar Motown": 2009,
        "SingStar Made in Germany": 2009, "SingStar Take That": 2009, "SingStar Chartbreaker": 2009,
        "SingStar Studio 100": 2009, "SingStar Mecano": 2009, "SingStar Miliki": 2009,
        "SingStar Polskie Hity": 2009, "SingStar Morangos com Açúcar": 2009, "SingStar SuomiPop": 2009,
        "SingStar Pop 2009": 2009, "SingStar Afrikaanse Treffers": 2009, "SingStar Demo": 2009,
        "SingStar Svenska Stjärnor": 2009, "SingStar The Wiggles": 2009,
        "SingStar Die größten Solokünstler": 2010, "SingStar Fußballhits": 2010,
        "SingStar Après-Ski Party 2": 2010, "SingStar Polskie Hity 2": 2010, "SingStar Kent": 2010,
        "SingStar Cantautori Italiani": 2010, "SingStar Patito Feo": 2010, "SingStar Portugal Hits": 2010,
        "SingStar Chart Hits": 2010, "SingStar SuomiHitit": 2010, "SingStar SuomiSuosikit": 2010,
        "SingStar Vasco": 2009, "SingStar Store Drømme": 2009,
    },
    "PS3": {
        "SingStar": 2007, "SingStar Vol. 2": 2008, "SingStar Vol. 3": 2008, "SingStar ABBA": 2008,
        "SingStar Queen": 2009, "SingStar Pop Edition": 2009, "SingStar Mallorca Party": 2009,
        "SingStar Motown": 2009, "SingStar Made in Germany": 2009, "SingStar Starter Pack": 2009,
        "SingStar Take That": 2009, "SingStar Chartbreaker": 2009, "SingStar Vasco": 2009,
        "SingStar Polskie Hity": 2009, "SingStar Morangos com Açúcar": 2009, "SingStar Mecano": 2009,
        "SingStar Studio 100": 2010, "SingStar Fußballhits": 2010, "SingStar Guitar": 2010,
        "SingStar Après-Ski Party 2": 2010, "SingStar Dance": 2010, "SingStar Kent": 2010,
        "SingStar Cantautori Italiani": 2010, "SingStar Polskie Hity 2": 2010, "SingStar Patito Feo": 2010,
        "SingStar Portugal Hits": 2010, "SingStar Chart Hits": 2010, "SingStar SuomiHitit": 2010,
        "SingStar The Wiggles": 2009, "SingStar Latino": 2009, "SingStar Hits": 2008,
        "SingStar Back to the 80s": 2011, "SingStar Danske Hits": 2011, "SingStar SuomiSuosikit": 2011,
        "SingStar Afrikaanse Treffers": 2011, "SingStar SuomiHuiput": 2012, "SingStar SuomiHelmet": 2013,
        "SingStar Ultimate Party": 2014, "SingStar Frozen": 2014,
    },
    "PS4": {"SingStar Ultimate Party": 2014, "SingStar Frozen": 2014, "SingStar Celebration": 2017},
}


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------
def slug(s):
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")


def fetch(url, path):
    if os.path.exists(path) and not REFRESH:
        return open(path, encoding="utf-8").read()
    for attempt in range(5):
        try:
            data = urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40).read().decode("utf-8", "replace")
            os.makedirs(os.path.dirname(path), exist_ok=True)
            open(path, "w", encoding="utf-8").write(data)
            time.sleep(0.5)
            return data
        except Exception as e:  # noqa: BLE001
            print("  retry", url, e, file=sys.stderr)
            time.sleep(2 + attempt * 3)
    raise SystemExit("download failed: " + url)


def wiki(lang, title):
    fn = os.path.join(CACHE, "wiki", lang + "__" + re.sub(r"[^\w.-]+", "_", title) + ".txt")
    if os.path.exists(fn) and not REFRESH:
        return open(fn, encoding="utf-8").read()
    url = f"https://{lang}.wikipedia.org/w/api.php?" + urllib.parse.urlencode(
        dict(action="parse", page=title, prop="wikitext", redirects=1, format="json", formatversion=2))
    raw = fetch(url, fn + ".json")
    text = json.loads(raw).get("parse", {}).get("wikitext", "")
    open(fn, "w", encoding="utf-8").write(text)
    os.remove(fn + ".json")
    return text


def wiki_url(lang, title):
    return f"https://{lang}.wikipedia.org/wiki/" + urllib.parse.quote(title.replace(" ", "_"))


def norm_key(s):
    s = unicodedata.normalize("NFKD", s.lower()).encode("ascii", "ignore").decode()
    s = s.replace("&", " and ")
    s = re.sub(r"\b(feat|ft|featuring|with|vs|and|the|y|und|e|et|og|och)\b\.?", " ", s)
    return re.sub(r"[^a-z0-9]+", "", s)


def clean_title(t):
    t = t.strip().strip('"„“”«»\'').strip()
    t = re.sub(r'^["„“”«»]+|["„“”«»]+$', "", t).strip()
    t = re.sub(r"\s+", " ", t)
    return t


def clean_artist(a):
    a = re.sub(r"\s+", " ", a).strip().strip('"').strip()
    a = re.sub(DISAMBIG, "", a, flags=re.I)
    return ARTIST_FIX.get(a, a)


def artist_key(a):
    a = unicodedata.normalize("NFKD", a.lower()).encode("ascii", "ignore").decode()
    a = re.split(r"\s(?:feat\.?|ft\.?|featuring|with|vs\.?|&|and|y|und|i|e|et|og|och|con|x|\+)\s", " " + a + " ")[0]
    a = re.sub(r"^the\s+", "", a.strip())
    return re.sub(r"[^a-z0-9]+", "", a)


# --------------------------------------------------------------------------
# Catalog model
# --------------------------------------------------------------------------
songs = {}       # key -> {id, artist, title, variants{(a,t):count}}
releases = {}    # id -> release dict


def song_id(artist, title):
    artist, title = clean_artist(artist), clean_title(title)
    if not artist or not title:
        return None
    key = artist_key(artist) + "|" + norm_key(title)
    if key == "|" or not norm_key(title):
        return None
    s = songs.get(key)
    if not s:
        s = songs[key] = dict(key=key, variants={})
    s["variants"][(artist, title)] = s["variants"].get((artist, title), 0) + 1
    return key


def get_release(platform, game, country, title=None):
    title = title or LOCAL_TITLES.get((platform, game, country)) or game
    rid = f"{platform}-{slug(title)}-{country}".lower()
    r = releases.get(rid)
    if not r:
        r = releases[rid] = dict(
            id=rid, platform=platform, game=game, title=title, country=country,
            region=COUNTRIES[country][1], year=YEARS.get(platform, {}).get(game),
            variants=[], languages=[], songs=[], tracklist_sources=[], notes=[])
    return r


def add_songs(r, pairs, source, note=None, replace=False):
    ids = []
    for a, t in pairs:
        sid = song_id(a, t)
        if sid and sid not in ids:
            ids.append(sid)
    if not ids:
        return 0
    if r["songs"] and not replace:
        return 0  # first source wins
    r["songs"] = ids
    r["tracklist_sources"].append(source)
    if note:
        r["notes"].append(note)
    return len(ids)


# --------------------------------------------------------------------------
# 1) English master lists with per-country columns
# --------------------------------------------------------------------------
def find_cols(header):
    names = [h.lower() for h in header]
    ai = ti = None
    for i, n in enumerate(names):
        if ai is None and n in ("artist", "artista", "artist(s)", "artista(s)", "movie", "película", "film", "serie/anime"):
            ai = i
        elif ti is None and n in ("song title", "song", "title", "canción", "canzone", "tittel", "título da canção", "låtar", "titolo della canzone"):
            ti = i
    return ai, ti


def parse_country_table(tb):
    rows = tb["rows"]
    if not rows:
        return None
    hdr_i = next((i for i, r in enumerate(rows) if all(c[0] for c in r) and find_cols([c[1] for c in r])[0] is not None), None)
    if hdr_i is None:
        return None
    header = [c[1] for c in rows[hdr_i]]
    ai, ti = find_cols(header)
    if ti is None:
        return None
    cols = {}
    for i, h in enumerate(header):
        if i in (ai, ti):
            continue
        code = h.strip().split()[-1] if h.strip() else ""
        codes = [c for c in WIKI_COL.get(code, [code]) if c in COUNTRIES]
        if codes:
            cols[i] = codes
    data = {c: [] for cs in cols.values() for c in cs}
    single = []
    for r in rows[hdr_i + 1:]:
        if all(c[0] for c in r) or len(r) <= max(ai, ti):
            continue
        artist, title = r[ai][1], r[ti][1]
        if not title or title.lower() in ("song title", "canción"):
            continue
        single.append((artist, title))
        for i, codes in cols.items():
            if i < len(r) and ("\x01YES\x01" in r[i][1] or r[i][1].strip().lower() in ("yes", "sí", "si", "ja", "x", "✓")):
                for code in codes:
                    data[code].append((artist, title))
    return dict(cols=cols, data=data, single=single)


def load_master(platform, page):
    text = wiki("en", page)
    src = dict(name=f"Wikipedia (en): {page}", url=wiki_url("en", page))
    secs = [s for s in sections(text)]
    tables = parse_tables(text)
    count = 0
    for tb in tables:
        sec = [h for lvl, h, st, en in secs if st <= tb["start"] < en and h != "PlayStation 3"]
        if not sec:
            continue
        game = sec[-1]
        game = SECTION_NAMES.get(game, game)
        pt = parse_country_table(tb)
        if not pt or not pt["cols"]:
            continue
        for code, pairs in pt["data"].items():
            if not pairs:
                continue
            r = get_release(platform, game, code)
            count += add_songs(r, pairs, src)
            if platform == "PS3" and game == "SingStar Ultimate Party":
                r4 = get_release("PS4", game, code)
                add_songs(r4, pairs, src, note="PS4-Fassung, Titelliste laut Quelle identisch mit PS3.")
    print(f"  {page}: {count} Zuordnungen")


# --------------------------------------------------------------------------
# 2) Single-country track lists (es/it/fr/fi/pl/no/de Wikipedia)
# --------------------------------------------------------------------------
def table_pairs(text, index=0, section=None):
    tables = parse_tables(text)
    if section:
        secs = list(sections(text))
        tables = [t for t in tables if any(h == section and st <= t["start"] < en for _, h, st, en in secs)]
    tb = tables[index]
    rows = tb["rows"]
    hdr_i = next(i for i, r in enumerate(rows) if find_cols([c[1] for c in r])[1] is not None)
    ai, ti = find_cols([c[1] for c in rows[hdr_i]])
    out = []
    for r in rows[hdr_i + 1:]:
        if len(r) <= max(ai, ti) or all(c[0] for c in r):
            continue
        a, t = r[ai][1], r[ti][1]
        if a and t and a != t:
            out.append((a, t))
    return out


def bullet_pairs(block, title_first=False):
    out = []
    for line in block.split("\n"):
        line = line.strip()
        if not line.startswith("*"):
            continue
        txt = clean(line.lstrip("*").strip())
        if title_first:  # "Song (Movie)"
            m = re.match(r"(.+?)\s*\(([^()]+)\)\s*$", txt)
            if m:
                out.append((m.group(2), m.group(1)))
            continue
        m = re.split(r"\s+[–—-]\s+", txt, maxsplit=1)
        if len(m) == 2:
            out.append((m[0], m[1]))
    return out


def section_text(text, heading):
    for _, h, st, en in sections(text):
        if h.strip().lower() == heading.lower():
            return text[st:en]
    raise KeyError(heading)


def load_singles():
    def src(lang, page):
        return dict(name=f"Wikipedia ({lang}): {page}", url=wiki_url(lang, page))

    es_tables = [
        # (page, table index, platform, game, country, title)
        ("SingStar Après-Ski Party", 0, "PS2", "SingStar Après-Ski Party", "DE", None),
        ("SingStar Deutsch Rock-Pop", 0, "PS2", "SingStar Deutsch Rock-Pop", "DE", None),
        ("SingStar Deutsch Rock-Pop Vol. 2", 0, "PS2", "SingStar Deutsch Rock-Pop Vol. 2", "DE", None),
        ("SingStar Die Toten Hosen", 0, "PS2", "SingStar Die Toten Hosen", "DE", None),
        ("SingStar Schlager", 0, "PS2", "SingStar Schlager", "DE", None),
        ("SingStar Turkish Party", 0, "PS2", "SingStar Turkish Party", "TR", None),
        ("SingStar Bollywood", 0, "PS2", "SingStar Bollywood", "UK", None),
        ("SingStar Clásicos", 0, "PS2", "SingStar Clásicos", "ES", None),
        ("SingStar: La edad de oro del pop español", 0, "PS2", "SingStar La Edad de Oro del Pop Español", "ES", None),
        ("SingStar Canciones Disney", 0, "PS2", "SingStar Disney", "ES", "SingStar Canciones Disney"),
        ("SingStar Miliki", 0, "PS2", "SingStar Miliki", "ES", None),
        ("SingStar Mecano", 0, "PS2", "SingStar Mecano", "ES", None),
        ("SingStar Patito feo", 0, "PS2", "SingStar Patito Feo", "ES", None),
        ("SingStar Latino", 0, "PS2", "SingStar Latino", "ES", None),
        ("SingStar Latino", 2, "PS2", "SingStar Latino", "US", None),
        ("SingStar Italian Party", 0, "PS2", "SingStar Italian Party", "IT", None),
        ("SingStar Italian Party 2", 0, "PS2", "SingStar Italian Party 2", "IT", None),
        ("SingStar Italian Greatest Hits", 0, "PS2", "SingStar Italian Greatest Hits", "IT", None),
        ("SingStar top.it", 0, "PS2", "SingStar top.it", "IT", None),
        ("SingStar Pop Hits 3", 0, "PS2", "SingStar Pop Hits 3", "FR", None),
        ("SingStar Pop Hits 4", 0, "PS2", "SingStar Pop Hits 4", "FR", None),
        ("SingStar Norsk På Norsk", 0, "PS2", "SingStar Norsk på Norsk", "NO", None),
        ("SingStar Svenska Hits Schlager", 0, "PS2", "SingStar Svenska Hits Schlager", "SE", None),
        ("SingStar '90s", 0, "PS2", "SingStar '90s", "ES", None),
        ("SingStar R&B", 0, "PS2", "SingStar R&B", "ES", None),
    ]
    for page, idx, plat, game, cc, title in es_tables:
        try:
            pairs = table_pairs(wiki("es", page), idx)
        except Exception as e:  # noqa: BLE001
            print("  !", page, e); continue
        n = add_songs(get_release(plat, game, cc, title), pairs, src("es", page))
        print(f"  es:{page} -> {plat} {game} {cc}: {n}")

    # Italian
    t = wiki("it", "SingStar Cantautori Italiani")
    pairs = bullet_pairs(t)
    for plat in ("PS2", "PS3"):
        add_songs(get_release(plat, "SingStar Cantautori Italiani", "IT"), pairs, src("it", "SingStar Cantautori Italiani"),
                  note="Quelle unterscheidet nicht zwischen PS2- und PS3-Fassung.")
    # French Disney
    t = wiki("fr", "SingStar : Chansons magiques de Disney")
    add_songs(get_release("PS2", "SingStar Disney", "FR"), bullet_pairs(t, title_first=True),
              src("fr", "SingStar : Chansons magiques de Disney"))
    # German: Celebration (PS4)
    t = wiki("de", "SingStar Celebration")
    add_songs(get_release("PS4", "SingStar Celebration", "DE"), bullet_pairs(section_text(t, "Soundtrack")),
              src("de", "SingStar Celebration"))
    # German demo disc (footnote in de:SingStar)
    demo = [("Münchener Freiheit", "Ohne Dich"), ("Wir sind Helden", "Denkmal"), ("Bonnie Tyler", "Total Eclipse Of The Heart"),
            ("P!nk", "Just Like A Pill"), ("Elton John & Kiki Dee", "Don't Go Breaking My Heart")]
    r = get_release("PS2", "SingStar Demo", "DE")
    add_songs(r, demo, src("de", "SingStar"), note="Demo-Disc, Beilage im PS2-Slim-Bundle mit SingStar-Mikrofonen.")
    # English: The Dome bullet list (German edition of SingStar Pop)
    t = wiki("en", "SingStar The Dome")
    add_songs(get_release("PS2", "SingStar Pop", "DE"), bullet_pairs(section_text(t, "Track list")), src("en", "SingStar The Dome"))
    # Norwegian: Svenska Hits (Swedish edition of SingStar Pop)
    t = wiki("no", "SingStar Svenska Hits")
    add_songs(get_release("PS2", "SingStar Pop", "SE"), bullet_pairs(t), src("no", "SingStar Svenska Hits"))

    # Finnish exclusives
    t = wiki("fi", "SingStar")
    fi_games = [
        ("SingStar SuomiRock kappaleet", ["PS2"], "SingStar SuomiRock", None),
        ("SingStar SuomiPop kappaleluettelo", ["PS2", "PS3"], "SingStar SuomiPop", None),
        ("SingStar SuomiHitit kappaleet", ["PS2", "PS3"], "SingStar SuomiHitit", None),
        ("SingStar SuomiSuosikit kappaleet", ["PS2", "PS3"], "SingStar SuomiSuosikit", None),
        ("SingStar SuomiHuiput kappaleet", ["PS3"], "SingStar SuomiHuiput", None),
        ("SingStar SuomiHelmet kappaleet", ["PS3"], "SingStar SuomiHelmet", None),
        ("SingStar SuomiBileet kappaleet", ["PS3"], "SingStar Ultimate Party", "SingStar SuomiBileet"),
    ]
    for head, plats, game, title in fi_games:
        pairs = bullet_pairs(section_text(t, head))
        for plat in plats:
            g, ttl = game, title
            if plat == "PS3" and game == "SingStar SuomiPop":
                g, ttl = "SingStar Pop Edition", "SingStar SuomiPop"
            note = "Quelle unterscheidet nicht zwischen PS2- und PS3-Fassung." if len(plats) > 1 else None
            n = add_songs(get_release(plat, g, "FI", ttl), pairs, src("fi", "SingStar"), note=note)
            print(f"  fi:{head} -> {plat}: {n}")

    # Polish list (bulleted lists inside a table)
    t = wiki("pl", "SingStar")
    blocks = re.split(r"\|\s*style=\"vertical-align: top;\"\|\s*Lista piosenek:", t)
    pl_map = {
        "SingStar Polskie Hity (2009)": [("PS2", "SingStar Polskie Hity", None), ("PS3", "SingStar Polskie Hity", None)],
        "SingStar Polskie Hity 2 (2010)": [("PS2", "SingStar Polskie Hity 2", None), ("PS3", "SingStar Polskie Hity 2", None)],
        "SingStar Kraina Lodu (2014)": [("PS3", "SingStar Frozen", None), ("PS4", "SingStar Frozen", "SingStar Frozen: Kraina Lodu")],
        "SingStar Celebration (2017)": [("PS4", "SingStar Celebration", None)],
    }
    for i in range(1, len(blocks)):
        prev = clean(blocks[i - 1][-600:])
        name = next((k for k in pl_map if k in prev), None)
        if not name:
            continue
        body = blocks[i].split("}}")[0] if "}}" in blocks[i] else blocks[i]
        body = blocks[i][: blocks[i].find("|-") if "|-" in blocks[i] else len(blocks[i])]
        pairs = bullet_pairs(body)
        for plat, game, title in pl_map[name]:
            note = "Quelle unterscheidet nicht zwischen den Plattform-Fassungen." if len(pl_map[name]) > 1 else None
            n = add_songs(get_release(plat, game, "PL", title), pairs, src("pl", "SingStar"), note=note)
            print(f"  pl:{name} -> {plat}: {n}")


# --------------------------------------------------------------------------
# 3) Redump disc data
# --------------------------------------------------------------------------
def load_redump():
    out = []
    for sysn in ("ps2", "ps3"):
        page = 1
        while True:
            url = f"http://redump.org/discs/system/{sysn}/quicksearch/singstar/?page={page}"
            t = fetch(url, os.path.join(CACHE, "redump", f"{sysn}-{page}.html"))
            rows = re.findall(r"<tr[^>]*>(.*?)</tr>", t, re.S)
            found = 0
            for r in rows:
                tds = re.findall(r"<td[^>]*>(.*?)</td>", r, re.S)
                m = re.search(r'href="/disc/(\d+)/"', r)
                if len(tds) < 7 or not m:
                    continue
                found += 1
                serial = re.search(r'<td[^>]*title="([^"]*-[^"]*)"', r)
                serial = serial.group(1) if serial else html.unescape(re.sub(r"<[^>]+>", "", tds[6])).strip()
                out.append(dict(
                    redump_id=int(m.group(1)),
                    region=", ".join(re.findall(r'alt="([^"]+)"', tds[0])),
                    title=html.unescape(re.sub(r"<[^>]+>", "", tds[1])).strip(),
                    system=re.sub(r"<[^>]+>", "", tds[2]).strip(),
                    version=re.sub(r"<[^>]+>", "", tds[3]).strip(),
                    edition=html.unescape(re.sub(r"<[^>]+>", "", tds[4])).strip(),
                    languages=re.findall(r'alt="([^"]+)"', tds[5]),
                    serials=[s.strip() for s in serial.replace("…", "").split(",") if s.strip()],
                ))
            if found < 100 or f"page={page + 1}" not in t:
                break
            page += 1
    # de-duplicate
    seen, res = set(), []
    for d in out:
        if d["redump_id"] not in seen:
            seen.add(d["redump_id"]); res.append(d)
    return res


def redump_title(title):
    # "SingStar Ultimate PartySingStar Короли вечеринок" -> main + local
    parts = [p for p in re.split(r"(?=SingStar)", title) if p.strip()]
    if len(parts) >= 2:
        main, local = parts[0].strip(), parts[1].strip()
        if re.search(r"[А-я]", local):  # cyrillic: keep latin main title
            return main, local
        return local, main
    return title.strip(), None


def merge_redump(discs):
    src = dict(name="redump.org (Disc-Datenbank)", url="http://redump.org/discs/quicksearch/singstar/")
    for d in discs:
        if d["edition"] in ("Press Kit",) or d["system"] not in ("PS2", "PS3"):
            continue
        plat = d["system"]
        title, alt = redump_title(d["title"])
        if title == "SingStar Russkij Xit":
            alt = "SingStar Русский Хит"
        country = REDUMP_REGION.get(d["region"], "UK")
        game, cc = ALIASES.get((plat, title), (None, None))
        if game is None:
            game = SECTION_NAMES.get(title, title)
        if cc:
            country = cc
        if title == "SingStar" and plat == "PS2" and "Demo" in d["edition"] and country == "DE":
            game, title = "SingStar Demo", "SingStar Demo"
        # Scandinavian discs: attach to an existing Nordic wiki column if there is no SCAN one
        if country == "SCAN":
            for alt_cc in ("SCAN", "DK", "SE", "NO"):
                rid = f"{plat}-{slug(LOCAL_TITLES.get((plat, game, alt_cc)) or game)}-{alt_cc}".lower()
                if rid in releases:
                    country = alt_cc; break
        # local title: wiki column release may already exist under base game title
        local = LOCAL_TITLES.get((plat, game, country))
        if local and title not in (game, local):
            r = get_release(plat, game, country, title)  # e.g. a second German Disney disc
        else:
            rid_base = f"{plat}-{slug(local or game)}-{country}".lower()
            if rid_base in releases:
                r = releases[rid_base]
                if title != game and r["title"] == game and not local:
                    r["title"] = title
            else:
                r = get_release(plat, game, country, title if title != game else None)
        if d["region"] == "Scandinavia" and country != "SCAN":
            n = "Skandinavische Ausgabe (DK/SE/NO/FI)."
            if n not in r["notes"]:
                r["notes"].append(n)
        if alt and alt not in r["notes"]:
            r["notes"].append(f"Lokaler Titel: {alt}")
        for lang in d["languages"]:
            l = LANG_DE.get(lang, lang)
            if l not in r["languages"]:
                r["languages"].append(l)
        r["variants"].append(dict(
            serials=d["serials"], edition=d["edition"], version=d["version"], region_label=d["region"],
            redump_url=f"http://redump.org/disc/{d['redump_id']}/"))
        r.setdefault("disc_sources", [])
        if src not in r["disc_sources"]:
            r["disc_sources"].append(src)


# --------------------------------------------------------------------------
# 4) Manual additions (PS4 + known discs missing in the sources above)
# --------------------------------------------------------------------------
MANUAL_LISTS = os.path.join(os.path.dirname(os.path.abspath(__file__)), "manual_tracklists.json")


def load_manual_lists():
    """Titellisten aus weiteren Quellen (scripts/manual_tracklists.json), per Release-ID."""
    with open(MANUAL_LISTS, encoding="utf-8") as f:
        data = json.load(f)
    for t in data["tracklists"]:
        r = releases.get(t["release"])
        if not r:
            print(f"  WARNUNG: Release {t['release']} nicht gefunden")
            continue
        if r["songs"] and not t.get("replace"):
            print(f"  {t['release']}: hat schon eine Titelliste, übersprungen")
            continue
        if t.get("replace"):  # own disc beats an incomplete list from Wikipedia
            r["songs"], r["tracklist_sources"] = [], []
        if "same_as" in t:
            ref = releases[t["same_as"]]
            r["songs"] = list(ref["songs"])
            r["tracklist_sources"].append(t["source"])
            r["notes"].append(t["note"])
            n = len(r["songs"])
        else:
            n = add_songs(r, [tuple(x) for x in t["songs"]], t["source"], note=t.get("note"))
        if t.get("status"):
            r["tracklist_status"] = t["status"]
        print(f"  {t['release']}: {n} Songs ({t['source']['name']})")


def manual():
    # PS4 releases (no redump data). PS4 discs are region-free and were sold in PAL territories.
    for cc in ("UK", "DE", "PL"):
        get_release("PS4", "SingStar Celebration", cc)
    for cc in ("DE", "PL"):
        get_release("PS4", "SingStar Frozen", cc,
                    {"DE": "SingStar Die Eiskönigin: Völlig unverfroren", "PL": "SingStar Frozen: Kraina Lodu"}[cc])
    for r in releases.values():
        if r["platform"] == "PS4" and "PS4-Discs sind regionsfrei." not in r["notes"]:
            r["notes"].append("PS4-Discs sind regionsfrei.")
        if r["platform"] == "PS3" and "PS3-Discs sind regionsfrei." not in r["notes"]:
            r["notes"].append("PS3-Discs sind regionsfrei.")

    by_game = {}
    for r in releases.values():
        by_game.setdefault((r["platform"], r["game"]), []).append(r)

    # English PAL disc sold in UK + AU: wiki lists it as "AU" only
    for (plat, game), rs in by_game.items():
        uk = next((r for r in rs if r["country"] == "UK" and r["variants"] and not r["songs"]), None)
        au = next((r for r in rs if r["country"] == "AU" and r["songs"] and not r["variants"]), None)
        if uk and au and any("Australia" in v["region_label"] for v in uk["variants"]):
            uk["songs"], uk["tracklist_sources"] = au["songs"], au["tracklist_sources"]
            uk["notes"].append("Englische PAL-Fassung für UK und Australien.")
            del releases[au["id"]]
            rs.remove(au)

    # German "Singalong with Disney": English songs, same as the UK disc (de.wikipedia)
    def find(plat, title, cc):
        return next((r for r in releases.values() if r["platform"] == plat and r["title"] == title and r["country"] == cc), None)
    de = find("PS2", "SingStar Singalong with Disney", "DE")
    uk = find("PS2", "SingStar Singalong with Disney", "UK")
    if de and uk and not de["songs"]:
        de["songs"] = list(uk["songs"])
        de["tracklist_sources"] = list(uk["tracklist_sources"]) + [dict(name="Wikipedia (de): SingStar", url=wiki_url("de", "SingStar"))]
        de["tracklist_status"] = "inferred"
        de["notes"].append("Deutsches Menü, englische Songs wie die UK-Fassung (laut de.wikipedia).")

    # Artist discs: track list is the same in every country -> infer missing ones
    for (plat, game), rs in by_game.items():
        if game not in ("SingStar ABBA", "SingStar Queen", "SingStar Take That"):
            continue
        known = [r for r in rs if r["songs"] and r.get("tracklist_status") != "inferred"]
        ref = next((r for r in known if r["country"] == "UK"), None)
        if not ref and len({tuple(sorted(r["songs"])) for r in known}) == 1:
            ref = known[0]
        if not ref:
            continue
        for r in rs:
            if not r["songs"] and r["country"] not in ("ES", "PT"):  # Iberian editions may contain local-language versions
                r["songs"] = list(ref["songs"])
                r["tracklist_sources"] = list(ref["tracklist_sources"])
                r["tracklist_status"] = "inferred"
                r["notes"].append(f"Titelliste abgeleitet von der {ref['country']}-Fassung (Künstler-Disc mit englischsprachigen Originalsongs).")


def finalize():
    # pick display spelling per song (most frequent variant, prefer English master list order)
    song_list = []
    for key, s in songs.items():
        (artist, title), _ = max(s["variants"].items(), key=lambda kv: (kv[1], -len(kv[0][0])))
        song_list.append(dict(id=key, artist=artist, title=title))
    song_list.sort(key=lambda s: (s["artist"].lower(), s["title"].lower()))
    # numeric ids
    idmap = {s["id"]: i + 1 for i, s in enumerate(song_list)}
    for s in song_list:
        s["id"] = idmap[s["id"]]
    rel = []
    for r in releases.values():
        r["songs"] = sorted({idmap[k] for k in r["songs"]})
        r["serials"] = sorted({s for v in r["variants"] for s in v["serials"]})
        if r.get("tracklist_status") != "inferred":
            r["tracklist_status"] = "known" if r["songs"] else "unknown"
        r["country_name"] = COUNTRIES[r["country"]][0]
        r.setdefault("disc_sources", [])
        rel.append(r)
    rel.sort(key=lambda r: (r["platform"], r["game"].lower(), r["country"], r["title"].lower()))
    return song_list, rel


def main():
    print("Lade Master-Listen …")
    load_master("PS2", "List of songs in SingStar games (PlayStation 2)")
    load_master("PS3", "List of songs in SingStar games (PlayStation 3)")
    print("Lade Einzel-Titellisten …")
    load_singles()
    print("Lade redump.org …")
    discs = load_redump()
    print(f"  {len(discs)} Discs")
    merge_redump(discs)
    manual()
    print("Lade weitere Titellisten (manual_tracklists.json) …")
    load_manual_lists()
    song_list, rel = finalize()
    catalog = dict(
        version=1,
        generated=datetime.date.today().isoformat(),
        license_note="Titellisten aus Wikipedia (CC BY-SA 4.0) und gamecharts.ch, Disc-Daten von redump.org.",
        countries={k: dict(name=v[0], region=v[1]) for k, v in COUNTRIES.items()},
        releases=rel,
        songs=song_list,
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, indent=1)
    known = sum(1 for r in rel if r["songs"])
    print(f"Fertig: {len(rel)} Releases ({known} mit Titelliste), {len(song_list)} Songs -> {OUT}")


if __name__ == "__main__":
    main()
