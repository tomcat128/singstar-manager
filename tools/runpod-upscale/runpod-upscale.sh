#!/usr/bin/env bash
# Song-Videos auf einem gemieteten RunPod-Server hochskalieren und auf 60 fps bringen.
# Läuft zu Hause (z. B. auf dem DeskMini), NICHT über das Firmennetz.
# Anleitung: docs/runpod-upscaling.md
set -euo pipefail

usage() {
  cat <<'EOF'
Aufruf: runpod-upscale.sh [Optionen] root@IP VIDEO.mp4 [VIDEO.mp4 ...]

  -p PORT      SSH-Port des Pods (aus "SSH over exposed TCP")
  -i DATEI     privater SSH-Schlüssel (Standard: wie in ~/.ssh/config bzw. id_ed25519)
  --size BxH   feste Zielgröße für alle Videos (Standard: automatisch, siehe Doku)
  --install    Ergebnis gleich in die upscaling/-Ablage legen: Song-Ordner
               …/<PS2|PS3|PS4>/<Disc>/<Song>/ wird nach …/upscaling/<PS…>/<Disc>/<Song>/
               kopiert (Noten, Ton, Cover) und bekommt dort das neue Video unter dem
               alten Namen. Nur wenn die Länge passt. Das Original bleibt unverändert.

Ohne --install landet das Ergebnis als <Name>.runpod.mp4 neben dem Original.
Videos, die es in upscaling/ schon gibt, werden übersprungen.
Bei Abbruch einfach denselben Befehl noch einmal aufrufen: Fertiges wird übersprungen.
EOF
}

PORT=22
KEY=""
SIZE=""
INSTALL=0
while [ $# -gt 0 ]; do
  case "$1" in
    -p) PORT=$2; shift 2 ;;
    -i) KEY=$2; shift 2 ;;
    --size) SIZE=$2; shift 2 ;;
    --install) INSTALL=1; shift ;;
    -h|--help) usage; exit 0 ;;
    --) shift; break ;;
    -*) echo "Unbekannte Option: $1" >&2; usage >&2; exit 2 ;;
    *) break ;;
  esac
