#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20.19+ or 22.12+ is required. Install it, then run this script again." >&2
  exit 1
fi
if ! command -v npm >/dev/null 2>&1; then
  echo "npm was not found. Reinstall Node.js with npm, then run this script again." >&2
  exit 1
fi

if [ ! -x node_modules/.bin/vite ]; then
  echo "First start: installing dependencies..."
  npm install
fi

npm run start:local
