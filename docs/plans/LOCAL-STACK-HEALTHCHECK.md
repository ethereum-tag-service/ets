# Local Stack Health Check Plan

> **Superseded (2026-11-26, `ets-jzt6`)**: The Temporal Processor and Tagcaster checks in this plan no longer apply. Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. The current checks are in `scripts/stack/services/healthcheck.sh`. This plan is a historical record.

## Overview

A post-startup health check for the local development stack, specifically targeting Temporal Processor (TP) readiness for TagBatcherWorkflow testing.

**Scope**: Local development only (defers cloud health checks to stack-manager refactor)

**Trigger**: Runs automatically after `stack-manager.sh start all` completes, or manually via `stack-manager.sh healthcheck`

---

## Health Check Categories

### 1. Infrastructure Services

| Check | Method | Pass | Fail |
|-------|--------|------|------|
| **Anvil RPC** | `curl -s localhost:8545 -X POST -H "Content-Type: application/json" -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}'` | Returns hex block number | Connection refused / timeout |
| **Temporal Server** | `curl -s localhost:7233/health` | HTTP 200 / "SERVING" | Connection refused |
| **PostgreSQL** | `psql -h localhost -p 5433 -U temporal -d temporal -c "SELECT 1"` | Returns 1 | Connection refused |
| **Graph Node** | `curl -s localhost:8000/subgraphs/name/ets/ets -X POST -H "Content-Type: application/json" -d '{"query":"{ _meta { block { number } } }"}'` | Returns block number in `data._meta.block.number` | Error response |
| **Prometheus** | `curl -s localhost:9091/metrics \| head -1` | Returns metrics text | Connection refused |

### 2. Temporal Processor

| Check | Method | Pass | Fail |
|-------|--------|------|------|
| **TP Process** | Check PID file at `.stack/pids/temporal-processor.pid` and verify process running | PID exists and `kill -0 $PID` succeeds | No PID file or process dead |
| **Worker Registration** | Query Temporal API for task queue pollers (see implementation below) | ≥1 poller on each queue | 0 pollers |
| **TP Metrics Endpoint** | `curl -s localhost:9464/metrics \| grep ets_` | Returns ETS-prefixed metrics | Connection refused or no metrics |

### 3. TagBatcherWorkflow Readiness

| Check | Method | Pass | Fail |
|-------|--------|------|------|
| **Batcher Singleton Running** | `temporal workflow describe --address localhost:7233 --workflow-id tag-batcher-singleton` | Status = RUNNING | NOT_FOUND or TERMINATED |
| **tag_jobs Table Exists** | `psql -h localhost -p 5433 -U temporal -d temporal -c "SELECT COUNT(*) FROM tag_jobs"` | Returns count (0 is OK) | Table does not exist |
| **Batching Enabled** | `grep FARCASTER_BATCHING_ENABLED .stack/env/temporal-processor.env` | `=true` | `=false` or not found |

### 4. Wallet & Channel Configuration

| Check | Method | Pass | Fail |
|-------|--------|------|------|
| **Event Processor Wallet Balance** | `cast balance $(cast wallet address --mnemonic "$STAGING_MNEMONIC" --mnemonic-index 2) --rpc-url localhost:8545` | ≥ 0.01 ETH | < 0.01 ETH |
| **Pool Wallet Balances** (if enabled) | Check positions 10, 11, 12 via cast | Each ≥ 0.01 ETH | Any < 0.01 ETH |
| **Channel Address Valid** | `cast code $TAGCASTER_CHANNEL_ADDRESS --rpc-url localhost:8545` | Returns bytecode (not `0x`) | Returns `0x` (no code) |
| **Channel Funded** | `cast balance $TAGCASTER_CHANNEL_ADDRESS --rpc-url localhost:8545` | ≥ 0.001 ETH | < 0.001 ETH (warn) |

### 5. Checkpoint Store (Local File Mode)

| Check | Method | Pass | Fail |
|-------|--------|------|------|
| **Directory Exists** | `test -d .checkpoint` | Directory exists | Missing |
| **Writable** | `touch .checkpoint/.healthcheck && rm .checkpoint/.healthcheck` | Write/delete succeeds | Permission denied |

---

## Implementation Details

### File Location

```
scripts/stack/services/healthcheck.sh
```

### Source Configuration

The health check sources configuration from:

