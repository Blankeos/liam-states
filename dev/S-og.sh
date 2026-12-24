#!/usr/bin/env bash
# Draws the link-preview image from dev/S-og.html.   usage: dev/S-og.sh [output.png]
# Chat apps cache by file name: for new art, use the next number and update index.html.
set -euo pipefail
cd "$(dirname "$0")/.."
out="$PWD/${1:-og-1.png}"
chrome="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
tmp=$(mktemp -d)
python3 -m http.server 5187 --bind 127.0.0.1 >/dev/null 2>&1 & server=$!
trap 'kill $server; rm -rf "$tmp"' EXIT
sleep 1
"$chrome" --headless --user-data-dir="$tmp" --no-first-run --hide-scrollbars --force-device-scale-factor=1 \
  --force-prefers-reduced-motion --window-size=1200,630 --virtual-time-budget=10000 \
  --screenshot="$tmp/og.png" http://127.0.0.1:5187/dev/S-og.html 2>/dev/null
# 256 colours: flat poster art, a fraction of the size
python3 - "$tmp/og.png" "$out" <<'PY'
import sys
from PIL import Image
im = Image.open(sys.argv[1]).convert('RGB')
assert im.size == (1200, 630), im.size
im.quantize(256, dither=Image.Dither.NONE).save(sys.argv[2], optimize=True)
PY
ls -l "$out"
