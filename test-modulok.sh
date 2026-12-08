#!/bin/bash
cd /sessions/blissful-optimistic-ride2e7fa2/mnt/aby-studio-mentes-deepaiojajj
setsid npx tsx server.ts > /tmp/abyss-server.log 2>&1 < /dev/null &
for i in $(seq 1 15); do
  sleep 1
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 1 http://localhost:3000/ 2>/dev/null)
  if [ "$code" = "200" ]; then break; fi
done
echo "=== ErrorBoundary.tsx ==="
curl -s --max-time 5 "http://localhost:3000/src/components/ErrorBoundary.tsx" -o /tmp/eb.out -w "HTTP %{http_code}\n"
head -c 250 /tmp/eb.out 2>/dev/null; echo
echo "=== log tail ==="
tail -8 /tmp/abyss-server.log
pkill -f "tsx server.ts"
