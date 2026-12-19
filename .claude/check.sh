#!/bin/bash
# Fast checks the Stop hook (.claude/hooks/on-stop.sh) runs before a cloud session may finish.
# Keep it under about 3 minutes; slow suites stay in CI and the repo's own test levels.
set -e
[ -d node_modules ] || { echo "node_modules missing: run npm ci, then try to stop again."; exit 1; }
npx tsc --noEmit
npm run build:server
npm test
node scripts/private-overlay.mjs check
