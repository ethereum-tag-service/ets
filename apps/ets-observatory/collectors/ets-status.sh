#!/usr/bin/env bash
# ets-status.sh — Orchestrator for ETS system health data collection.
# Outputs structured JSON to stdout. All other output goes to stderr.
# Exit codes: 0 = success, 1 = partial data, 2 = total failure
set -euo pipefail

SCRIPT_VERSION="1.0.0"
SCHEMA_VERSION=2
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONFIG_DIR="$(cd "$SCRIPT_DIR/../config" && pwd)"
# Untracked; copy config/wallets.example.json and fill in real addresses.
WALLETS_FILE="${ETS_STATUS_WALLETS_FILE:-$CONFIG_DIR/wallets.local.json}"
PROJECT_ROOT="$(cd "$SCRIPT_DIR/../../.." && pwd)"
TMPDIR_STATUS="$(mktemp -d /tmp/ets-status-XXXXXX)"
LOCKFILE="/tmp/ets-status.lock"

# --- Source library modules ---
source "$SCRIPT_DIR/lib/utils.sh"

START_TIME_MS=$(get_ms)

# --- Mode selection ---
MODE="cloud"
for arg in "$@"; do
  case "$arg" in
    --local) MODE="local" ;;
    --help|-h)
      echo "Usage: ets-status.sh [--local]" >&2
      echo "  Default: cloud (Fly.io staging)" >&2
      echo "  --local: check local stack" >&2
      exit 0 ;;
  esac
done

# --- Lockfile (prevent concurrent runs) ---
if [ -f "$LOCKFILE" ]; then
  other_pid=$(cat "$LOCKFILE" 2>/dev/null || true)
  if [ -n "$other_pid" ] && kill -0 "$other_pid" 2>/dev/null; then
    echo '{"error":"Another ets-status instance is running (pid '"$other_pid"')"}' >&2
    exit 2
  fi
  rm -f "$LOCKFILE"
fi
echo $$ > "$LOCKFILE"

# --- Cleanup trap ---
PROXY_PID_FILE="$TMPDIR_STATUS/proxy_pids"
touch "$PROXY_PID_FILE"
cleanup() {
  while IFS= read -r pid; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done < "$PROXY_PID_FILE"
  rm -f "$LOCKFILE"
  rm -rf "$TMPDIR_STATUS"
}
trap cleanup EXIT

# --- Resolve tools ---
JQ=""
declare -A TOOLS=()
source "$SCRIPT_DIR/lib/preflight.sh"
resolve_jq
resolve_tools

# --- Source collection modules (need $JQ and $TOOLS) ---
source "$SCRIPT_DIR/lib/chain.sh"
source "$SCRIPT_DIR/lib/service.sh"
source "$SCRIPT_DIR/lib/merge.sh"

# --- Environment setup ---
setup_env() {
  if [ -f "$PROJECT_ROOT/.env" ]; then
    # shellcheck disable=SC1091
    set +eu; source "$PROJECT_ROOT/.env" || true; set -eu
  fi
  if [ -n "${ALCHEMY_API_KEY:-}" ]; then
    RPC_URL="https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY"
    RPC_PROVIDER="alchemy"
  else
    RPC_URL="https://sepolia.base.org"
    RPC_PROVIDER="public"
  fi
  if [ "$MODE" = "local" ]; then
    RPC_PROVIDER="local"
  fi

  # Pass the Fly token through to flyctl child processes (only if explicitly set)
  if [ -n "${FLY_API_TOKEN:-}" ]; then
    export FLY_API_TOKEN
  fi
}

# ============================================================
# MAIN
# ============================================================
setup_env

echo "Collecting ETS status (mode=$MODE)..." >&2

# Phase 1: Chain + Services in parallel
collect_chain &
chain_pid=$!

svc_pids=()
while IFS= read -r svc_json; do
  collect_service "$svc_json" &
  svc_pids+=($!)
done < <($JQ -c '.services[]' "$CONFIG_DIR/services.json")

wait "$chain_pid" 2>/dev/null || true

# Wait for services
for pid in "${svc_pids[@]}"; do
  wait "$pid" 2>/dev/null || true
done

# Phase 5: Merge and output
echo "Merging output..." >&2
merge_output

# Determine exit code: 1 = partial data (some sections errored/degraded)
_exit_code=0
for _f in "$TMPDIR_STATUS"/chain.json "$TMPDIR_STATUS"/svc_*.json; do
  [ -f "$_f" ] || continue
  _s=$($JQ -r '.status' "$_f" 2>/dev/null) || continue
  case "$_s" in error|degraded) _exit_code=1 ;; esac
done

echo "Done ($(elapsed_ms "$START_TIME_MS")ms)" >&2
exit "$_exit_code"
