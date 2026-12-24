#!/usr/bin/env bash
# Deploy to Carlo's PERSONAL Cloudflare account (Workers static assets, wrangler profile "personal"). Never a Bilby account.
# Builds dist/ from the committed HEAD (so other people's unfinished work never ships), generates sw.js with every file precached
# (except the link-preview image, which the game never shows).
set -euo pipefail
cd "$(dirname "$0")"
rm -rf dist && mkdir dist
git archive HEAD | tar -x -C dist
rm -rf dist/dev dist/CONTRACT.md dist/README.md dist/deploy.sh dist/wrangler.jsonc dist/sw.template.js dist/icons/icon.svg dist/.gitignore
VERSION="$(git rev-parse --short HEAD)-$(date +%s)"
ASSETS=$(cd dist && find . -type f ! -name sw.js ! -name 'og-*.png' ! -name '.*' | sed 's|^\./||' | sort | python3 -c 'import sys,json; files=[l.strip() for l in sys.stdin if l.strip()]; print(json.dumps(["./"]+files, indent=2))')
python3 - "$VERSION" "$ASSETS" <<'PY'
import sys
v, a = sys.argv[1], sys.argv[2]
t = open('sw.template.js').read().replace('__VERSION__', v).replace('__ASSETS__', a)
open('dist/sw.js', 'w').write(t)
PY
WRANGLER_HIDE_BANNER=true npx -y wrangler@latest deploy --profile personal
