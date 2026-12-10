# Notizen: Karaoke-Player (UltraStar) im Browser und auf dem Handy

Stand: 10.12.2026. Gedankensammlung, **keine** beschlossene Umsetzung.

## 1. Ausgangsfrage

Kann man UltraStar Deluxe (USDX) in den Browser portieren oder auf Android/iOS bringen und mit SingStar-Mikrofonen am Fernseher spielen?

## 2. UltraStar Deluxe: warum kein 1:1-Port

- USDX ist in **Free Pascal** geschrieben und nutzt **SDL2** (Fenster, Eingabe), **OpenGL** (Grafik), **FFmpeg** (Audio/Video dekodieren) und **Lua** (Party-Modi, Plugins).
- Für den Browser müsste das komplett nach WebAssembly übersetzt werden. Free Pascal kann das nur eingeschränkt, FFmpeg als WebAssembly ist groß und langsam, und Dateizugriff, Audio-Ein-/Ausgabe sowie OpenGL müssten auf Browser-Schnittstellen umgebaut werden.
- **Fazit:** Ein 1:1-Port ist praktisch eine Neuentwicklung mit schlechterem Ergebnis. Sinnvoller ist ein **eigener, schlanker Player**, der dasselbe Song-Format liest.

## 3. Alternative: eigener Browser-Player für das UltraStar-Format

### Song-Format (UltraStar .txt)

- Kopfzeilen: `#TITLE`, `#ARTIST`, `#MP3` bzw. `#AUDIO`, `#BPM`, `#GAP` (ms bis zum ersten Beat), optional `#VIDEO`, `#VIDEOGAP`, `#COVER`, `#BACKGROUND`, `#START`, `#END`, `#LANGUAGE`, `#EDITION`, `#GENRE`, `#YEAR`.
- Notenzeilen: `<Typ> <Startbeat> <Länge> <Tonhöhe> <Silbe>`
  - `:` normale Note, `*` goldene Note (doppelte Punkte), `F` Freestyle (keine Wertung), `R`/`G` Rap (nur Timing)
  - `- <Beat>` Zeilenumbruch, `E` Ende
  - Duette: Abschnitte `P1` / `P2`
- Timing: Die BPM in der Datei beziehen sich auf Viertel-Beats, also Sekunden pro Beat = 60 / (BPM × 4). Dazu kommt `#GAP`.
- Tonhöhe: ganzzahlige Halbtöne, 0 = C4 (MIDI 60).

### Technische Bausteine

| Baustein | Umsetzung im Browser |
|---|---|
| Musik abspielen | `<audio>`/`<video>` oder Web Audio; Video-Hintergrund optional |
| Mikrofon | `getUserMedia` mit `echoCancellation`, `noiseSuppression`, `autoGainControl` = false und `channelCount: 2` |
| 2 Sänger | SingStar-Empfänger liefert **ein Stereo-Signal**: links = Mikro 1, rechts = Mikro 2. Trennung mit `ChannelSplitterNode` |
| Tonhöhe erkennen | AudioWorklet mit YIN- oder Autokorrelations-Verfahren, ca. 20–50 Messungen pro Sekunde |
| Wertung | Oktave egal (Ton modulo 12), Toleranz einstellbar; Punkte ähnlich USDX (bis 10 000: Noten + Zeilenbonus, goldene Noten doppelt) |
| Verzögerung | Einstellbare Verschiebung (ms) zwischen Musik und Mikrofon, mit Kalibrier-Funktion |
| Darstellung | Canvas: Notenbalken, Sängerlinie, Lyrics mit Silben-Hervorhebung, Punkte |
| Songs laden | Lokaler Ordner per `<input webkitdirectory>` bzw. File System Access API, oder eine eigene Bibliothek auf dem Server |

### Mögliche Verbindung zum SingStar Manager

- Gleiche Oberfläche und gleicher Server, neuer Bereich „Singen“.
- Songs der eigenen Bibliothek mit dem Katalog abgleichen (Interpret/Titel), z. B. „Song ist auf deiner Disc X“ oder umgekehrt „für diesen Song hast du eine UltraStar-Datei“.

### Möglicher Ablauf (wenn es irgendwann losgeht)