| Config | Source | Notes |
|--------|--------|-------|
| `STAGING_MNEMONIC` | Root `.env` | Required for wallet derivation |
| `TAGCASTER_CHANNEL_ADDRESS` | `.stack/env/temporal-processor.env` or profile | Channel contract address |
| `FARCASTER_BATCHING_ENABLED` | `.stack/env/temporal-processor.env` or profile | Must be `true` for batcher |
| `EVENTPROCESSOR_POOL_SIZE` | `.stack/env/temporal-processor.env` | 0 = single wallet, 3 = pool |

### Temporal Configuration (Local)

| Setting | Value | Source |
|---------|-------|--------|
| Server Address | `localhost:7233` | Default for local Docker |
| Namespace | `default` | `TEMPORAL_NAMESPACE` env or default |
| Task Queues | `ets-tag-coin-baseSepolia`, `ets-enrich-target-baseSepolia`, `ets-farcaster-baseSepolia` | Pattern: `ets-{type}-{env}` from `config/index.ts:283-298` |
| Batcher Workflow ID | `tag-batcher-singleton` | Hardcoded in `index.ts:131` |
| Batcher Task Queue | `ets-farcaster-baseSepolia` | `config.taskQueues.farcaster.name` |

### PostgreSQL Configuration (Local)

| Setting | Value | Source |
|---------|-------|--------|
| Host | `localhost` | Docker port mapping |
| Port | `5433` | Mapped from container 5432 |
| User | `temporal` | `docker-compose.yml:7` |
| Password | `temporal` | `docker-compose.yml:6` |
| Database | `temporal` | `docker-compose.yml:8` |
| Table | `tag_jobs` | `db/schema.ts:11` |

### Wallet Address Derivation

Uses `cast wallet address` from Foundry to derive addresses from `STAGING_MNEMONIC`:

```bash
# Position 2 - Event Processor (single wallet mode)
cast wallet address --mnemonic "$STAGING_MNEMONIC" --mnemonic-index 2

# Positions 10-12 - Event Processor Pool
cast wallet address --mnemonic "$STAGING_MNEMONIC" --mnemonic-index 10
cast wallet address --mnemonic "$STAGING_MNEMONIC" --mnemonic-index 11
cast wallet address --mnemonic "$STAGING_MNEMONIC" --mnemonic-index 12
```

Reference: `packages/contracts/utils/accounts.ts:33-72`

### Graph Node Endpoint

| Setting | Value |
|---------|-------|
| URL | `http://localhost:8000/subgraphs/name/ets-local` |
| Health Query | `{ _meta { block { number } } }` |

Defined in: Local subgraph deployed as `ets-local`

### Worker Registration Check

Query Temporal's gRPC API for task queue pollers. Two approaches:

**Option A: temporal CLI**
```bash
# Check if workers are polling (returns JSON with pollers array)
temporal task-queue describe \
  --address localhost:7233 \
  --task-queue ets-farcaster-baseSepolia
```

**Option B: grpcurl (if temporal CLI unavailable)**
```bash
grpcurl -plaintext localhost:7233 \
  temporal.api.workflowservice.v1.WorkflowService/DescribeTaskQueue
```

### Helper Functions

```bash
# Color codes
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m'

# Print section header
section() {
  echo ""
  echo -e "${YELLOW}$1${NC}"
}

# Run a check and track result
# Usage: run_check check_function_name
# Returns: 0 if check passed, 1 if failed
run_check() {
  local check_fn="$1"
  if $check_fn; then
    ((PASSED++))
    return 0
  else
    ((FAILED++))
    return 1
  fi
}

# Print pass status
pass() {
  echo -e "  ${GREEN}✓${NC} $1"
}

# Print fail status
fail() {
  echo -e "  ${RED}✗${NC} $1"
}

# Print warning status
warn() {
  echo -e "  ${YELLOW}⚠${NC} $1"
  ((WARNINGS++))
}

# Print skip status
skip() {
  echo -e "  ${YELLOW}○${NC} $1 (skipped)"
}
```

### Check Function Implementations

