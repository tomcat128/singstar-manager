#!/usr/bin/env python3
"""Make short preview clips (video + sound) for the SingStar Manager from UltraStar song folders.

Concept: docs/song-previews.md. Runs on the DeskMini (Python 3 + ffmpeg only).

    make_previews.py [--src DIR ...] [--out DIR] [--dry-run] [--limit N] [--only TEXT] [--jobs N]

- Source: <src>/PS2|PS3/<Disc>/<Song>/ with the UltraStar .txt (folders under upscaling/ are ignored).
- One clip per song (songKey as in server/db.js); if a song is on several discs, PS3 wins over PS2.
- Start: #PREVIEWSTART, else #MEDLEYSTARTBEAT, else 1/4 of the song. Length: --seconds (default 20).
- Old PS2 videos stored as 640x512 are 4:3 pictures and become 640x480; PS3 videos stored as 720x576 are
  anamorphic 16:9 and become 640x360.
- Sound: --gesang DIR/<Song>.m4a (backing track + vocals) if present, else the song's own audio.
- Output: <out>/<sha1(songKey)[:16]>.mp4 and <out>/index.json. Unchanged clips are skipped.
- aliases.json (next to this script) adds index entries for songs spelled differently in the app.
"""
import argparse, hashlib, json, os, re, subprocess, sys, unicodedata
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

DEFAULT_SRC = "/run/media/tomcat/Transcend/SINGSTAR_ULTRASTAR"


def song_key(artist, title):
    """Same rule as songKey() in server/db.js: NFC, lower case, keep only letters and digits."""
    n = lambda v: "".join(ch for ch in unicodedata.normalize("NFC", str(v or "")).lower()
                          if unicodedata.category(ch)[0] in "LN")
    return f"{n(artist)}|{n(title)}"


def read_txt(path):
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "cp1252"):
        try:
            text = raw.decode(enc)
            break
        except UnicodeDecodeError:
            continue
    tags = {}
    for line in text.splitlines():
        if not line.startswith("#"):
            if line[:1] in (":", "*", "F", "R", "G", "-", "E", "P"):
                break
            continue
        k, _, v = line[1:].partition(":")
        tags.setdefault(k.strip().upper(), v.strip())
    return tags


def num(v):
    try:
        return float(str(v).replace(",", "."))
    except (TypeError, ValueError):
        return None


def probe_duration(f):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(f)],
                       capture_output=True, text=True)
    return num(r.stdout.strip())


def find_songs(srcs):
    songs = {}
    for src in srcs:
        for plat in ("PS3", "PS2"):
            base = Path(src) / plat
            if not base.is_dir():
                continue
            for txt in sorted(base.glob("*/*/*.txt")):
                folder = txt.parent
                t = read_txt(txt)
                if not t.get("ARTIST") or not t.get("TITLE"):
                    continue
                key = song_key(t["ARTIST"], t["TITLE"])
                if key in songs:  # PS3 is scanned first and wins; otherwise the first disc found
                    songs[key]["also"].append(str(folder))
                    continue
                songs[key] = {"key": key, "artist": t["ARTIST"], "title": t["TITLE"], "platform": plat,
                              "folder": str(folder), "tags": t, "also": []}
    return songs


def plan(s, seconds, gesang_dir):
    t, folder = s["tags"], Path(s["folder"])
    audio = folder / (t.get("AUDIO") or t.get("MP3") or "")
    if not audio.is_file():
        return None, "kein Ton"
    g = Path(gesang_dir) / (folder.name + ".m4a") if gesang_dir else None
    if g and g.is_file():
        audio = g
    video = folder / t["VIDEO"] if t.get("VIDEO") else None
    if video is not None and not video.is_file():
        video = None
    fix = None
    if video is not None:
        r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height",
                            "-of", "csv=p=0", str(video)], capture_output=True, text=True)
        # stored size -> real picture: old PS2 videos 640x512 are 4:3, PS3 videos 720x576 are anamorphic 16:9 (PAL DVD)
        fix = {"640,512": "640:480", "720,576": "640:360"}.get(r.stdout.strip())
    cover = folder / t["COVER"] if t.get("COVER") and (folder / t["COVER"]).is_file() else None
    dur = probe_duration(audio) or 0
    gap, bpm = num(t.get("GAP")) or 0, num(t.get("BPM"))
    if num(t.get("PREVIEWSTART")):
        start, rule = num(t["PREVIEWSTART"]), "previewstart"
    elif num(t.get("MEDLEYSTARTBEAT")) is not None and bpm:
        start, rule = gap / 1000 + num(t["MEDLEYSTARTBEAT"]) * 60 / (bpm * 4), "medley"
    else:
        start, rule = dur / 4, "viertel"
    if dur:
        start = max(0.0, min(start, dur - seconds - 0.5))
    vgap = num(t.get("VIDEOGAP")) or 0
    return {"audio": str(audio), "video": str(video) if video else None, "cover": str(cover) if cover else None,
            "start": round(start, 2), "vstart": round(start - vgap, 2), "rule": rule, "fix": fix,
            "vocals_added": bool(g and g.is_file())}, None