done
[ $# -ge 2 ] || { usage >&2; exit 2; }
HOST=$1
shift

TOOL_DIR=$(cd "$(dirname "$0")" && pwd)
TMP=$(mktemp -d)
trap 'ssh -O exit -o ControlPath="$TMP/cm" "$HOST" 2>/dev/null || true; rm -rf "$TMP"' EXIT

# Zielordner in der upscaling/-Ablage:
#   …/UltraStar/PS2/<Disc>/<Song>  ->  …/UltraStar/upscaling/PS2/<Disc>/<Song>
upscaling_dir() {
  [[ "$1" =~ ^(.*)/(PS[2-4])/(.+)$ ]] || return 1
  echo "${BASH_REMATCH[1]}/upscaling/${BASH_REMATCH[2]}/${BASH_REMATCH[3]}"
}

# Videos prüfen und jedem eine feste Kennung geben (Pfad + Größe + Änderungszeit)
FILES=()
IDS=()
for f in "$@"; do
  [ -f "$f" ] || { echo "Nicht gefunden: $f" >&2; exit 1; }
  case "$f" in *.mp4) ;; *) echo "Keine .mp4-Datei: $f" >&2; exit 1 ;; esac
  case "$f" in *.runpod.mp4) echo "Das ist schon ein Ergebnis: $f" >&2; exit 1 ;; esac
  abs=$(realpath "$f")
  case "$abs" in */upscaling/*) echo "Liegt schon in upscaling/: $f" >&2; exit 1 ;; esac
  if target=$(upscaling_dir "$(dirname "$abs")"); then
    if [ -e "$target/$(basename "$abs")" ]; then
      echo "Übersprungen (gibt es schon in upscaling/): $f" >&2
      continue
    fi
  elif [ "$INSTALL" = 1 ]; then
    echo "Für --install muss das Video unter …/PS2/, …/PS3/ oder …/PS4/ liegen: $f" >&2
    exit 1
  fi
  FILES+=("$abs")
  IDS+=("$(printf '%s|%s|%s' "$abs" "$(stat -c %s "$abs")" "$(stat -c %Y "$abs")" | sha1sum | cut -c1-12)")
done
[ ${#FILES[@]} -gt 0 ] || { echo "Nichts zu tun."; exit 0; }

# Neuer Pod = neuer Hostschlüssel: nur für diesen Lauf merken
SSH_OPTS=(-p "$PORT" -o StrictHostKeyChecking=accept-new -o UserKnownHostsFile="$TMP/known_hosts"
  -o ServerAliveInterval=30 -o ControlMaster=auto -o ControlPath="$TMP/cm" -o ControlPersist=300)
[ -n "$KEY" ] && SSH_OPTS+=(-i "$KEY")
rsh() { ssh "${SSH_OPTS[@]}" "$HOST" "$@"; }
RSYNC=(rsync -t --partial -e "ssh ${SSH_OPTS[*]}")

echo "== Verbinde mit $HOST (Port $PORT)"
R=$(rsh 'if [ -d /workspace ]; then echo /workspace/upscale; else echo "$HOME/upscale"; fi')
rsh "mkdir -p $R/tool $R/in $R/out && { command -v rsync >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq rsync >/dev/null; }; }"

echo "== Richte Server ein"
"${RSYNC[@]}" "$TOOL_DIR/upscale.py" "$TOOL_DIR/setup.sh" "$TOOL_DIR/start.sh" "$HOST:$R/tool/"
rsh "bash $R/tool/setup.sh"

echo "== Lade ${#FILES[@]} Video(s) hoch"
for k in "${!FILES[@]}"; do
  echo "   ${FILES[$k]}"
  rsh "mkdir -p $R/in/${IDS[$k]}"
  "${RSYNC[@]}" "${FILES[$k]}" "$HOST:$R/in/${IDS[$k]}/video.mp4"
done

echo "== Wandle um"
START_ARGS=""
[ -n "$SIZE" ] && START_ARGS="--size $SIZE"
rsh "bash $R/tool/start.sh $START_ARGS"
last=""
while :; do
  if ! st=$(rsh "cd $R; if [ -f job.exit ]; then echo EXIT \$(cat job.exit); elif kill -0 \$(cat job.pid) 2>/dev/null; then echo RUN; else echo DEAD; fi; tail -n 1 job.log" 2>/dev/null); then
    echo "   (Verbindung unterbrochen, neuer Versuch in 30 s; die Umwandlung läuft auf dem Server weiter)"
    sleep 30
    continue
  fi
  state=$(head -n 1 <<<"$st")
  line=$(tail -n 1 <<<"$st")
  [ "$line" != "$last" ] && echo "   $line" && last=$line
  case "$state" in
    RUN) sleep 30 ;;
    "EXIT 0") break ;;
    EXIT*|DEAD)
      echo "!! Umwandlung abgebrochen ($state). Letzte Zeilen von job.log:" >&2
      rsh "tail -n 30 $R/job.log" >&2 || true
      echo "!! Fertige Videos werden trotzdem geholt." >&2
      break ;;
  esac
done

echo "== Hole Ergebnisse"
dur() { ffprobe -v error -show_entries format=duration -of csv=p=0 "$1"; }
missing=0
for k in "${!FILES[@]}"; do
  src=${FILES[$k]}
  new=${src%.mp4}.runpod.mp4
  if ! rsh "test -f $R/out/${IDS[$k]}/video.mp4"; then
    echo "   FEHLT: $src" >&2
    missing=$((missing + 1))
    continue
  fi
  "${RSYNC[@]}" "$HOST:$R/out/${IDS[$k]}/video.mp4" "$new"
  d_old=$(dur "$src")
  d_new=$(dur "$new")
  ok=$(awk -v a="$d_old" -v b="$d_new" 'BEGIN { d = a - b; if (d < 0) d = -d; print (d <= 0.1) ? 1 : 0 }')
  LC_ALL=C printf '   %s\n     Länge %.2f s -> %.2f s %s\n' "$new" "$d_old" "$d_new" "$([ "$ok" = 1 ] && echo OK || echo '!! ABWEICHUNG')"
  if [ "$INSTALL" = 1 ]; then
    target=$(upscaling_dir "$(dirname "$src")")
    if [ "$ok" != 1 ]; then
      echo "     nicht abgelegt (Länge weicht ab)"
    elif [ -e "$target/$(basename "$src")" ]; then
      echo "     nicht abgelegt: gibt es schon in $target"
    else
      mkdir -p "$target"
      # alle Dateien des Song-Ordners außer dem alten Video und Ergebnissen
      for g in "$(dirname "$src")"/*; do
        [ -f "$g" ] || continue
        case "$g" in "$src"|*.runpod.mp4) continue ;; esac
        [ -e "$target/$(basename "$g")" ] || cp --preserve=timestamps "$g" "$target/"
      done
      mv -n "$new" "$target/$(basename "$src")"
      echo "     abgelegt in $target"
    fi
  fi
done

echo
[ "$missing" = 0 ] || echo "!! $missing Video(s) fehlen. Befehl noch einmal aufrufen, um es erneut zu versuchen." >&2
echo "Fertig. Wenn nichts mehr umzuwandeln ist: Pod in RunPod beenden (Terminate), sonst kostet er weiter."
[ "$missing" = 0 ]
