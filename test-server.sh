#!/bin/bash
# Szerver indítása és tesztelése egyetlen hívásban.
cd /sessions/blissful-optimistic-ride2e7fa2/mnt/aby-studio-mentes-deepaiojajj

setsid bash -c 'cd /sessions/blissful-optimistic-ride2e7fa2/mnt/aby-studio-mentes-deepaiojajj && npx tsx server.ts > /tmp/abyss-server.log 2>&1 < /dev/null' &
SERVER_PID=$!

for i in $(seq 1 20); do
  sleep 1
  code=$(curl -s -o /dev/null -w "%{http_code}" --max-time 1 http://localhost:3000/ 2>/dev/null)
  if [ "$code" = "200" ]; then break; fi
done

echo "=== root HTTP status ==="
curl -s -o /tmp/root.html -w "HTTP %{http_code}\n" --max-time 5 http://localhost:3000/
echo "=== main.tsx ==="
curl -s -o /tmp/main.out -w "HTTP %{http_code}\n" --max-time 5 "http://localhost:3000/src/main.tsx"
head -c 200 /tmp/main.out; echo
echo "=== ErrorBoundary.tsx ==="
curl -s -o /tmp/eb.out -w "HTTP %{http_code}\n" --max-time 5 "http://localhost:3000/src/components/ErrorBoundary.tsx"
head -c 200 /tmp/eb.out; echo
echo "=== index.css ==="
curl -s -o /tmp/css.out -w "HTTP %{http_code}\n" --max-time 5 "http://localhost:3000/src/index.css"
head -c 100 /tmp/css.out; echo
echo "=== log ==="
cat /tmp/abyss-server.log
