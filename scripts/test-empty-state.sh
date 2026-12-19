#!/usr/bin/env bash
# Boots a second API instance on an empty database to verify the
# "Empty Data" state of the dashboard.
set -u
ROOT="/workspace/oil-analysis-center"
rm -rf "$ROOT/.tmp-empty"
mkdir -p "$ROOT/.tmp-empty"
cd "$ROOT/server" || exit 1
PGDATA_DIR="$ROOT/.tmp-empty/pgdata" PORT=3002 DB_AUTO_MIGRATE=true DB_AUTO_SEED=false SEED_DEMO_DATA=false \
  nohup npx tsx src/index.ts > /tmp/oac-empty.log 2>&1 &
echo $! > /tmp/oac-empty.pid
sleep 14
tail -3 /tmp/oac-empty.log
curl -s -o /dev/null -w "empty health: %{http_code}\n" http://localhost:3002/api/health
