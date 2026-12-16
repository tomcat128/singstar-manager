# Song-Videos auf einem gemieteten Server umwandeln (RunPod)

Hochskalieren (Real-ESRGAN) und 25 → 60 fps (RIFE 4.6) auf einem stundenweise gemieteten Server mit Nvidia-Grafikkarte statt auf dem DeskMini. Gleiche Modelle und Einstellungen wie in [video-upscaling.md](video-upscaling.md).

| | DeskMini X600 (Radeon 780M) | RunPod, RTX 4090 (Schätzung) |
|---|---|---|
| Song mit 3,5 min | 1–1,5 h (gemessen) | ca. 3–4 min (gemessen) |
| Kosten | Strom | ca. 0,05–0,25 $ pro Song |

Stand 16.12.2026. Gemessen am 16.12.2026 auf RunPod Secure Cloud, RTX 4090: 71–79 Ausgabebilder/s, also Selig – Ist Es Wichtig (3:46, PS2) in knapp 3 min und Scorpions – Send Me An Angel (4:29, PS3) in knapp 4 min. Der ganze Lauf mit Einrichtung, Hochladen und Herunterladen dauerte für beide Songs 12 min.

## Welcher Anbieter

Empfehlung: **RunPod, Secure Cloud**. Die Skripte sind dafür gebaut.

| Rang | Anbieter | Warum | Preis RTX 4090 (ca.) |
|---|---|---|---|
| **1** | **RunPod, Secure Cloud** | Die Rechner stehen in Rechenzentren, nicht bei Privatleuten. Die Vorlage „RunPod PyTorch“ passt direkt, abgerechnet wird sekundengenau. | 0,69–0,89 $/h, also etwa 0,10–0,25 $ pro Song |
| 2 | RunPod, Community Cloud | Gleiche Bedienung, billiger. Die Rechner gehören aber Privatleuten, und nicht jeder Pod hat eine öffentliche IP-Adresse („SSH over exposed TCP“). | ca. 0,34 $/h |
| 3 | Vast.ai | Am billigsten. Ein Marktplatz mit stark schwankender Qualität, die Rechner gehören meist Privatleuten. Die Skripte sollten auch dort laufen (SSH plus PyTorch-Image), sind dort aber nicht getestet. | 0,20–0,50 $/h |

Nicht geeignet:

- **Hetzner GPU-Server**: nur monatlich mit Einrichtungsgebühr. Das lohnt sich erst bei wochenlangem Dauerbetrieb.
- **Google Colab, Kaggle**: Die Sitzungen brechen ab, und Dateien müssen umständlich hin- und herkopiert werden. Die Skripte passen dort nicht.
- **Replicate, Topaz-Cloud**: teurer, anderes Verfahren, nicht vergleichbar mit den bisherigen Songs.

Warum Secure Cloud trotz Aufpreis: Pro Song spart man mit Community Cloud oder Vast.ai nur Cent-Beträge. Dafür lägen die urheberrechtlich geschützten Videos auf den Rechnern fremder Privatleute.

