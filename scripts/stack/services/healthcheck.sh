#!/usr/bin/env bash
#
# Local Stack Health Check
#
# Verifies all services are running and properly configured.
#
# Usage:
#   ./scripts/stack/services/healthcheck.sh
#   ./scripts/stack/stack-manager.sh healthcheck
#
# Dependencies:
#   curl, pg_isready, jq

# Disable errexit - health checks expect commands to fail when services are down
set +e

# Get script location for relative paths
HEALTHCHECK_SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
HEALTHCHECK_ROOT_DIR="$(cd "$HEALTHCHECK_SCRIPT_DIR/../../.." && pwd)"

# Color codes
HC_RED='\033[0;31m'
HC_GREEN='\033[0;32m'
HC_YELLOW='\033[1;33m'
HC_NC='\033[0m'

# Initialize counters
HC_PASSED=0
HC_FAILED=0
HC_WARNINGS=0

# =============================================================================
# Helper Functions
# =============================================================================

# Print section header
hc_section() {
  echo ""
  echo -e "${HC_YELLOW}$1${HC_NC}"
}

# Run a check and track result
# Usage: hc_run_check check_function_name
# Always returns 0 - failures are tracked in HC_FAILED counter
hc_run_check() {
  local check_fn="$1"
  if $check_fn; then
    ((HC_PASSED++)) || true  # Prevent set -e exit when value is 0
  else
    ((HC_FAILED++)) || true  # Prevent set -e exit when value is 0
  fi
  return 0  # Always return success - we track failures via counter
}

# Print pass status
hc_pass() {
  echo -e "  ${HC_GREEN}✓${HC_NC} $1"
}

# Print fail status
hc_fail() {
  echo -e "  ${HC_RED}✗${HC_NC} $1"
}

# Print warning status
hc_warn() {
  echo -e "  ${HC_YELLOW}⚠${HC_NC} $1"
  ((HC_WARNINGS++)) || true  # Prevent set -e exit when value is 0
}

# Print skip status
hc_skip() {
  echo -e "  ${HC_YELLOW}○${HC_NC} $1 (skipped)"
}

# =============================================================================
# Infrastructure Checks
# =============================================================================

check_anvil_rpc() {
  local response
  response=$(curl -s --max-time 5 localhost:8545 \
    -X POST \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' 2>/dev/null)

  if [[ -z "$response" ]]; then
    hc_fail "Anvil RPC: Connection refused"
    return 1
  fi

  local block_hex
  block_hex=$(echo "$response" | jq -r '.result // empty')
  if [[ -z "$block_hex" ]]; then
    hc_fail "Anvil RPC: Invalid response"
    return 1
  fi

  local block_num=$((block_hex))
  hc_pass "Anvil RPC (block: $block_num)"
  return 0
}

check_postgresql() {
  if pg_isready -h 127.0.0.1 -p 5435 -U ets_core -d ets_core &>/dev/null; then
    hc_pass "ETS Core PostgreSQL (accepting connections)"
    return 0
  else
    hc_fail "ETS Core PostgreSQL: Not accepting connections on 5435"
    return 1
  fi
}

check_graph_node() {
  local response
  # Local subgraph is deployed as "ets-local"
  response=$(curl -s --max-time 10 \
    'http://localhost:8000/subgraphs/name/ets-local' \
    -X POST \
    -H "Content-Type: application/json" \
    -d '{"query":"{ _meta { block { number } } }"}' 2>/dev/null)

  local block
  block=$(echo "$response" | jq -r '.data._meta.block.number // empty')

  if [[ -n "$block" ]]; then
    hc_pass "Graph Node (synced to block $block)"
    return 0
  else
    hc_fail "Graph Node: Not responding or not synced"
    return 1
  fi
}

check_prometheus() {
  local response
  response=$(curl -s --max-time 5 localhost:9090/-/healthy 2>/dev/null | head -1) || true

  if [[ "$response" == *"Healthy"* ]]; then
    hc_pass "Prometheus (healthy)"
    return 0
  else
    hc_warn "Prometheus: Not responding (optional)"
    return 0  # Non-critical
  fi
}

# =============================================================================
# Main Orchestrator
# =============================================================================

run_healthcheck() {
  # Reset counters for each run
  HC_PASSED=0
  HC_FAILED=0
  HC_WARNINGS=0

  echo ""
  echo "Running local stack health check..."
  echo "═══════════════════════════════════════════════════"

  hc_section "Infrastructure Services"
  hc_run_check check_anvil_rpc
  hc_run_check check_postgresql
  hc_run_check check_graph_node
  hc_run_check check_prometheus

  # Summary
  echo ""
  echo "═══════════════════════════════════════════════════"
  echo "Passed: $HC_PASSED | Failed: $HC_FAILED | Warnings: $HC_WARNINGS"

  if [[ $HC_FAILED -gt 0 ]]; then
    echo -e "${HC_RED}❌ Health check FAILED${HC_NC}"
    return 1
  elif [[ $HC_WARNINGS -gt 0 ]]; then
    echo -e "${HC_YELLOW}⚠️  Health check PASSED with warnings${HC_NC}"
    return 0
  else
    echo -e "${HC_GREEN}✅ Health check PASSED${HC_NC}"
    return 0
  fi
}

# Run if executed directly
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  run_healthcheck
fi
