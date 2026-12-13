# Hochskalierte Song-Videos (UltraStar)

Liste der Songs, deren Video nach der Konvertierung nachträglich hochskaliert und/oder auf eine höhere Bildrate gebracht wurde.

## Verfahren

- **Upscaling:** Real-ESRGAN, Modell `realesr-general-x4v3` (×4, danach auf ×2 verkleinert), entweder mit PyTorch auf der CPU (ca. 1 s pro Bild) oder mit `realesrgan-ncnn-vulkan` auf der Radeon 780M (ca. 0,5 s pro Bild; Modell mit `pth2ncnn.py` umgewandelt, Abweichung zur CPU-Fassung ca. 50 dB PSNR, also nicht sichtbar).
- **Bildrate:** RIFE v4.6 (`rife-ncnn-vulkan`, Release 20221029) auf der Radeon 780M per Vulkan. 25 fps → 60 fps.
- **Seitenverhältnis:** bleibt wie im Original. PS2: 640×336 → 1280×672 (keine Balken, nichts beschnitten).
- **Kodierung:** H.264, CRF 18, `-preset slow`, BT.709, ohne Tonspur. Der Ton bleibt wie bei allen Songs in der eigenen `.m4a` (`#MP3:`), die Notendatei bleibt unverändert.
- **Sicherung:** Das Original-Video liegt im selben Song-Ordner als `<Name>.mp4.backup`. Zum Zurückholen die Endung `.backup` entfernen.
- **Orte:** `~/UltraStar/PS2/…` und `Transcend/SINGSTAR_ULTRASTAR/PS2/…` (je nachdem, wo der Song liegt)
- **Werkzeug:** `~/tools/video-upscale/upscale_song_gpu.sh QUELLE.mp4 ZIEL.mp4 [BREITE HÖHE]` (Grafik) bzw. `upscale_song.sh` (CPU) (Zwischenbilder in `~/video-upscale-work`, werden danach gelöscht)

## Liste

| Datum | Disc | Song | Vorher | Nachher | Stand |
|---|---|---|---|---|---|
| 13.12.2026 | SingStar Summer Party (NL), PS2 | 2 Unlimited – No Limit | 640×336, 25 fps | 1280×672, 60 fps | in Arbeit |
| 13.12.2026 | SingStar 90s (DE), PS2 | Aqua – Barbie Girl | 640×336, 25 fps | 1280×672, 60 fps | in Warteschlange (nur auf Transcend) |
| 13.12.2026 | SingStar Deutsch Rock-Pop (DE), PS2 | Buddy – Ab In Den Süden 2004 | 640×336, 25 fps | 1280×672, 60 fps | in Warteschlange (nur auf Transcend) |
