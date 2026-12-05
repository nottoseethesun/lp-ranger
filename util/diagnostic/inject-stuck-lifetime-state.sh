#!/usr/bin/env bash
#
# inject-stuck-lifetime-state.sh
#
# Puts the local install's epoch cache into the state that drives the
# lifetime-scan recovery path, for testing the recovery and the Sync
# badge.
#
# Sets every pool entry of the epoch cache,
# `app-data/scan-cache/pnl-epochs-cache.json`, to
#
#   lifetimeHodlAmounts  : null
#
# Everything else (closedEpochs, liveEpoch, cachedAt) is left untouched,
# as a rebalance whose scan then fails leaves the cache.
#
# Backs the original file up to a timestamped copy in tmp/ so the test
# is trivially reversible.
#
# Usage:
#   util/diagnostic/inject-stuck-lifetime-state.sh
#
# Then:
#   npm start          # or `npm run debug` to step through the recovery
#
# Restore:
#   cp <backup-path-printed-on-exit> app-data/scan-cache/pnl-epochs-cache.json
#
set -euo pipefail

CACHE="app-data/scan-cache/pnl-epochs-cache.json"

# 1. Stop any running LP Ranger.  No-op if not running.
npm run stop 2>/dev/null || true

# 2. Require an existing cache file.  No file → user hasn't run the
#    server yet, so there's nothing to mutate into a stuck state.
if [ ! -f "$CACHE" ]; then
  echo "$CACHE does not exist."
  echo "Run \`npm start\` once with a managed position so the scanner writes it, then re-run this script."
  exit 1
fi

# 3. Back up the original so the test is reversible.
mkdir -p tmp
BACKUP="tmp/pnl-epochs-cache.json.bak-stuck-test-$(date -u +%Y%m%dT%H%M%SZ)"
cp "$CACHE" "$BACKUP"

# 4. Apply the stuck shape to every pool entry.  closedEpochs /
#    liveEpoch / cachedAt are intentionally preserved.
jq 'with_entries(.value |= (.lifetimeHodlAmounts = null))' "$CACHE" > "$CACHE.tmp" \
  && mv "$CACHE.tmp" "$CACHE"

# 5. Show one entry to confirm the shape, then print next steps.
echo "Stuck state injected. Sample entry:"
jq 'to_entries[0].value | {lifetimeHodlAmounts}' "$CACHE"
echo ""
echo "Run \`npm start\` (or \`npm run debug\`) to test."
echo ""
echo "Expected:"
echo "  - Browser shows Syncing badge + blurred panels initially"
echo "  - Console: '[bot] <t0>/<t1> NFT #... <emoji>: Starting lifetime scan (fullRescan=...)'"
echo "  - Console: '[bot] <t0>/<t1> NFT #... <emoji>: Lifetime scan complete'"
echo "  - Browser flips to Synced + correct values"
echo ""
echo "Restore the pre-test cache when done:"
echo "  cp \"$BACKUP\" $CACHE"