Die Preise stammen von Vergleichsseiten mit Stand Mitte bis Ende 2026 (z. B. [RunPod-Preise](https://www.runpod.io/gpu-cloud/pricing), [Vast.ai-Preisübersicht](https://vast.ai/blog/how-much-does-it-cost-to-rent-a-gpu-in-the-cloud), [Vergleich RunPod/Lambda/Vast.ai 2026](https://tech-insider.org/runpod-vs-lambda-vs-vast-ai-2026/)). Vor dem Start auf der RunPod-Preisseite nachsehen.

## Was man braucht (Zugangsdaten)

Claude braucht **keine** Zugangsdaten. Alles läuft über deinen eigenen Rechner und dein eigenes RunPod-Konto.

1. **RunPod-Konto** auf runpod.io (E-Mail oder Google-Anmeldung).
2. **Guthaben**: unter *Billing* vorab aufladen, z. B. 10 $ (Kreditkarte). RunPod rechnet sekundengenau ab, solange ein Pod läuft.
3. **SSH-Schlüssel** auf dem Rechner, von dem aus du arbeitest (DeskMini):
   ```
   ls ~/.ssh/id_ed25519.pub || ssh-keygen -t ed25519 -C runpod
   cat ~/.ssh/id_ed25519.pub
   ```
   Den Inhalt der `.pub`-Datei (öffentlicher Schlüssel, eine Zeile) in RunPod unter *Settings → SSH Public Keys* eintragen. Den privaten Schlüssel (`id_ed25519` ohne `.pub`) nie weitergeben.
4. Ein RunPod-**API-Schlüssel** ist **nicht** nötig. Pods werden über die Website gestartet und beendet.

## Wichtig vorab

- **Nur von zu Hause** starten, nicht über das Firmennetz: Die Song-Videos werden hochgeladen.
- Die Videos sind urheberrechtlich geschützt. Sie liegen nur für die Umwandlung auf dem gemieteten Server. Danach den Pod **beenden (Terminate)**, dann werden auch die Dateien gelöscht.
- Ein Pod kostet, solange er existiert. *Stop* hält ihn nur an, der Speicher kostet weiter. Immer **Terminate**.

## Pod starten

1. In RunPod *Pods → Deploy*.
2. **Secure Cloud** wählen. Die Rechner stehen dort in Rechenzentren. *Community Cloud* ist billiger, die Rechner gehören aber Privatleuten.
3. Grafikkarte: **RTX 4090**. Eine RTX 3090, 4080 oder 5090 geht genauso. Mehr als eine Grafikkarte bringt nichts.
4. Vorlage (*Template*): **RunPod PyTorch** (2.x, mit CUDA). PyTorch, Python und numpy sind dort schon dabei.
5. Speicher: **Container Disk etwa 30 GB**. Das reicht für Dutzende Songs, ein Song braucht grob 0,5 GB für Original plus Ergebnis. **Kein Network Volume** anlegen: Es kostet monatlich, auch wenn kein Pod läuft.
   Die Meldung „Nothing mounted at the template's path … recommends 30 GB of persistent storage at /workspace“ kann man ignorieren. Ohne `/workspace` legt das Skript alles unter `/root/upscale` ab. Dauerhafter Speicher ist unnötig, weil der Pod nach dem Lauf ohnehin beendet wird.
   Wer trotzdem `/workspace` möchte, stellt in der Pod-Konfiguration eine **Volume Disk** des Pods ein (20–30 GB). Sie wird beim Terminate mitgelöscht.
6. *Deploy* und warten, bis der Pod läuft.
7. Auf *Connect* klicken und die Zeile **„SSH over exposed TCP“** kopieren, z. B.
   ```
   ssh root@203.0.113.7 -p 22045 -i ~/.ssh/id_ed25519
   ```
   Daraus brauchst du `root@IP` und den Port. Die andere Zeile (`…@ssh.runpod.io`) funktioniert **nicht**, weil sie keine Dateiübertragung kann. Fehlt „SSH over exposed TCP“, hat der Pod keine öffentliche IP-Adresse. Dann einen anderen Pod wählen.

## Umwandeln

Auf dem DeskMini, im geklonten Repo:

```
tools/runpod-upscale/runpod-upscale.sh -p 22045 --install root@203.0.113.7 \
  "/media/…/SINGSTAR_ULTRASTAR/PS2/<Disc>/<Song>/<Song>.mp4" \
  "/media/…/SINGSTAR_ULTRASTAR/PS3/<Disc>/<Song>/<Song>.mp4"
```

Die Videos müssen in der üblichen Gliederung `…/PS2|PS3|PS4/<Disc>/<Song>/` liegen, also auf der Festplatte unter `~/UltraStar/` oder auf der Transcend unter `SINGSTAR_ULTRASTAR/`.

Das Skript

1. verbindet sich mit dem Pod und richtet ihn ein: ffmpeg, rsync und die Modelle, mit Prüfsumme;
2. lädt die Videos hoch;
3. startet die Umwandlung im Hintergrund auf dem Pod (läuft weiter, wenn die Verbindung abreißt) und zeigt alle 30 s den Fortschritt;
4. holt die Ergebnisse als `<Name>.runpod.mp4` neben das Original und vergleicht die Länge (höchstens 0,1 s Unterschied).

Mit **`--install`** legt es das Ergebnis gleich in die `upscaling/`-Ablage (siehe [video-upscaling.md](video-upscaling.md), seit 14.12.2026):

- Der Song-Ordner `…/PS2/<Disc>/<Song>/` wird nach `…/upscaling/PS2/<Disc>/<Song>/` kopiert, mit Noten, Ton, Cover und allen anderen Dateien darin.
- Dort bekommt das neue Video den Namen des alten.
- Der Original-Ordner bleibt unverändert.
- Abgelegt wird nur, wenn die Länge stimmt.

Gibt es das Video in `upscaling/` schon, wird es gar nicht erst hochgeladen. Videos, die selbst in `upscaling/` liegen, werden abgelehnt. So kann nichts zweimal hochskaliert werden.

Weitere Optionen:

- `-i ~/.ssh/anderer_schluessel`: anderer SSH-Schlüssel.
- `--size 1280x720`: feste Zielgröße für alle Videos. Ohne diese Option gilt: doppelte Größe, höchstens 1280 breit, fast 16:9 wird 1280×720. Also PS2 640×336 → 1280×672, PS2 in 4:3 640×512 → 1280×1024 und PS3 720×404 → 1280×720.

**Abgebrochen?** Denselben Befehl noch einmal aufrufen. Schon Hochgeladenes und schon Umgewandeltes wird übersprungen, ein laufender Job wird nicht doppelt gestartet.

**Danach:**

1. Sync im Spiel bzw. in UltraStar prüfen, wie bisher.
2. In [video-upscaling.md](video-upscaling.md) in die Liste eintragen (Stand z. B. „in `upscaling/` (RunPod), Sync geprüft“). Die dort als „zurückgestellt“ markierten Songs sind gute Kandidaten.
3. Pod in RunPod **beenden (Terminate)**.

## Was auf dem Pod passiert

Dateien in `tools/runpod-upscale/`:

| Datei | Läuft auf | Zweck |
|---|---|---|
| `runpod-upscale.sh` | DeskMini | Hochladen, Starten, Warten, Herunterladen, Ablegen in `upscaling/` |
| `setup.sh` | Pod | ffmpeg/rsync installieren, Modelle laden und prüfen, Grafikkarte prüfen |
| `start.sh` | Pod | `upscale.py` im Hintergrund starten (`job.log`, `job.pid`, `job.exit`) |
| `upscale.py` | Pod | die eigentliche Umwandlung |

Auf dem Pod liegt alles unter `/workspace/upscale/` bzw., ohne Volume, unter `/root/upscale/`: `in/<Kennung>/video.mp4` und `out/<Kennung>/video.mp4`. Die Kennung wird aus Pfad, Größe und Änderungszeit des Originals gebildet. Das Protokoll steht in `job.log`. Zum Nachsehen: `ssh root@IP -p PORT tail -f /root/upscale/job.log` (bzw. `/workspace/upscale/job.log`).

`upscale.py` arbeitet ohne Zwischenbilder auf der Festplatte: ffmpeg dekodiert → Real-ESRGAN (×4) → Verkleinern auf die Zielgröße → RIFE → ffmpeg kodiert. Alles läuft gleichzeitig.

- **Real-ESRGAN** `realesr-general-x4v3` in PyTorch (fp16), mit Randspiegelung wie im Original-Tool (`pre_pad` 10). `--denoise` ist 1.0, das Modell läuft also unverändert, wie bisher.
- **Verkleinern** von ×4 auf die Zielgröße: bikubisch mit Antialiasing (PyTorch). Das Original-Tool von Real-ESRGAN nimmt dafür Lanczos (OpenCV). Der Unterschied ist sehr klein, aber nicht null.
- **RIFE 4.6** in PyTorch, Modellcode und Gewichte aus vs-rife (gleiche Gewichte wie `rife-v4.6` in rife-ncnn-vulkan). Ausgabebild *n* liegt bei Quellposition *n* · 25/60. Volle Bilder werden unverändert übernommen, dazwischen rechnet RIFE.
- **Kodierung**: H.264 (libx264), CRF 18, `-preset slow`, yuv420p, BT.709 (Matrix, Primärfarben, Übertragung, TV-Bereich), ohne Tonspur, `+faststart`.

Warum PyTorch statt der ncnn-Vulkan-Programme vom DeskMini: In den Docker-Containern von RunPod fehlt oft Vulkan, CUDA ist dagegen immer da.

## Noch offen

- Ergebnis einmal mit einem auf dem DeskMini umgewandelten Song vergleichen. Dafür das Original eines Songs, der schon in `upscaling/` liegt, umwandeln. Das geht nur mit einer Kopie außerhalb der Ablage, weil das Skript Songs mit vorhandener `upscaling/`-Fassung überspringt. Ohne `--install` umwandeln und beide Videos nebeneinander ansehen. Die Skripte vom DeskMini (`~/tools/video-upscale/`) liegen nicht im Repo, deshalb ist nicht sicher, wie dort von ×4 auf ×2 verkleinert wird.

## Getestet

Am 16.12.2026 auf einem Laptop ohne Grafikkarte (`--cpu`) getestet. Verwendet wurden selbst erzeugte Testvideos (ffmpeg `testsrc2`, 640×336 und 720×404, 25 fps) in einer nachgebauten Ordnerstruktur `UltraStar/PS2|PS3/<Disc>/<Song>/` mit Noten, Ton und Cover. Ein Ersatz-`ssh` hat die Befehle lokal ausgeführt.

- Ausgabe 1280×672 bzw. 1280×720, 60 fps, BT.709, keine Tonspur, Länge gleich
- Zwischenbilder gleichmäßig, keine doppelten Bilder
- `--install`: kompletter Song-Ordner in `upscaling/`, Original unverändert; erneuter Aufruf überspringt, Videos aus `upscaling/` werden abgelehnt

Am 16.12.2026 auf einem echten Pod getestet (Secure Cloud, RTX 4090, Vorlage RunPod PyTorch 2.8, 30 GB Container Disk), vom DeskMini aus mit `-i ~/.ssh/id_rsa`: Scorpions – Send Me An Angel (PS3) und Selig – Ist Es Wichtig (PS2). Ausgabe 1280×720 bzw. 1280×672, 60 fps, BT.709, Länge gleich, mit `check_sync.sh` höchstens 1/60 s Versatz. Die Original-Ordner sind unverändert, `.runpod.mp4` wird nach dem Ablegen entfernt.
