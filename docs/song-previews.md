# Konzept: Song-Vorschau (Preview) im SingStar Manager

Stand: 17.12.2026. Gebaut und auf dem vServer live: 1240 Clips, ▶ für 1231 von 1247 eigenen Songs (siehe „Umsetzung“ am Ende).

## Ziel

Zu jedem Song, den ich auf einer Disc besitze, gibt es im Archiv-Tool einen kurzen Clip mit Bild und Ton:

- **Länge:** 20 Sekunden (am 17.12.2026 von 30 auf 20 s verkürzt), möglichst der Refrain, sonst ein Stück aus der Mitte
- **Auflösung:** höchstens 640×480, Seitenverhältnis bleibt erhalten
- **Abspielen:** direkt im Browser, in der Song-Liste, in der Titelliste einer Disc und in der Song-Ansicht

## Mengengerüst (Stand 17.12.2026, Datenbank auf dem vServer)

| | Anzahl |
|---|---|
| Discs mit „besitze ich“ | 53 (alle mit Titelliste: 51 bekannt, 2 erschlossen) |
| Song-Einträge auf diesen Discs | 1492 |
| **davon verschiedene Songs** | **1247** (PS2: 776, PS3: 543; 72 gibt es auf beiden) |

Es reicht **eine Vorschau pro Song**, nicht pro Disc. Derselbe Song auf der DE- und der UK-Ausgabe bekommt also nur einen Clip. Das spart etwa 245 Clips.

## Platzbedarf

Rechnung: 30 s × (Video- + Ton-Bitrate). H.264 + AAC in MP4.

| Qualität | Video | Ton | pro Clip | **1247 Songs** | alle 1492 Disc-Einträge | ganzer Katalog (~2900) |
|---|---|---|---|---|---|---|
| sparsam | 500 kbit/s | 96 kbit/s | ≈ 2,2 MB | **≈ 2,8 GB** | ≈ 3,3 GB | ≈ 6,5 GB |
| **Vorschlag** | 800 kbit/s | 128 kbit/s | ≈ 3,5 MB | **≈ 4,3 GB** | ≈ 5,2 GB | ≈ 10 GB |
| gut | 1200 kbit/s | 160 kbit/s | ≈ 5,1 MB | **≈ 6,4 GB** | ≈ 7,6 GB | ≈ 15 GB |

vServer: 968 GB, davon 587 GB frei. Der Vorschlag braucht also **unter 1 %** des freien Platzes. Zum Vergleich: Der Datenordner der App (Datenbank + Cover) ist heute 29 MB groß.

Die Ausgangsvideos sind ohnehin klein (PS2 640×336, PS3 720×404, 25 fps). Bei 800 kbit/s sieht man deshalb kaum einen Unterschied zum Original. Mehr als „gut“ lohnt sich nicht.

## Quelle

Die Song-Ordner im UltraStar-Format auf der Transcend-Festplatte am DeskMini (`SINGSTAR_ULTRASTAR/PS2/<Disc>/<Song>/`, `…/PS3/…`):

- Video (`#VIDEO`) **ohne Tonspur**, Ton separat als `.m4a` (`#MP3`), Versatz zwischen beiden über `#VIDEOGAP`
- Noten/Text in der `.txt` (`#BPM`, `#GAP`, Zeilen mit Silben)
- Wenn es eine hochskalierte Fassung in `upscaling/` gibt, ist das egal: Die Vorschau wird ohnehin verkleinert, also immer das **Original** nehmen.

Die Clips entstehen daher **am DeskMini** und werden danach auf den Server kopiert. Auf dem Firmen-Laptop werden keine Song-Dateien geladen oder verarbeitet.

## Wo beginnt der Clip? (Refrain finden)

Bewusst einfach gehalten; die erste Regel, die passt, gewinnt:

1. **`#PREVIEWSTART`** in der `.txt` (UltraStar-Deluxe-Tag, Sekunden): genau dafür gedacht
2. **`#MEDLEYSTARTBEAT`**: markiert meist den Refrain. In Sekunden umrechnen: `GAP/1000 + Beat × 60 / (BPM × 4)`
3. **Sonst:** Start bei **1/4 der Spieldauer** (Dauer der `.m4a`), 30 Sekunden lang. Keine weitere Suche nach dem Refrain, kein Nachbessern von Hand.

