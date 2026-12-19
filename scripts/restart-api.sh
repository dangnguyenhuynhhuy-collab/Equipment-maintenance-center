#!/usr/bin/env bash
# Restart the OIL ANALYSIS CENTER API server (development helper).
set -u
ROOT="/workspace/oil-analysis-center"
LOG="/tmp/oac-server.log"

PIDS=$(ps -eo pid,args | grep -E "tsx .*src/index\.ts" | grep -v grep | awk '{print $1}')
for pid in $PIDS; do kill "$pid" 2>/dev/null || true; done

# wait for the old process to release the port and the PGlite data directory
for i in $(seq 1 20); do
  if ! curl -s -o /dev/null --max-time 1 http://localhost:3001/api/health 2>/dev/null; then
    break
  fi
  sleep 1
done
sleep 2

cd "$ROOT/server" || exit 1
nohup npx tsx src/index.ts > "$LOG" 2>&1 &
echo $! > /tmp/oac.pid

# wait until the API answers
for i in $(seq 1 45); do
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 2 http://localhost:3001/api/health || true)
  if [ "$code" = "200" ]; then break; fi
  sleep 2
done
tail -3 "$LOG"
curl -s -o /dev/null -w "health: %{http_code}\n" http://localhost:3001/api/health
