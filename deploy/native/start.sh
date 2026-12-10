#!/bin/bash
# Startet den SingStar Manager ohne Docker, falls er nicht läuft.
# Erwartete Ordnerstruktur (alles in einem Ordner):
#   singstar/
#     app/           <- dieses Repo (git clone)
#     data/          <- Datenbank, Log, PID (wird angelegt)
#     singstar.env   <- Konfiguration (siehe env.example), chmod 600
# Gedacht für Cron:
#   @reboot     /pfad/singstar/app/deploy/native/start.sh
#   */5 * * * * /pfad/singstar/app/deploy/native/start.sh
# Pfad der env-Datei über SSM_ENV überschreibbar.
APP="$(cd "$(dirname "$0")/../.." && pwd)"
BASE="$(dirname "$APP")"
ENV_FILE="${SSM_ENV:-$BASE/singstar.env}"
set -a; . "$ENV_FILE"; set +a
DATA_DIR="${DATA_DIR:-$BASE/data}"
export DATA_DIR
PIDFILE="$DATA_DIR/app.pid"
mkdir -p "$DATA_DIR"
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then exit 0; fi
cd "$APP"
nohup node --disable-warning=ExperimentalWarning server/server.js >> "$DATA_DIR/app.log" 2>&1 &
echo $! > "$PIDFILE"