Ob die umgewandelten SingStar-Songs die Tags aus Regel 1 und 2 überhaupt haben, ist offen. Das Skript funktioniert in beiden Fällen und zeigt im `--dry-run` an, wie oft welche Regel gegriffen hat. Fehlen die Tags überall, beginnen eben alle Clips bei 1/4.

Bleiben nach dem Startpunkt keine 30 s mehr, wird der Start so weit vorverlegt, dass der Clip vor dem Song-Ende aufhört.

## Umwandlung (ffmpeg)

Pro Song ein Aufruf, sinngemäß:

```bash
ffmpeg -ss $VSTART -t 30 -i video.mp4 \
       -ss $ASTART -t 30 -i audio.m4a \
       -map 0:v:0 -map 1:a:0 \
       -vf "scale='min(640,iw)':'min(480,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,fade=in:0:12,fade=out:st=29.5:d=0.5" \
       -c:v libx264 -preset slow -crf 26 -maxrate 800k -bufsize 1600k -profile:v main -pix_fmt yuv420p \
       -af "loudnorm=I=-16:TP=-1.5,afade=in:0:d=1,afade=out:st=28:d=2" \
       -c:a aac -b:a 128k -ac 2 \
       -movflags +faststart preview.mp4
```

- `ASTART` = Startpunkt; `VSTART = ASTART − VIDEOGAP` (bei negativem Wert das Video vorne mit dem ersten Bild auffüllen)
- Größen danach: PS2 640×336 bleibt, PS3 720×404 → 640×358, die alten 4:3-Videos 640×512 → 600×480
- `loudnorm`: Alle Vorschauen sind gleich laut. `faststart`: Der Clip startet sofort im Browser.
- Songs ohne Video: das Cover als Standbild mit dem Ton
- Dauer: Auf dem DeskMini rechne ich mit wenigen Sekunden pro Clip, also etwa 1–2 Stunden für alle 1247 Songs. Am Anfang mit 20 Songs messen.

## Zuordnung Song-Ordner ↔ Song in der App

- Aus der `.txt` `#ARTIST` und `#TITLE` lesen und mit **`songKey()` aus `server/db.js`** vereinheitlichen. Das ist dieselbe Regel, nach der die App Duplikate zusammenführt.
- **Dateiname des Clips = Hash dieses Schlüssels** (z. B. `sha1(songKey).slice(0,16).mp4`), nicht die interne Song-ID. Die ID ist auf jedem Rechner anders (AUTOINCREMENT), der Schlüssel nicht.
- Das Skript schreibt eine Liste `previews/index.json` (Schlüssel → Datei, Startpunkt, welche Regel gegriffen hat, Quellordner).
- Songs, die sich nicht zuordnen lassen (andere Schreibweise auf der Festplatte als im Katalog), landen in einer eigenen Liste. Lösung: in der App die Schreibweise korrigieren.

## Ablage und Übertragung

- Auf dem Server: `~/projekte/singstar/data/previews/` (neben `covers/`), auf allen anderen Installationen `DATA_DIR/previews/`
- **Übertragung vom DeskMini per rsync über SSH** als Benutzer `mcp`. Auf dem vServer ist alles dafür da (geprüft am 17.12.2026): sshd auf Port 22, nur Anmeldung per Schlüssel, `rsync` und `rrsync` installiert. Es fehlt nur der Schlüssel:
  1. **Claude Code am DeskMini** liest den vorhandenen öffentlichen Schlüssel des DeskMini (`~/.ssh/id_ed25519.pub` bzw. `id_rsa.pub`). Ein neuer Schlüssel ist nicht nötig. Er steht auf dem vServer bisher nur bei `root` bzw. `sicherung`, nicht bei `mcp`.
  2. Claude trägt ihn über den **MCP-Zugang zum vServer** (läuft als `mcp`, ist auch am DeskMini eingerichtet) in `/home/mcp/.ssh/authorized_keys` ein (`.ssh` mit Rechten 700, Datei 600; `/home/mcp` hat 750, das passt für sshd). Die Zeile ist auf den Vorschau-Ordner beschränkt:
     `command="/usr/bin/rrsync /home/mcp/projekte/singstar/data/previews",restrict ssh-ed25519 AAAA… deskmini-previews`
     Damit kann der Schlüssel als `mcp` nur Dateien in diesen einen Ordner schreiben, keine Shell, keine Weiterleitungen. Die Anmeldung als `root` bleibt davon unberührt.
  3. Übertragen: `rsync -av --delete previews/ mcp@<vServer>:` (Ordner vorher über MCP anlegen: `mkdir -p ~/projekte/singstar/data/previews`)
