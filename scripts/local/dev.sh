#!/usr/bin/env bash
# Arranca el servidor local (runtime Node) contra Supabase local. Uso: scripts/local/dev.sh [--reset]
set -euo pipefail
cd "$(dirname "$0")/../.."
[ "${1:-}" = "--reset" ] && ./scripts/local/reset-db.sh
pkill -f "node dist/server.mjs" 2>/dev/null || true
npm run db:bundle >/dev/null
node scripts/build-server.mjs >/dev/null 2>&1
set -a; . ./.env.local; set +a
MAILFLARE_RUNTIME=node nohup node dist/server.mjs > /tmp/dev.log 2>&1 &
for i in $(seq 1 60); do
  if grep -q "listening on" /tmp/dev.log 2>/dev/null; then echo "Servidor listo en http://localhost:3000"; exit 0; fi
  if grep -q "failed to start" /tmp/dev.log 2>/dev/null; then cat /tmp/dev.log; exit 1; fi
  sleep 1
done
echo "El servidor no arrancó a tiempo"; tail -20 /tmp/dev.log; exit 1
