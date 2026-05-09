#!/usr/bin/env bash
# Seed local D1 with a dev user and a known PAT for testing the MCP endpoint.
# Hash is SHA-256(TOKEN_HASH_PEPPER || PLAINTEXT) where the pepper matches .dev.vars.
#
# Usage:  ./scripts/seed-dev.sh
# Then:   curl -s http://localhost:8787/mcp \
#           -H "Authorization: Bearer imp_dev_local_xxxxxxxxxxxxxxxxxxxxxxxx" \
#           -H "Content-Type: application/json" \
#           -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'

set -euo pipefail

cd "$(dirname "$0")/.."

# Hash matches: pepper "local-dev-pepper-do-not-ship-15a2c4e8" + plaintext above.
HASH="afcfb78e23f86416bb58cf0a4f17539a2fc09b0cbb8846e7b45e6600b2e55cae"

pnpm exec wrangler d1 execute imprint --local --command "
  INSERT OR IGNORE INTO users (id, email) VALUES ('dev-user', 'dev@local');
  INSERT OR IGNORE INTO tokens (id, user_id, name, hash)
    VALUES ('dev-token-id', 'dev-user', 'local dev', '${HASH}');
" >/dev/null

echo "✅ Seeded dev user + token."
echo "   Bearer: imp_dev_local_xxxxxxxxxxxxxxxxxxxxxxxx"