```bash
check_anvil_rpc() {
  local response
  response=$(curl -s --max-time 5 localhost:8545 \
    -X POST \
    -H "Content-Type: application/json" \
    -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' 2>/dev/null)

  if [[ -z "$response" ]]; then
    fail "Anvil RPC: Connection refused"
    return 1
  fi

  local block_hex
  block_hex=$(echo "$response" | jq -r '.result // empty')
  if [[ -z "$block_hex" ]]; then
    fail "Anvil RPC: Invalid response"
    return 1
  fi

  local block_num=$((block_hex))
  pass "Anvil RPC (block: $block_num)"
  return 0
}

check_temporal_server() {
  local response
  response=$(curl -s --max-time 5 localhost:7233/health 2>/dev/null)

  if [[ "$response" == *"SERVING"* ]] || [[ "$?" -eq 0 ]]; then
    pass "Temporal Server (healthy)"
    return 0
  else
    fail "Temporal Server: Not responding"
    return 1
  fi
}

check_postgresql() {
  if PGPASSWORD=temporal psql -h localhost -p 5433 -U temporal -d temporal \
     -c "SELECT 1" &>/dev/null; then
    pass "PostgreSQL (connected)"
    return 0
  else
    fail "PostgreSQL: Connection failed"
    return 1
  fi
}

check_graph_node() {
  local response
  response=$(curl -s --max-time 10 \
    'http://localhost:8000/subgraphs/name/ets/ets' \
    -X POST \
    -H "Content-Type: application/json" \
    -d '{"query":"{ _meta { block { number } } }"}' 2>/dev/null)

  local block
  block=$(echo "$response" | jq -r '.data._meta.block.number // empty')

  if [[ -n "$block" ]]; then
    pass "Graph Node (synced to block $block)"
    return 0
  else
    fail "Graph Node: Not responding or not synced"
    return 1
  fi
}

check_prometheus() {
  if curl -s --max-time 5 localhost:9091/metrics | head -1 &>/dev/null; then
    pass "Prometheus (metrics available)"
    return 0
  else
    warn "Prometheus: Not responding (optional)"
    return 0  # Non-critical
  fi
}

check_tp_process() {
  local pid_file=".stack/pids/temporal-processor.pid"

  if [[ ! -f "$pid_file" ]]; then
    fail "TP Process: PID file not found"
    return 1
  fi

  local pid
  pid=$(cat "$pid_file")

  if kill -0 "$pid" 2>/dev/null; then
    pass "TP Process (PID: $pid)"
    return 0
  else
    fail "TP Process: Not running (stale PID: $pid)"
    return 1
  fi
}

check_tp_workers() {
  # Check farcaster queue (used by TagBatcherWorkflow)
  local queue="ets-farcaster-baseSepolia"
  local response
  response=$(temporal task-queue describe \
    --address localhost:7233 \
    --task-queue "$queue" \
    --output json 2>/dev/null)

  if [[ -z "$response" ]]; then
    fail "TP Workers: Cannot query task queue"
    return 1
  fi

  local pollers
  pollers=$(echo "$response" | jq '.pollers | length // 0')

  if [[ "$pollers" -gt 0 ]]; then
    pass "TP Workers ($pollers pollers on $queue)"
    return 0
  else
    fail "TP Workers: No pollers on $queue"
    return 1
  fi
}

check_tp_metrics() {
  local response
  response=$(curl -s --max-time 5 localhost:9464/metrics 2>/dev/null)

  if echo "$response" | grep -q "ets_"; then
    pass "TP Metrics (endpoint responding)"
    return 0
  else
    warn "TP Metrics: No ETS metrics found (optional)"
    return 0  # Non-critical
  fi
}

check_batcher_singleton() {
  local response
  response=$(temporal workflow describe \
    --address localhost:7233 \
    --workflow-id tag-batcher-singleton \
    --output json 2>/dev/null)

  if [[ -z "$response" ]]; then
    fail "Batcher Singleton: Not found"
    return 1
  fi

  local status
  status=$(echo "$response" | jq -r '.workflowExecutionInfo.status // empty')

  if [[ "$status" == "Running" ]] || [[ "$status" == "WORKFLOW_EXECUTION_STATUS_RUNNING" ]]; then
    pass "Batcher Singleton (RUNNING)"
    return 0
  else
    fail "Batcher Singleton: Status=$status"
    return 1
  fi
}

check_tag_jobs_table() {
  local count
  count=$(PGPASSWORD=temporal psql -h localhost -p 5433 -U temporal -d temporal \
    -t -c "SELECT COUNT(*) FROM tag_jobs" 2>/dev/null | tr -d ' ')

  if [[ "$count" =~ ^[0-9]+$ ]]; then
    pass "tag_jobs Table (exists, $count jobs)"
    return 0
  else
    fail "tag_jobs Table: Does not exist"
    return 1
  fi
}

check_batching_enabled() {
  local env_file=".stack/env/temporal-processor.env"

  if [[ ! -f "$env_file" ]]; then
    fail "Batching Enabled: Env file not found"
    return 1
  fi

  if grep -q "FARCASTER_BATCHING_ENABLED=true" "$env_file"; then
    pass "Batching Enabled (true)"
    return 0
  else
    fail "Batching Enabled: Not set to true"
    return 1
  fi
}

check_event_processor_wallet() {
  if [[ -z "$STAGING_MNEMONIC" ]]; then
    fail "Event Processor Wallet: STAGING_MNEMONIC not set"
    return 1
  fi

  local address
  address=$(cast wallet address --mnemonic "$STAGING_MNEMONIC" --mnemonic-index 2)

  local balance_wei
  balance_wei=$(cast balance "$address" --rpc-url localhost:8545 2>/dev/null)

  if [[ -z "$balance_wei" ]]; then
    fail "Event Processor Wallet: Cannot query balance"
    return 1
  fi

  local balance_eth
  balance_eth=$(cast from-wei "$balance_wei")

  # Check if >= 0.01 ETH (10000000000000000 wei)
  if [[ $(echo "$balance_wei >= 10000000000000000" | bc) -eq 1 ]]; then
    pass "Event Processor Wallet ($balance_eth ETH)"
    return 0
  else
    fail "Event Processor Wallet: Low balance ($balance_eth ETH)"
    return 1
  fi
}

check_channel_address() {
  local env_file=".stack/env/temporal-processor.env"
  local channel_address

  if [[ -f "$env_file" ]]; then
    channel_address=$(grep "TAGCASTER_CHANNEL_ADDRESS=" "$env_file" | cut -d'=' -f2)
  fi

  if [[ -z "$channel_address" ]]; then
    fail "Channel Address: Not configured"
    return 1
  fi

  local code
  code=$(cast code "$channel_address" --rpc-url localhost:8545 2>/dev/null)

  if [[ -n "$code" ]] && [[ "$code" != "0x" ]]; then
    pass "Channel Address (${channel_address:0:10}...)"
    return 0
  else
    fail "Channel Address: No contract at $channel_address"
    return 1
  fi
}

check_channel_funded() {
  local env_file=".stack/env/temporal-processor.env"
  local channel_address

  if [[ -f "$env_file" ]]; then
    channel_address=$(grep "TAGCASTER_CHANNEL_ADDRESS=" "$env_file" | cut -d'=' -f2)
  fi

  if [[ -z "$channel_address" ]]; then
    skip "Channel Funded: Address not configured"
    return 0
  fi

  local balance_wei
  balance_wei=$(cast balance "$channel_address" --rpc-url localhost:8545 2>/dev/null)

  local balance_eth
  balance_eth=$(cast from-wei "$balance_wei")

  # Check if >= 0.001 ETH
  if [[ $(echo "$balance_wei >= 1000000000000000" | bc) -eq 1 ]]; then
    pass "Channel Funded ($balance_eth ETH)"
    return 0
  else
    warn "Channel Funded: Low balance ($balance_eth ETH)"
    return 0  # Warning only
  fi
}

check_checkpoint_store() {
  local checkpoint_dir=".checkpoint"

  if [[ ! -d "$checkpoint_dir" ]]; then
    # Try to create it
    if mkdir -p "$checkpoint_dir" 2>/dev/null; then
      pass "Checkpoint Store (created $checkpoint_dir)"
      return 0
    else
      fail "Checkpoint Store: Cannot create directory"
      return 1
    fi
  fi

  # Test write permission
  local test_file="$checkpoint_dir/.healthcheck"
  if touch "$test_file" 2>/dev/null && rm "$test_file" 2>/dev/null; then
    pass "Checkpoint Store (writable)"
    return 0
  else
    fail "Checkpoint Store: Not writable"
    return 1
  fi
}
```

