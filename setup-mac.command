#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=========================================="
echo "  Psmile IG CF Drop Bot - macOS Setup"
echo "=========================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "[ERROR] Node.js is not installed."
  echo "Please install Node.js LTS (v22.13 or newer) from: https://nodejs.org/"
  echo ""
  read -r -p "Press Enter to exit..."
  exit 1
fi

NODE_VERSION="$(node -p 'process.versions.node')"
NODE_OK="$(node -e 'const [maj, min] = process.versions.node.split(".").map(Number); process.stdout.write((maj > 22 || (maj === 22 && min >= 13)) ? "1" : "0");')"

if [ "$NODE_OK" != "1" ]; then
  echo "[ERROR] Node.js v${NODE_VERSION} is too old. Version 22.13+ is required for built-in node:sqlite."
  echo "Please upgrade Node.js from: https://nodejs.org/"
  echo ""
  read -r -p "Press Enter to exit..."
  exit 1
fi

echo "[OK] Detected Node.js v${NODE_VERSION}"
echo ""

echo "[1/5] Installing packages/core dependencies..."
npm --prefix packages/core install

echo "[2/5] Building @psmile/core..."
npm --prefix packages/core run build

echo "[3/5] Installing server dependencies..."
npm --prefix server install

echo "[4/5] Installing Playwright Chromium browser..."
(cd server && npx playwright install chromium)

echo "[5/5] Installing web dependencies & building cockpit..."
npm --prefix web install
npm --prefix server run build
npm --prefix web run build

chmod +x setup-mac.command start-mac.command 2>/dev/null || true

echo ""
echo "=========================================="
echo "  Setup complete!"
echo "  Double-click start-mac.command to launch."
echo "=========================================="
echo ""
read -r -p "Press Enter to close..."