def encode(p, out, seconds):
    fade_v = f"fade=in:0:12,fade=out:st={seconds - 0.5}:d=0.5"
    scale = "scale='min(640,iw)':'min(480,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2"
    af = f"loudnorm=I=-16:TP=-1.5,afade=in:0:d=1,afade=out:st={seconds - 2}:d=2"
    tmp = out.with_suffix(".tmp.mp4")
    if p["video"]:
        vin = ["-ss", str(max(0, p["vstart"])), "-t", str(seconds), "-i", p["video"]]
        pad = f"tpad=start_duration={-p['vstart']}:start_mode=clone," if p["vstart"] < 0 else ""
        vf = pad + (f"scale={p['fix']},setsar=1" if p["fix"] else scale) + "," + fade_v
    elif p["cover"]:
        vin = ["-loop", "1", "-framerate", "25", "-t", str(seconds), "-i", p["cover"]]
        vf = scale + ",format=yuv420p," + fade_v
    else:
        vin = ["-f", "lavfi", "-t", str(seconds), "-i", "color=c=black:s=640x360:r=25"]
        vf = fade_v
    cmd = ["ffmpeg", "-v", "error", "-y", *vin, "-ss", str(p["start"]), "-t", str(seconds), "-i", p["audio"],
           "-map", "0:v:0", "-map", "1:a:0", "-vf", vf, "-t", str(seconds),
           "-c:v", "libx264", "-preset", "slow", "-crf", "26", "-maxrate", "800k", "-bufsize", "1600k",
           "-profile:v", "main", "-pix_fmt", "yuv420p", "-af", af, "-c:a", "aac", "-b:a", "128k", "-ac", "2",
           "-movflags", "+faststart", str(tmp)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0 or not tmp.exists():
        tmp.unlink(missing_ok=True)
        return r.stderr.strip()[-300:] or "ffmpeg-Fehler"
    os.replace(tmp, out)
    return None


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--src", action="append", help=f"song root with PS2/ and PS3/ (default {DEFAULT_SRC})")
    ap.add_argument("--out", default=str(Path.home() / "singstar-previews"))
    ap.add_argument("--gesang", default=str(Path.home() / "video-upscale-work" / "gesang"),
                    help="folder with <Song>.m4a incl. vocals (PS2 discs with a separate vocal track)")
    ap.add_argument("--seconds", type=float, default=20)
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--limit", type=int)
    ap.add_argument("--only", help="only songs whose folder name contains this text")
    ap.add_argument("--jobs", type=int, default=4)
    a = ap.parse_args()

    songs = find_songs(a.src or [DEFAULT_SRC])
    items = sorted(songs.values(), key=lambda s: s["folder"])
    if a.only:
        items = [s for s in items if a.only.lower() in s["folder"].lower()]
    if a.limit:
        items = items[:a.limit]
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    idx_path = out / "index.json"
    index = json.loads(idx_path.read_text()) if idx_path.exists() else {}

    rules, todo, problems = {}, [], []
    for s in items:
        p, err = plan(s, a.seconds, a.gesang)
        if err:
            problems.append(f"{err}: {s['folder']}")
            continue
        rules[p["rule"]] = rules.get(p["rule"], 0) + 1
        name = hashlib.sha1(s["key"].encode()).hexdigest()[:16] + ".mp4"
        entry = {"file": name, "artist": s["artist"], "title": s["title"], "platform": s["platform"],
                 "source": s["folder"], "start": p["start"], "rule": p["rule"], "seconds": a.seconds,
                 "vocals_added": p["vocals_added"], "fix": p["fix"], "audio_mtime": int(os.path.getmtime(p["audio"]))}
        old = index.get(s["key"])
        if old and (out / name).exists() and all(old.get(k) == entry[k] for k in ("source", "start", "seconds", "vocals_added", "fix", "audio_mtime")):
            continue
        todo.append((s, p, entry))

    print(f"{len(songs)} verschiedene Songs, ausgewählt {len(items)}, umzuwandeln {len(todo)}")
    print("Startpunkt-Regel:", ", ".join(f"{k} {v}" for k, v in sorted(rules.items())))
    for x in problems:
        print("PROBLEM", x)
    if a.dry_run:
        for s, p, e in todo[:15]:
            print(f"  {e['start']:7.2f}s {e['rule']:12} {'+Gesang ' if e['vocals_added'] else ''}{s['folder']}")
        return

    def work(job):
        s, p, entry = job
        err = encode(p, out / entry["file"], a.seconds)
        return s, entry, err

    done = 0
    with ThreadPoolExecutor(max_workers=a.jobs) as ex:
        for s, entry, err in ex.map(work, todo):
            if err:
                print(f"FEHLER {s['folder']}: {err}", flush=True)
                continue
            index[s["key"]] = entry
            done += 1
            if done % 25 == 0:
                idx_path.write_text(json.dumps(index, ensure_ascii=False, indent=0))
                print(f"{done}/{len(todo)}", flush=True)
    add_aliases(index)
    idx_path.write_text(json.dumps(index, ensure_ascii=False, indent=0))
    print(f"fertig: {done} Clips, index.json mit {len(index)} Einträgen")


def add_aliases(index):
    """aliases.json: songKey in the app -> songKey of the song folder, for songs spelled differently in the app."""
    p = Path(__file__).with_name("aliases.json")
    if not p.exists():
        return
    for app_key in [k for k, v in index.items() if v.get("alias_of")]:
        del index[app_key]
    for app_key, a in json.loads(p.read_text(encoding="utf-8")).items():
        src = index.get(a["clip"])
        if src and app_key not in index:
            index[app_key] = {**src, "alias_of": a["clip"]}


if __name__ == "__main__":
    sys.exit(main())
