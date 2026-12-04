#!/usr/bin/env bash
# ets-status-extract.sh — Run ets-status.sh and extract key metrics into a compact JSONL line.
# Appends one line to .stack/metrics/ets-status-history.jsonl
# Exit codes: 0 = success, 1 = extraction error, 2 = ets-status failed
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
OUTPUT_DIR="$PROJECT_ROOT/.stack/metrics"
OUTPUT_FILE="$OUTPUT_DIR/ets-status-history.jsonl"

# Ensure output directory exists
mkdir -p "$OUTPUT_DIR"

# Resolve jq
JQ=""
if command -v jq >/dev/null 2>&1; then
  JQ=$(command -v jq)
elif command -v gojq >/dev/null 2>&1; then
  JQ=$(command -v gojq)
else
  echo "[$(date -Iseconds)] ERROR: jq or gojq required" >&2
  exit 1
fi

# Run ets-status.sh and capture output (exit 1 = partial data, still usable)
STATUS_STDERR=$(mktemp)
set +e
FULL_JSON=$("$SCRIPT_DIR/ets-status.sh" 2>"$STATUS_STDERR")
STATUS_EXIT=$?
set -e

if [ "$STATUS_EXIT" -eq 2 ]; then
  echo "[$(date -Iseconds)] ets-status.sh total failure (exit $STATUS_EXIT)" >&2
  cat "$STATUS_STDERR" >&2
  rm -f "$STATUS_STDERR"
  exit 2
elif [ "$STATUS_EXIT" -eq 1 ]; then
  echo "[$(date -Iseconds)] ets-status.sh partial data (exit $STATUS_EXIT), proceeding" >&2
fi
rm -f "$STATUS_STDERR"

# Extract compact metrics using jq
COMPACT=$( echo "$FULL_JSON" | $JQ -c '
# Helper to get wallet balance by role pattern
def wallet_by_role(pattern):
  .chain.wallets | map(select(.role // "" | test(pattern; "i"))) | .[0].balance_eth // null;

{
  ts: .meta.timestamp,
  chain_block: .chain.block_number,
  wallets: {
    L1: {
      deployer: wallet_by_role("deployer")
    },
    L2: {
      clanker: wallet_by_role("clanker")
    }
  }
}
') || {
  echo "[$(date -Iseconds)] jq extraction failed" >&2
  exit 1
}

# Append to JSONL file
echo "$COMPACT" >> "$OUTPUT_FILE"
echo "[$(date -Iseconds)] Appended metrics to $OUTPUT_FILE" >&2