- Die großen Dateien gehen direkt vom DeskMini zum Server, nicht über Claude: Über den MCP-Zugang laufen nur Befehle und Textdateien, nicht 4 GB Video.
- Später neu erzeugt werden nur geänderte oder neue Songs (das Skript vergleicht Quelldatei und Startpunkt mit `index.json`).
- Die Clips gehören **nicht** ins Git-Repo und nicht in den JSON-Backup-Export.

## Änderungen an der App

**Server (`server/server.js`):**

- `GET /api/preview/<hash>.mp4`: liefert die Datei aus `DATA_DIR/previews/`. Wichtig ist **Unterstützung für `Range`-Anfragen** (`206 Partial Content`), sonst lässt sich im Browser nicht spulen und Safari spielt nicht ab. Das gibt es heute noch nicht, die Cover werden komplett per `createReadStream` geschickt.
- `GET /api/previews`: Liste der vorhandenen Schlüssel aus `index.json`, damit die Oberfläche weiß, wo es ein ▶ gibt
- Neue Einstellung `PREVIEWS=1|0` (Standard 1, aus, wenn der Ordner fehlt)

**Oberfläche (`public/app.js`):**

- ▶-Knopf neben dem ♥ in der Song-Liste, der Titelliste einer Disc und der Song-Ansicht. Ohne Clip wird kein Knopf gezeigt.
- Kleiner Player als Overlay oder unten am Rand, `<video preload="none">`, es läuft immer nur ein Clip. Esc oder ein Klick daneben schließt ihn.
- Filter „hat Vorschau“ / „ohne Vorschau“, in der Statistik „Vorschauen: x von 1247 eigenen Songs“

**Neues Werkzeug:** `tools/previews/make_previews.py` (läuft am DeskMini, braucht nur Python 3 + ffmpeg), mit `--dry-run`: zeigt nur Startpunkte und Zuordnung an und wandelt nichts um.

## Rechtliches

Die Clips sind Ausschnitte aus urheberrechtlich geschützter Musik und den Videos. Sie sind nur für mich als private Ergänzung zu den Discs gedacht, die ich besitze:

- nur hinter dem Passwortschutz der App (auf dem vServer ist `AUTH_USER` gesetzt). `/api/preview/` bekommt keine Ausnahme.
- `Cache-Control: private`, keine öffentlichen Links, nicht teilen
- In der README steht, dass jede Installation ihre Clips aus den eigenen Discs selbst erzeugt.

## Schritte

1. Skript mit `--dry-run` am DeskMini: Zuordnung für alle Songs prüfen und ansehen, wie oft welche Startregel greift
2. 20 Clips probeweise erzeugen, Größe/Qualität ansehen, Bitrate festlegen
3. Server: Endpunkt mit Range-Unterstützung und Liste; Oberfläche: ▶-Knopf und Player; Ordner `data/previews/` und SSH-Schlüssel einrichten
4. Alle Clips erzeugen, mit rsync übertragen, App neu starten

Vorschau für Songs auf der Wunschliste bzw. aus dem ganzen Katalog: Dafür fehlen die Quelldateien, also nein.

## Umsetzung (17.12.2026)

