#!/usr/bin/env bash
# Stop API, rebuild the local database and reseed the demo dataset.
set -u
ROOT="/workspace/oil-analysis-center"
PIDS=$(ps -eo pid,args | grep -E "tsx .*src/index\.ts" | grep -v grep | awk '{print $1}')
for pid in $PIDS; do kill "$pid" 2>/dev/null || true; done
sleep 2

cd "$ROOT/server" || exit 1
npx tsx src/db/reset.ts || exit 1
npx tsx src/db/migrate.ts || exit 1
npx tsx src/db/seed.ts || exit 1
echo "[db] rebuild finished"
