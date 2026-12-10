#!/bin/bash
# Startet den SingStar Manager ohne Docker, falls er nicht läuft.
# Gedacht für Cron:
#   @reboot     /pfad/zu/start.sh
#   */5 * * * * /pfad/zu/start.sh
# Konfiguration in einer env-Datei (siehe env.example), Pfad über SSM_ENV überschreibbar.
APP="$(cd "$(dirname "$0")/../.." && pwd)"
ENV_FILE="${SSM_ENV:-$APP/../singstar-manager.env}"
set -a; . "$ENV_FILE"; set +a
DATA_DIR="${DATA_DIR:-$APP/data}"
PIDFILE="$DATA_DIR/app.pid"
mkdir -p "$DATA_DIR"
if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then exit 0; fi
cd "$APP"
nohup node --disable-warning=ExperimentalWarning server/server.js >> "$DATA_DIR/app.log" 2>&1 &
echo $! > "$PIDFILE"
