#!/usr/bin/env bash
set -euo pipefail

APP_DIR="/home/dark/Documentos/MinecraftData/mc-dashboard"
URL="http://localhost:3000"
LOG_FILE="$APP_DIR/dashboard.log"

cd "$APP_DIR"

is_running() {
  node -e "
    const http = require('http');
    const req = http.get('$URL/api/auth/check', (res) => { process.exit(res.statusCode >= 200 && res.statusCode < 500 ? 0 : 1); });
    req.on('error', () => process.exit(1));
    req.setTimeout(1000, () => { req.destroy(); process.exit(1); });
  " 2>/dev/null
}

if ! is_running; then
  if [ ! -f "$APP_DIR/.next/BUILD_ID" ]; then
    npm run build >> "$LOG_FILE" 2>&1
  fi

  nohup env NODE_ENV=production node "$APP_DIR/server.js" >> "$LOG_FILE" 2>&1 &
  SERVER_PID=$!

  for _ in $(seq 1 30); do
    if is_running; then
      break
    fi
    if ! kill -0 "$SERVER_PID" 2>/dev/null; then
      echo "Error al iniciar MC Server Manager. Revisa $LOG_FILE" >&2
      exit 1
    fi
    sleep 0.5
  done
fi

xdg-open "$URL" >/dev/null 2>&1 &
