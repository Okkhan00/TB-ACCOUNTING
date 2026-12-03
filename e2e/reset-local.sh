#!/bin/bash
# Wipes the LOCAL test database, starts the app on http://localhost:8787 and creates owner@tabeer.pk.
# For testing only. Never run against production.
set -e
cd "$(dirname "$0")/../apps/api"
pkill -f "wrangler dev" 2>/dev/null || true; pkill -f workerd 2>/dev/null || true; sleep 1
rm -rf .wrangler/state
echo 'BOOTSTRAP_SECRET=local-dev-bootstrap-secret-123456' > .dev.vars
npx wrangler d1 migrations apply DB --local >/dev/null 2>&1
(nohup npx wrangler dev --port 8787 > /tmp/wrangler.log 2>&1 &)
for i in $(seq 1 30); do curl -s localhost:8787/api/health >/dev/null 2>&1 && break; sleep 1; done
curl -s -X POST localhost:8787/api/bootstrap -H 'Content-Type: application/json' -H 'X-Requested-With: tabeer' \
  -H 'X-Bootstrap-Secret: local-dev-bootstrap-secret-123456' \
  -d '{"email":"owner@tabeer.pk","fullName":"Owner Admin","password":"LocalTest#2026ok"}' >/dev/null
echo "Ready: http://localhost:8787  (owner@tabeer.pk / LocalTest#2026ok)"
