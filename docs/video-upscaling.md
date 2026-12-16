# Hochskalierte Song-Videos (UltraStar)

Liste der Songs, deren Video nach der Konvertierung nachträglich hochskaliert und/oder auf eine höhere Bildrate gebracht wurde.

## Verfahren

- **Upscaling:** Real-ESRGAN, Modell `realesr-general-x4v3` (×4, danach auf ×2 verkleinert), entweder mit PyTorch auf der CPU (ca. 1 s pro Bild) oder mit `realesrgan-ncnn-vulkan` auf der Radeon 780M (ca. 0,5 s pro Bild; Modell mit `pth2ncnn.py` umgewandelt, Abweichung zur CPU-Fassung ca. 50 dB PSNR, also nicht sichtbar).
- **Bildrate:** RIFE v4.6 (`rife-ncnn-vulkan`, Release 20221029) auf der Radeon 780M per Vulkan. 25 fps → 60 fps.
- **Seitenverhältnis:** bleibt wie im Original. PS2: 640×336 → 1280×672 (keine Balken, nichts beschnitten). PS3: 720×404 → 1280×720 (beides ≈16:9, Abweichung 0,2 %).
- **Kodierung:** H.264, CRF 18, `-preset slow`, BT.709, ohne Tonspur (auch bei PS3-Videos, die im Original eine ungenutzte Tonspur haben). Der Ton bleibt wie bei allen Songs in der eigenen `.m4a` (`#MP3:`), die Notendatei bleibt unverändert.
- **Ablage (seit 14.12.2026):** Die Original-Songs bleiben unverändert. Die hochskalierte Fassung liegt als kompletter Song-Ordner (Noten, Ton, Cover, neues Video) in einem parallelen Verzeichnis `upscaling/`, gegliedert wie die Originale: `upscaling/PS2/<Disc>/<Song>/` bzw. `upscaling/PS3/…`.
- **Ordner `upscaling/Videos/` (seit 16.12.2026):** jedes hochskalierte Video zusätzlich als `<Song>.mp4` mit Tonspur (Video und `.m4a` ohne Neukodierung zusammengelegt), flach ohne PS2/PS3-Unterordner, zum Anschauen. Erzeugt mit `~/tools/video-upscale/make_videos.sh` (überspringt vorhandene; läuft am Ende von `queue_run.sh` automatisch, nach RunPod-Läufen von Hand aufrufen). Ton mit Gesang: Nur auf SingStar (DE) (PS2) und bei Bananarama – Venus (Party DE) liegt der Gesang auf einer eigenen Spur, die die UltraStar-`.m4a` nicht enthält. Dafür holt `~/tools/video-upscale/gesang_aus_dump.sh ARCHIV SONG…` die Gesangsspur aus dem Dump auf der Verbatim und mischt sie nach `~/video-upscale-work/gesang/<Song>.m4a`; `make_videos.sh` nimmt diese Fassung dann für `Videos/`. Bei allen anderen bisher geprüften PS2-Discs ist der Gesang schon in der Tonspur.
- **4:3-Videos (PS2 640×512):** Das Bild ist eigentlich 4:3, nicht 5:4. Ab 16.12.2026 deshalb auf 1280×960 (RunPod `--size 1280x960`); Major Tom, Sie Ist Weg und Rock Me Amadeus liegen noch in 1280×1024.
- **Orte:** `~/UltraStar/upscaling/…` und `Transcend/SINGSTAR_ULTRASTAR/upscaling/…` (je nachdem, wo der Song liegt). Vorher lag das Original als `<Name>.mp4.backup` neben dem ersetzten Video; das ist zurückgebaut.
- **Werkzeug:** `~/tools/video-upscale/upscale_song_gpu.sh QUELLE.mp4 ZIEL.mp4 [BREITE HÖHE]` (Grafik) bzw. `upscale_song.sh` (CPU) (Zwischenbilder in `~/video-upscale-work`, werden danach gelöscht)
- **Rechner:** DeskMini X600 mit Radeon 780M (dort liegen auch die Werkzeuge). Dauer: ca. 1–1,5 h pro Song mit 3,5 min. Auf dem Laptop (i9-13950HX, nur Intel-Grafik) wären es geschätzt 2,5–4 h, deshalb dort nicht.
- **Alternative: gemieteter Server (RunPod)** mit Nvidia-Grafikkarte, geschätzt 10–15 min pro Song für wenige Cent. Anleitung und Skripte: [runpod-upscaling.md](runpod-upscaling.md), `tools/runpod-upscale/`.
- **Eigene Grafikkarte (eGPU)** am DeskMini, Stand 16.12.2026: per USB4 (nur DeskMini-Fassung ab 2025) oder M.2→OCuLink möglich, aber Grafikkarten sind gerade sehr teuer (RX 9060 XT 16 GB ca. 680–725 €, RTX 5060 ca. 500 €). Erst einmal nicht.

## Liste

Stand „vorgemerkt“: noch nicht begonnen. Die Disc stammt aus dem Katalog; „?“ heißt, dass es den Song auf mehreren Discs gibt bzw. dass Auflösung und Pfad noch am DeskMini geprüft werden müssen.

