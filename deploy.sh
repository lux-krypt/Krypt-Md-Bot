#!/usr/bin/env bash
# Lux Krypt Md — production supervisor
# Keeps the bot running: auto-restart on crash, single-instance lock, logs.
# Usage: ./deploy.sh start|stop|status|logs

# Portable: resolve the directory this script lives in (turnkey deploys).
APP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LOG="$APP_DIR/bot.log"
PIDFILE="$APP_DIR/.bot.pid"
LOCK="$APP_DIR/.bot.lock"

start() {
  if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    echo "Already running (pid $(cat "$PIDFILE"))"; exit 0
  fi
  (
    flock -n 9 || { echo "Another instance holds the lock"; exit 1; }
    cd "$APP_DIR" || exit 1
    while true; do
      echo "[$(date)] Bot starting..." >> "$LOG"
      # Clear stale config vars so the bot re-reads fresh values from .env
      # (dotenv does not override pre-existing environment variables)
      unset PAIRING_NUMBER SESSION_ID NAME GITHUB_TOKEN GIPHY_API_KEY DASHBOARD_ADMIN_HASH DASHBOARD_ADMIN_TOKEN
      node index.js >> "$LOG" 2>&1
      RC=$?
      echo "[$(date)] Bot exited (code $RC)" >> "$LOG"
      # If bot went idle because it's unpaired, wait for PAIRING_NUMBER to be set
      if grep -q '"status": "unpaired"' "$APP_DIR/data/bot-status.json" 2>/dev/null; then
        echo "[$(date)] Waiting for PAIRING_NUMBER (unpaired)..." >> "$LOG"
        until grep -qE '^PAIRING_NUMBER=[0-9]+' "$APP_DIR/.env" 2>/dev/null; do sleep 5; done
        echo "[$(date)] PAIRING_NUMBER set — restarting bot" >> "$LOG"
        rm -f "$APP_DIR/data/bot-status.json"
      fi
      # 200ms — a pairing click kills the child and the fresh code must meet the
      # 5s display target, so respawn immediately instead of idling a full second.
      sleep 0.2
    done
  ) 9> "$LOCK" &
  echo $! > "$PIDFILE"
  echo "Supervisor started (pid $!). Log: $LOG"
}

stop() {
  if [ -f "$PIDFILE" ]; then
    PID=$(cat "$PIDFILE")
    # kill the supervisor loop and any node child
    pkill -P "$PID" 2>/dev/null
    kill "$PID" 2>/dev/null
    rm -f "$PIDFILE"
    echo "Supervisor stopped. (node process may take a moment to exit)"
    # SECURITY: kill ONLY the supervisor's own bot child. A global
    # `pkill -f "node index.js"` here would also murder every multi-user
    # WhatsApp session spawned by the dashboard (lib/userSessionManager.js).
    pgrep -P "$PID" | grep -v "^$" && pkill -P "$PID"
  else
    echo "Not running"
  fi
}

status() {
  if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    echo "RUNNING (supervisor pid $(cat "$PIDFILE"))"
    pgrep -af "node index.js" | head -2
    tail -3 "$LOG"
  else
    echo "STOPPED"
  fi
}

DASH_LOG="$APP_DIR/dashboard.log"
DASH_PIDFILE="$APP_DIR/.dashboard.pid"
DASH_LOCK="$APP_DIR/.dashboard.lock"

start_dashboard() {
  if [ -f "$DASH_PIDFILE" ] && kill -0 "$(cat "$DASH_PIDFILE")" 2>/dev/null; then
    echo "Dashboard already running (pid $(cat "$DASH_PIDFILE"))"; return 0
  fi
  (
    flock -n 9 || { echo "Another dashboard instance holds the lock"; exit 1; }
    cd "$APP_DIR" || exit 1
    while true; do
      echo "[$(date)] Dashboard starting..." >> "$DASH_LOG"
      unset PAIRING_NUMBER SESSION_ID NAME GITHUB_TOKEN GIPHY_API_KEY DASHBOARD_ADMIN_HASH DASHBOARD_ADMIN_TOKEN
      node dashboard.js >> "$DASH_LOG" 2>&1
      echo "[$(date)] Dashboard exited — restarting in 2s" >> "$DASH_LOG"
      sleep 2
    done
  ) 9> "$DASH_LOCK" &
  echo $! > "$DASH_PIDFILE"
  echo "Dashboard supervisor started (pid $!). Log: $DASH_LOG"
}

stop_dashboard() {
  if [ -f "$DASH_PIDFILE" ]; then
    PID=$(cat "$DASH_PIDFILE")
    pkill -P "$PID" 2>/dev/null
    kill "$PID" 2>/dev/null
    rm -f "$DASH_PIDFILE"
    echo "Dashboard supervisor stopped."
  else
    echo "Dashboard not running"
  fi
}

case "$1" in
  start) start ;;
  dashboard) start_dashboard ;;
  start-all) start; start_dashboard ;;
  stop) stop; stop_dashboard ;;
  restart) stop; stop_dashboard; sleep 2; start; start_dashboard ;;
  status) status ;;
  logs) tail -n 50 -f "$LOG" ;;
  *) echo "Usage: $0 start|dashboard|start-all|stop|restart|status|logs" ;;
esac