### Main Orchestrator

```bash
#!/usr/bin/env bash
#
# Local Stack Health Check
#
# Verifies all services are running and properly configured
# for TagBatcherWorkflow testing.
#
# Usage:
#   ./scripts/stack/services/healthcheck.sh
#   ./scripts/stack/stack-manager.sh healthcheck
#

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../../.." && pwd)"

cd "$ROOT_DIR"

# Source environment
if [[ -f .env ]]; then
  source .env
fi

# Initialize counters
PASSED=0
FAILED=0
WARNINGS=0

# [Include helper functions from above]
# [Include check functions from above]

run_healthcheck() {
  echo ""
  echo "Running local stack health check..."
  echo "═══════════════════════════════════════════════════"

  section "Infrastructure Services"
  run_check check_anvil_rpc
  run_check check_temporal_server
  run_check check_postgresql
  run_check check_graph_node
  run_check check_prometheus

  section "Temporal Processor"
  run_check check_tp_process
  run_check check_tp_workers
  run_check check_tp_metrics

  section "TagBatcherWorkflow Readiness"
  run_check check_batcher_singleton
  run_check check_tag_jobs_table
  run_check check_batching_enabled

  section "Wallet & Channel"
  run_check check_event_processor_wallet
  run_check check_channel_address
  run_check check_channel_funded

  section "Checkpoint Store"
  run_check check_checkpoint_store

  # Summary
  echo ""
  echo "═══════════════════════════════════════════════════"
  echo "Passed: $PASSED | Failed: $FAILED | Warnings: $WARNINGS"

  if [[ $FAILED -gt 0 ]]; then
    echo -e "${RED}❌ Health check FAILED${NC}"
    return 1
  elif [[ $WARNINGS -gt 0 ]]; then
    echo -e "${YELLOW}⚠️  Health check PASSED with warnings${NC}"
    return 0
  else
    echo -e "${GREEN}✅ Health check PASSED${NC}"
    return 0
  fi
}

# Run if executed directly
if [[ "${BASH_SOURCE[0]}" == "${0}" ]]; then
  run_healthcheck
fi
```

