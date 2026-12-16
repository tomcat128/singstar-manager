# SingStar Manager

Katalog und Sammlungsverwaltung für alle SingStar-Discs und -Songs auf **PS2, PS3 und PS4**, im Browser.

- **260 Disc-Ausgaben** mit Seriennummern, Disc-Varianten, Menüsprachen und Region (PAL / NTSC-U/C / NTSC-J/Asia)
- **Länderausgaben getrennt:** UK, DE, FR, ES, IT, NL, PL, Skandinavien, AU, US … jeweils mit eigener Titelliste. Lokale Titel wie *The Dome* (deutsche Ausgabe von *SingStar Pop*) sind dem Grundspiel zugeordnet.
- **Ausgaben-Vergleich:** zeigt, welche Songs nur auf der UK-, DE- oder einer anderen Fassung sind
- **~2900 Songs** mit der Angabe, auf welchen Discs sie enthalten sind
- **Filter:** Plattform, Region, Land, Spiel/Reihe, Menüsprache, Jahr, Sammlungsstatus, Titellisten-Status, enthaltener Song
- **Sammlung:** besitze ich / Wunschliste, Zustand, Anzahl, Variante, Notizen, Statistik
- **Favoriten:** Songs mit ♥ markieren (in der Song-Liste, der Titelliste einer Disc oder der Song-Ansicht), in der Song-Liste danach filtern, eigene Favoritenliste mit den Discs, die dir die meisten fehlenden Favoriten bringen
- **Pflege:** Discs anlegen und bearbeiten (Titelliste als `Interpret - Titel` je Zeile), Schreibweisen korrigieren, Backup-Export/-Import als JSON (inkl. Favoriten)
- **Keine doppelten Songs:** Schreibweisen, die sich nur in Groß-/Kleinschreibung, Satzzeichen (Bindestrich, Komma, Apostroph …) oder Leerzeichen unterscheiden, gelten als derselbe Song. Neue Titellisten nutzen den vorhandenen Song; ältere Duplikate werden beim Start zusammengeführt (Katalog-Schreibweise bleibt, Disc-Zuordnungen und Favoriten wandern mit)

## Installation mit Docker (empfohlen)

```bash
git clone git@github.com:tomcat128/singstar-manager.git
cd singstar-manager
docker compose up -d --build
```

Danach läuft die App unter <http://localhost:8080>. Die Datenbank liegt im Docker-Volume `singstar-data`.

Optional in einer `.env`-Datei neben `docker-compose.yml`:

```env
PORT=8080              # Port auf dem Host
AUTH_USER=admin        # Passwortschutz (HTTP Basic Auth), leer = aus
AUTH_PASSWORD=geheim
```

Ohne Compose:

```bash
docker build -t singstar-manager .
docker run -d -p 8080:3000 -v singstar-data:/data --name singstar-manager singstar-manager
```

## Installation ohne Docker

Voraussetzung: **Node.js ≥ 22.13** (nutzt das eingebaute `node:sqlite`, keine npm-Pakete nötig).

```bash
npm start            # http://localhost:3000
```

| Variable | Standard | Bedeutung |
|---|---|---|
| `PORT` | `3000` | HTTP-Port |
| `HOST` | `0.0.0.0` | Bind-Adresse |
| `DATA_DIR` | `./data` | Ordner für die SQLite-Datenbank |
| `AUTH_USER` / `AUTH_PASSWORD` | leer | Basic-Auth-Zugangsdaten |
| `AUTO_UPDATE_CATALOG` | `1` | Neuere `catalog.json` beim Start automatisch einlesen |
| `COVER_FETCH` | `1` | Cover automatisch aus dem Internet laden; `0` = nur eigene Uploads |

### Betrieb ohne Docker auf einem Server (Cron + Reverse-Proxy)

Vorlagen liegen in `deploy/native/`. Alles liegt in einem Ordner:

```
singstar/
  app/           <- git clone dieses Repos
  data/          <- Datenbank, Log, PID (legt start.sh an)
  singstar.env   <- Konfiguration, chmod 600
```

1. `git clone … singstar/app`, dann `app/deploy/native/env.example` nach `singstar/singstar.env` kopieren und anpassen (`chmod 600`)
2. Cron-Einträge setzen. Das Skript startet die App nur, wenn sie nicht schon läuft:
   ```
   @reboot     /pfad/singstar/app/deploy/native/start.sh
   */5 * * * * /pfad/singstar/app/deploy/native/start.sh
   ```
3. Reverse-Proxy (z. B. Caddy, siehe `singstar.caddy.example`) auf `HOST:PORT` zeigen lassen
4. Update: `cd singstar/app && git pull`, dann `kill $(cat ../data/app.pid)`; Cron startet die App binnen 5 Minuten neu, oder `start.sh` direkt aufrufen

## Daten

Der Katalog liegt versioniert in `data/catalog.json` und wird mit `scripts/build_catalog.py` aus öffentlichen Quellen erzeugt:

- **Titellisten:** Wikipedia (en, de, es, it, fr, fi, pl, no), Lizenz CC BY-SA 4.0
- **Disc-Daten** (Seriennummern, Editionen, Sprachen, Regionen): [redump.org](http://redump.org)
- **Weitere Titellisten:** [gamecharts.ch](https://gamecharts.ch) für einige deutsche Ausgaben, dazu Titellisten aus eigenen Discs, gepflegt in `scripts/manual_tracklists.json` (Quelle je Disc angegeben)
- **Cover:** werden nicht mitgeliefert, sondern beim ersten Öffnen einer Disc anhand der Seriennummer geladen und in `DATA_DIR/covers` zwischengespeichert. PS2: [xlenore/ps2-covers](https://github.com/xlenore/ps2-covers), PS3: [GameTDB](https://www.gametdb.com). Für PS4 und fehlende Cover kann in der Detailansicht ein eigenes Bild hochgeladen werden (`DATA_DIR/covers/custom`, nicht im JSON-Backup enthalten).

```bash
python3 scripts/build_catalog.py            # nutzt den Cache in scripts/.cache
python3 scripts/build_catalog.py --refresh  # Quellen neu herunterladen
```

Titellisten-Status je Disc:

- **bekannt:** aus einer Quelle übernommen
- **abgeleitet:** z. B. Künstler-Discs (ABBA, Queen, Take That), die in allen Ländern gleich sind; in der Detailansicht begründet
- **unbekannt:** Disc ist belegt, die Titelliste fehlt in den Quellen und kann in der App ergänzt werden

Beim Katalog-Update bleiben selbst bearbeitete Discs und die Sammlung erhalten. Sammlung und Eigenanlagen hängen an stabilen IDs wie `ps2-singstar-the-dome-de`.

## Projektstruktur

```
server/   Node-HTTP-Server + SQLite (keine Abhängigkeiten)
public/   Frontend (Vanilla JS, kein Build-Schritt)
data/     catalog.json (Katalog); die Datenbank entsteht hier bzw. in DATA_DIR
scripts/  Katalog-Build aus Wikipedia + redump.org
deploy/   Vorlagen für Betrieb ohne Docker (Cron + Caddy)
docs/     Notizen, z. B. Ideen für einen Karaoke-Player (karaoke-notizen.md), Liste hochskalierter Song-Videos (video-upscaling.md), Umwandeln auf einem gemieteten Server (runpod-upscaling.md)
tools/    runpod-upscale: Song-Videos auf einem gemieteten Server hochskalieren und auf 60 fps bringen
```