- **Werkzeug:** `tools/previews/make_previews.py` (Optionen `--dry-run`, `--limit`, `--only`, `--seconds`, `--jobs`, `--out`). Standard-Ausgabe am DeskMini: `~/singstar-previews/` (`<sha1(songKey)[:16]>.mp4` + `index.json`). Ein zweiter Aufruf wandelt nur neue oder geänderte Songs um.
- **Startpunkt:** 1186 von 1240 Songs haben `#PREVIEWSTART` aus den SingStar-Daten. Nur die 54 Songs der ersten PS2-Disc SingStar (DE) haben keinen und starten bei 1/4 der Spieldauer. `#MEDLEYSTARTBEAT` kommt nicht vor.
- **Quelle bei Doppelten:** PS3 vor PS2.
- **Seitenverhältnis:** Alte PS2-Videos mit 640×512 sind 4:3-Bilder und werden 640×480 (nicht 600×480). 111 PS3-Videos mit 720×576 (DVD-Format, u. a. Queen, Après-Ski Party 2, Fussballhits, Mallorca Party) sind anamorphes 16:9 und werden 640×360. Ergebnis: 664 × 640×336, 546 × 640×360, 30 × 640×480.
- **Offen:** Dieselben 720×576-Videos werden auch in UltraStar selbst vermutlich zu schmal (5:4) gezeigt, weil die Videodatei kein Seitenverhältnis mitführt. Das betrifft die Song-Ordner, nicht die Vorschau.
- **Gesang:** Auf SingStar (DE) und bei Bananarama – Venus (Party DE) fehlt der Gesang in der `.m4a`, er liegt dort auf einer eigenen Spur. Liegt in `~/video-upscale-work/gesang/<Song>.m4a` eine Fassung mit Gesang (`~/tools/video-upscale/gesang_aus_dump.sh`, braucht die Dumps auf der Verbatim), nimmt das Skript diese. Kommt eine solche Datei später dazu, wird der Clip beim nächsten Lauf neu erzeugt.
- **Größe/Zeit:** etwa 1,6 MB pro Clip, alle zusammen etwa 2 GB; am DeskMini etwa 1 s pro Clip (4 parallel).
- **Server:** `GET /api/previews` (Song-ID → Datei, aus `index.json` über `song_key`, 60 s zwischengespeichert), `GET`/`HEAD /api/preview/<hash>.mp4` mit `Range` (206), `Cache-Control: private`. `PREVIEWS=0` schaltet ab. Ohne `DATA_DIR/previews/index.json` gibt es einfach keine ▶-Knöpfe.
- **Oberfläche:** ▶ (mit Bild) und ♪ (nur Ton, dieselbe MP4 in einem `<audio>`-Element) in Song-Liste, Titelliste einer Disc und Song-Ansicht („▶ Vorschau“, „♪ Nur Ton“); Player als Overlay mit ♡/♥ oben rechts neben ✕, Esc oder Klick daneben schließt. ⏮/⏭ springen zum vorherigen/nächsten Lied mit Vorschau (Bild bzw. nur Ton bleibt): Aus einer Disc-Titelliste (oder dem Discs-/Sammlungs-Tab) erst die Titelliste der Disc, nach dem letzten Lied das 1. Lied der nächsten Disc, Discs alphabetisch und nach dem aktuellen Disc-Filter; aus der Song-Liste bzw. den Favoriten die gefilterte Liste in ihrer Sortierung. Der Player zeigt die Disc und „x von y“. Filter „hat Vorschau“ und Statistik fehlen noch.
- **Schreibweisen:** 102 eigene Songs heißen in der App etwas anders als im Song-Ordner (z. B. „Europe – The Final Countdown“ / „Final Countdown“, türkische Sonderzeichen). `tools/previews/aliases.json` ordnet sie zu (App-songKey → Ordner-songKey), das Skript trägt sie zusätzlich in `index.json` ein. Ohne Clip bleiben 16 eigene Songs, für die es keinen Song-Ordner gibt (u. a. die PS3-Bonustitel von Polskie Hity, M People – Moving On Up, Lou Bega – Mambo No. 5).
- **Übertragung:** `rsync -a --delete -e "ssh -i ~/.ssh/id_rsa" ~/singstar-previews/ mcp@158.220.101.149:` (Schlüssel des DeskMini bei `mcp`, per `rrsync` auf `~/projekte/singstar/data/previews` beschränkt, seit 17.12.2026). Die App liest `index.json` spätestens nach 60 s neu, ein Neustart ist nicht nötig.
