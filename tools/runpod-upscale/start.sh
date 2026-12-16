#!/usr/bin/env bash
# Startet upscale.py auf dem Server im Hintergrund, so dass die Umwandlung
# weiterläuft, wenn die SSH-Verbindung abreißt. Argumente gehen an upscale.py.
# Wird von runpod-upscale.sh aufgerufen.
cd "$(dirname "$0")/.." || exit 1
if [ -f job.pid ] && kill -0 "$(cat job.pid)" 2>/dev/null; then
  echo "Umwandlung läuft bereits"
  exit 0
fi
rm -f job.exit
nohup bash -c 'python3 -u tool/upscale.py in out "$@"; echo $? > job.exit' _ "$@" \
  > job.log 2>&1 < /dev/null &
echo $! > job.pid
echo "Umwandlung gestartet"