| Datum | Disc | Song | Vorher | Nachher | Stand |
|---|---|---|---|---|---|
| 13.12.2026 | SingStar Summer Party (NL), PS2 | 2 Unlimited – No Limit | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (Festplatte + Transcend) |
| 13.12.2026 | SingStar 90s (DE), PS2 | Aqua – Barbie Girl | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 13.12.2026 | SingStar Deutsch Rock-Pop (DE), PS2 | Buddy – Ab In Den Süden 2004 | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 13.12.2026 | SingStar (DE), PS3 | Junior Senior – Move Your Feet | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 13.12.2026 | SingStar (US), PS3 | Beck – Loser | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/`, Sync geprüft (Ergebnis nur auf Transcend) |
| 14.12.2026 | SingStar Party (DE), PS2 | Buggles – Video Killed The Radio Star | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 14.12.2026 | SingStar Schlager (DE), PS2 | Juliane Werding – Am Tag Als Conny Kramer Starb | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 14.12.2026 | SingStar (DE), PS2 | Peter Schilling – Major Tom | 640×512 (4:3), 25 fps | 1280×1024, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar ABBA (EU), PS3 | ABBA – Money, Money, Money | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Après Ski (DE), PS2 | E.A.V. – Ding Dong | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Summer Party (DE), PS2 | Faith No More – Easy | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar (DE), PS2 | Fantastischen Vier – Sie Ist Weg | 640×512 (4:3), 25 fps | 1280×1024, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Made In Germany (DE), PS3 | Lucilectric – Mädchen | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Made In Germany (DE), PS3 | Scorpions – Send Me An Angel | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Rocks! (DE), PS2 | Selig – Ist Es Wichtig | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Deutsch Rock-Pop (DE), PS2 | Tokio Hotel – Durch Den Monsun | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar (DE), PS3 | Weezer – Buddy Holly | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar ABBA (EU), PS3 | ABBA – Knowing Me, Knowing You | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Deutsch Rock-Pop Vol. 2 (DE), PS2 | Die Moulinettes – Herr Rossi Sucht das Glück | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar (DE), PS2 | Falco – Rock Me Amadeus | 640×512 (4:3), 25 fps | 1280×1024, 60 fps | in `upscaling/`, Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Rocks! (DE), PS2 | Matthias Reim – Verdammt, Ich Lieb Dich | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Legends (DE), PS2 | Lynyrd Skynyrd – Sweet Home Alabama | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar 80s (DE), PS2 | Modern Talking – Cheri Cheri Lady | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar The Dome (DE), PS2 | Pur – Abenteuerland | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Vol. 2 (US), PS3 | Phantom Planet – California | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Amped (DE), PS2 | Soul Asylum – Runaway Train | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar 90s (US), PS2 | Soundgarden – Black Hole Sun | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Fussballhits (DE), PS3 | Sportfreunde Stiller – 54, '74, '90, 2010 | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Deutsch Rock-Pop Vol. 2 (DE), PS2 | 2raumwohnung – 36 Grad | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar (DE), PS2 | A-ha – Take On Me | 640×512 (4:3), 25 fps | 1280×960 (4:3), 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Party (DE), PS2 | Bananarama – Venus | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Die Toten Hosen (DE), PS2 | Die Toten Hosen – Hier Kommt Alex | 640×336, 25 fps | 1280×672, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar ABBA (EU), PS3 | ABBA – Dancing Queen | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar ABBA (EU), PS3 | ABBA – Gimme! Gimme! Gimme! (A Man After Midnight) | 720×404, 25 fps | 1280×720, 60 fps | in `upscaling/` (RunPod), Sync geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar ABBA (EU), PS3 | ABBA – Mamma Mia | 720×404, 25 fps | 1280×720, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar ABBA (EU), PS3 | ABBA – Waterloo | 720×404, 25 fps | 1280×720, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Amped (US), PS2 | Alice In Chains – Would | 640×336, 25 fps | 1280×672, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Amped (DE), PS2 | Beatsteaks – Cut Off The Top | 640×336, 25 fps | 1280×672, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar 80s (DE), PS2 | Billy Joel – Uptown Girl | 640×336, 25 fps | 1280×672, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar The Dome (DE), PS2 | Die Fantastischen Vier – Geboren | 640×336, 25 fps | 1280×672, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Made In Germany (DE), PS3 | Die Fantastischen Vier – Die Da!! | 720×404, 25 fps | 1280×720, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Vol 2 (DE), PS3 | Die Fantastischen Vier – IchIsIchIsIchIsIch | 720×404, 25 fps | 1280×720, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Made In Germany (DE), PS3 | Die Prinzen – Millionär | 720×404, 25 fps | 1280×720, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar Deutsch Rock-Pop Vol. 2 (DE), PS2 | Die Prinzen – Alles Nur Geklaut | 640×336, 25 fps | 1280×672, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
| 16.12.2026 | SingStar (DE), PS3 | Fools Garden – Lemon Tree | 720×404, 25 fps | 1280×720, 60 fps | vorgemerkt, Pfad und Auflösung geprüft (nur auf Transcend) |
