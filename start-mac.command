#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

HOST="${HOST:-127.0.0.1}"
PORT="${PORT:-4180}"
URL="http://${HOST}:${PORT}"

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed. Run setup-mac.command first."
  read -r -p "Press Enter to exit..."
  exit 1
fi

NODE_OK="$(node -e 'const [maj, min] = process.versions.node.split(".").map(Number); process.stdout.write((maj > 22 || (maj === 22 && min >= 13)) ? "1" : "0");')"
if [ "$NODE_OK" != "1" ]; then
  echo "[ERROR] Node.js 22.13+ is required. Run setup-mac.command after upgrading Node.js."
  read -r -p "Press Enter to exit..."
  exit 1
fi

if [ ! -f "server/dist/index.js" ] || [ ! -d "web/dist" ]; then
  echo "[ERROR] Application is not built yet. Please run setup-mac.command first."
  read -r -p "Press Enter to exit..."
  exit 1
fi

echo "Starting Psmile IG CF Drop Bot at ${URL} ..."
echo "Keep this window open while using the cockpit. Press Ctrl+C to stop."
echo ""

HOST="$HOST" PORT="$PORT" node server/dist/index.js &
SERVER_PID=$!

cleanup() {
  if kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    kill "$SERVER_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup INT TERM EXIT

# Wait up to 15 seconds for the local server to answer /api/health
for _ in $(seq 1 30); do
  if ! kill -0 "$SERVER_PID" >/dev/null 2>&1; then
    echo "[ERROR] Server exited unexpectedly."
    read -r -p "Press Enter to exit..."
    exit 1
  fi
  if curl -sf "${URL}/api/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if command -v open >/dev/null 2>&1; then
  open "$URL" >/dev/null 2>&1 || true
fi

wait "$SERVER_PID"