1. Mikrofon-Testseite: Pegel und Tonhöhe für linken und rechten Kanal. Klärt sofort, ob Browser und Gerät beide Mikrofone liefern.
2. Parser für das .txt-Format plus Anzeige von Noten und Lyrics, synchron zur Musik.
3. Tonhöhenerkennung und Wertung für einen Sänger, dann für zwei.
4. Song-Auswahl, Bibliothek, Ergebnisse, Duette.

## 4. Handy am Fernseher (USB-C-Hub mit HDMI und Mikrofonen)

### Bild per HDMI

- **Android:** nur mit **DisplayPort Alt Mode** über USB-C. Viele Samsung Galaxy und neuere Pixel können das, viele Mittelklasse-Geräte nicht. Ohne diese Funktion bleibt der TV schwarz, egal welcher Hub.
- **iPhone:** ab iPhone 15 (USB-C) direkt. Ältere Modelle brauchen den Lightning-HDMI-Adapter. iPads mit USB-C problemlos.
- Hub **mit Power Delivery** nehmen, sonst ist der Akku schnell leer.
- Eine App kann den TV als **zweiten Bildschirm** nutzen (Spiel auf dem TV, Steuerung auf dem Handy) statt nur zu spiegeln.

### Mikrofone

- **Zwei getrennte USB-Mikrofone** gleichzeitig: unter Android oft nicht möglich, weil das System meist nur von einem Eingabegerät aufnimmt. Gerätabhängig, nicht darauf bauen.
- **SingStar-Mikrofone mit USB-Empfänger:** ideal, da *ein* Stereo-Gerät (links/rechts). Mit einer nativen App unter Android meist machbar, unter iOS zuverlässig.
- **Verzögerung:** Android hat je nach Gerät mehr Audio-Latenz. Für die Wertung egal, weil eine Verschiebung das ausgleicht. Den eigenen Gesang mitzuhören wäre aber spürbar verzögert.

### Browser-Player auf dem Handy?

- **Android/Chrome:** grundsätzlich möglich. Offen ist, ob Chrome vom SingStar-Empfänger beide Kanäle getrennt liefert oder zu Mono zusammenmischt. Muss mit dem konkreten Gerät getestet werden.
- **iOS/Safari:** liefert bisher nur einen Kanal, für zwei Sänger daher ungeeignet.

## 5. Bestehende Projekte (zum Anschauen, nicht nachbauen)

- **UltraStar Deluxe:** Desktop (Windows/macOS/Linux), Referenz für Format und Wertung.
- **UltraStar Play:** Open-Source-Neuentwicklung (Unity), auch für Android/iOS, kann Handys über WLAN als Mikrofone nutzen („Companion App“). Liest ebenfalls das .txt-Format.
- **Vocaluxe**, **Performous:** weitere Open-Source-Karaoke-Spiele für den Desktop.

## 6. Varianten im Vergleich

| Variante | Vorteile | Nachteile |
|---|---|---|
| Handy + USB-C-Hub + SingStar-Mikros | Kompakt, kein PC nötig | Hängt von HDMI-Fähigkeit und USB-Stereo-Aufnahme des Handys ab |
| TV per Chromecast/AirPlay, Handys der Mitspieler als Mikros | Keine Kabel, beliebig viele Sänger | WLAN-Latenz, jeder braucht ein Handy |
| Mini-PC/Laptop am TV mit Browser-Player oder USDX | Am zuverlässigsten, USB-Mikros und HDMI ohne Einschränkungen | Zusätzliches Gerät |

## 7. Rahmenbedingungen

- Songs, Musik und Videos sind urheberrechtlich geschützt: nur eigene, legal beschaffte Dateien verwenden. Der Player liefert keine Inhalte mit.
- **Im Firmennetzwerk keine SingStar-/UltraStar-Dateien suchen oder herunterladen.** Zum Entwickeln nur selbst erzeugte Testdateien (z. B. Sinustöne und eine handgeschriebene .txt).

## 8. Offene Fragen

- Liefert Chrome auf dem eigenen Android-Handy den SingStar-Empfänger als Stereo? (Testseite aus Schritt 1)
- Kann das eigene Handy Bild über USB-C ausgeben?
- Reicht die Genauigkeit der Tonhöhenerkennung im Browser bei Umgebungslärm (Party)?
- Wo liegt die Song-Bibliothek: lokal auf dem Abspielgerät oder auf dem Server?