### Integration with stack-manager.sh

Add to `scripts/stack/stack-manager.sh`:

```bash
# Near top, source the healthcheck
source "$SCRIPT_DIR/services/healthcheck.sh"

# Add command handler (around line 630)
healthcheck)
  run_healthcheck
  ;;

# In start_all function, after services stabilize
start_all() {
  # ... existing start logic ...

  echo ""
  echo "Waiting for services to stabilize..."
  sleep 5

  echo ""
  run_healthcheck || echo "Some checks failed - review output above"
}
```

---

## Status Codes

| Code | Symbol | Meaning | Action |
|------|--------|---------|--------|
| PASS | ✓ | Check succeeded | Continue |
| FAIL | ✗ | Critical check failed | Block further testing |
| WARN | ⚠ | Non-critical issue | Continue with caution |
| SKIP | ○ | Check not applicable | Ignore |

---

## Example Output

```
Running local stack health check...
═══════════════════════════════════════════════════

Infrastructure Services
  ✓ Anvil RPC (block: 36773120)
  ✓ Temporal Server (healthy)
  ✓ PostgreSQL (connected)
  ✓ Graph Node (synced to block 36773118)
  ✓ Prometheus (metrics available)

Temporal Processor
  ✓ TP Process (PID: 12345)
  ✓ TP Workers (3 pollers on ets-farcaster-baseSepolia)
  ✓ TP Metrics (endpoint responding)

TagBatcherWorkflow Readiness
  ✓ Batcher Singleton (RUNNING)
  ✓ tag_jobs Table (exists, 0 jobs)
  ✓ Batching Enabled (true)

Wallet & Channel
  ✓ Event Processor Wallet (0.5 ETH)
  ✓ Channel Address (0xe9c40c41...)
  ⚠ Channel Funded (0.0005 ETH - low)

Checkpoint Store
  ✓ Checkpoint Store (writable)

═══════════════════════════════════════════════════
Passed: 14 | Failed: 0 | Warnings: 1
⚠️  Health check PASSED with warnings
```

---

## Dependencies

| Tool | Purpose | Install |
|------|---------|---------|
| `curl` | HTTP health checks | Pre-installed on macOS |
| `cast` | Blockchain queries | Part of Foundry (`foundryup`) |
| `psql` | PostgreSQL queries | `brew install postgresql` |
| `temporal` | Workflow queries | `brew install temporal` or npm |
| `jq` | JSON parsing | `brew install jq` |
| `bc` | Math comparisons | Pre-installed on macOS |

---

## Future Enhancements (Deferred)

- Cloud environment support (Temporal Cloud, Fly.io, AWS DynamoDB)
- Configurable check sets (minimal, full, batcher-only)
- JSON output for CI/CD integration
- Automatic remediation suggestions
- Integration with `/tp-status` command

---

## Related Files

| File | Purpose |
|------|---------|
| `scripts/stack/stack-manager.sh` | Main orchestrator |
| `scripts/stack/services/healthcheck.sh` | Health check implementation (NEW) |
| `scripts/stack/lib/config-loader.sh` | Environment/profile configuration |
| `apps/temporal-processor/src/config/index.ts` | Task queue definitions (lines 283-298) |
| `apps/temporal-processor/src/index.ts` | Batcher workflow startup (lines 115-145) |
| `apps/temporal-processor/src/db/schema.ts` | tag_jobs table schema |
| `apps/temporal-processor/docker-compose.yml` | PostgreSQL config (lines 6-8) |
| `packages/contracts/utils/accounts.ts` | Wallet positions (lines 33-72) |
