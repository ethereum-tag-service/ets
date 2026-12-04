# ETS Stack Smoke Test Findings

**Date**: 2026-02-20
**Branch**: `feature/ets-7gj-staging-loop`
**Bead**: ets-7gj.1
**Network**: Base Sepolia (Chain ID: 84532)

## Purpose

First operational test of the deployed staging stack. Verified each protocol layer independently to inform `/ets-status` design (ets-3xb) and the improvement cycle (ets-q98).

---

## Layer 1: Contracts (Base Sepolia)

10 contracts deployed via 14 Ignition entries (5 core protocol + 5 supporting: plugins, beacon, defaults; the extra 4 entries are UUPS proxies). The `enrichTarget` function lives on the ETSTarget contract (same address).

### Contract Addresses

| Contract | Address |
|----------|---------|
| AccessControls | `0xd6927A6EE391cB4e7D0b8Df72fFB5068A71E2BdF` |
| Token (ETSToken) | `0x2e34Bf3CE1D1C15cB9944DC25B40edcAedA5D69B` |
| Target (ETSTarget) | `0xAb1834358379Cc046545ee9D7622B4Bb3Fe4c7A5` |
| Core (ETS) | `0xF85a1AD2ef73B9C1D9B86EdC1F5ed347caD7CF9f` |
| ChannelFactory | `0x8258c9686532556c25752282E9ff6F59a2E42D44` |

### System Configuration

- **Tagging fee**: 0.0001 ETH
- **Fee distribution**: 100% to Platform Treasury (MVP)
- **Platform address**: `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` (Hardhat default account — intentional for MVP staging)

### Wallet Balances

| Role | Position | Address | Balance (ETH) |
|------|----------|---------|---------------|
| Deployer/Admin | 0 | `0x723cA26A8012Aa542DcF5612B3b953c17E2aff4E` | 5.001 |
| Pool 0 | 10 | `0x13775886B688cDe6e858b9ECC723876dff3F0724` | 0.161 |
| Pool 1 | 11 | `0xB7642eaE4f7246ABfF68562b068d4fC45206B12f` | 0.177 |
| Pool 2 | 12 | `0x92CFB88D6D9fFaf55827B8119f181DAa9e731352` | 0.185 |
| Clanker | 3 | `0x560342404d1Ee14A60DE067975a3ca14840A837f` | 0.471 |
| Event Processor | — | `0x2Ec13d553A02068B15AaA5cDbc863c8eA702AD4C` | 0.496 |
| Tagcaster operator | TC:0 | *(derive via `cast wallet address --mnemonic "$TAGCASTER_MNEMONIC"`)* | 2.000 |
| User1 | 13 | `0x8525bd9aAE20020fCB906cC58fa31b7d79d73147` | 0.172 |
| User2 | 14 | `0x24882Ba0805Fbdb18e7F8Feb6c3C5e530dca4d1b` | 0.220 |
| User3 | 15 | `0x37367831Bd05d95Ce698a2768C9D7735041cD75e` | 0.100 |
| User4 | 16 | `0x06B9F7e2344156B24DC96964Ea4a6352992Bd6B3` | 0.050 |

All pool wallets (pos 10-12) confirmed to have `EVENT_PROCESSOR_ROLE`.

### Channels Created

| Channel | Address | Block | Owner |
|---------|---------|-------|-------|
| TestChannel1 | `0xCFa951349b87E997721059f1f947f6D9761f9e2e` | 37917050 | User1 (pos 13) |
| TestChannel2 | `0x18725E79fde1632a57C14ed5Fb6Ca8eFF5Be2C3A` | 37917054 | User2 (pos 14) |
| **Tagcaster** | **`0xA9D25f2f94848f4a8374DcB93980BDAF2829Cd1b`** | 37917064 | TC operator (pos 0) |

### Tagging Records

- Applied `#smoke1771602402a` and `#smoke1771602402b` to `https://ethereum.org/smoke-1771602402` via TestChannel1 (block 37917059)
- Seed script (`STACK_PROFILE=staging-cloud`) created additional records with subgraph check bypassed

---

## Layer 2: ETS Core Processor

**App**: `ets-core-processor-staging` (Fly.io, sjc region)
**Temporal queue**: `ets-workflows-staging` (namespace: `ets-staging.ocgd9`)

### Health

```json
{"status":"ok","walletPool":{"enabled":true,"poolSize":3},"timestamp":"2026-02-20T15:50:30.810Z"}
```

### Key Metrics

| Metric | Value | Notes |
|--------|-------|-------|
| `ets_tp_workflows_total{type="TargetEnrichment",status="completed"}` | 2 | Both successful |
| `ets_tp_workflows_total{type="TagPromotion",status="completed"}` | 2 | Both successful |
| `ets_tp_workflow_duration_seconds` (TargetEnrichment avg) | ~2.7s | Includes metadata fetch + on-chain tx |
| `ets_tp_workflow_duration_seconds` (TagPromotion avg) | ~0.25s | Fast — below threshold, no coin mint |
| `ets_tp_workflows_running` | 0 | Idle at check time |
| `ets_tp_wallet_pool_size` | 3 | |
| `ets_tp_wallet_pool_available` | 3 | All idle |
| `ets_tp_wallet_acquisitions_total` | 2 | |
| `ets_tp_enrichments_total{status="success"}` | 2 | |
| `ets_tp_checkpoint_block` | **0** | **BUG: not advancing** |
| `ets_tp_checkpoint_lag_blocks` | 0 | Misleading (checkpoint_block is 0) |

### Event Streams

Polling debug shows processor is watching:
- **ETSToken** (`0x2e34Bf3CE1D1C15cB9944DC25B40edcAedA5D69B`) — TagCreated events
- **ETSTarget** (`0xAb1834358379Cc046545ee9D7622B4Bb3Fe4c7A5`) — TargetCreated events

**NOT watching**: ETS Core (`0xF85a1AD2ef73B9C1D9B86EdC1F5ed347caD7CF9f`) — TaggingRecordCreated events not in current polling debug output. TagPromotionWorkflow may trigger via a different mechanism.

### Observed Workflow (end-to-end)

1. On-chain tagging record created (block 37917059)
2. Processor detected TargetCreated event
3. Started `TargetEnrichmentWorkflow` (workflow ID: `target-enrichment-71869...`)
4. Fetched metadata from `https://farcaster.xyz`
5. Acquired wallet from pool (pool_1: `0xB764...`)
6. Called `enrichTarget` on-chain — tx `0x8940...`
7. Activity completed, wallet released

**Latency**: Event → enrichTarget tx confirmed: ~3s

### Issues Found

1. **`ets_tp_checkpoint_block` stuck at 0** — the checkpoint metric is registered but never updated. Chain tip was ~37917215 at test time. This means checkpoint lag alerting won't work.
2. **Event stream visibility** — no metric or log confirming which event streams are active vs. configured. The polling debug line is the only signal.

---

## Layer 3: Tagcaster Processor

**App**: `tagcaster-processor-staging` (Fly.io, sjc region, 1 active + 1 standby)
**Temporal queue**: `ets-tagcaster-staging`

### Health

```json
{
  "status": "ok",
  "batcher": {
    "running": true,
    "workflowId": "tag-batcher-singleton",
    "runId": "f38eb1c3-caa6-4f1e-8d1e-6728b53409e3",
    "status": "RUNNING"
  }
}
```

### State Flags (current)

| Flag | Value | Effect |
|------|-------|--------|
| TAGCASTER_ENABLED | true | Listener should be active |
| TAGCASTER_DRY_RUN | true | Mock txns only (no gas) |
| FARCASTER_BATCHING_ENABLED | true | Batcher singleton running |
| TAGCASTER_CHANNEL_ADDRESS | **NOT SET** | Listener may not be started |

### Key Metrics

| Metric | Value |
|--------|-------|
| `ets_tc_batcher_running` | 1 |
| `ets_tc_batcher_restarts_total` | 0 |
| `ets_tc_jobs_enqueued_total` | 0 |
| `ets_tc_jobs_pending` | 0 |
| `ets_tc_batches_submitted_total` | 0 |
| `ets_tc_jobs_completed_total` | 0 |
| `ets_tc_jobs_failed_total` | 0 |
| `ets_tc_metrics_stale` | 0 |

All zeros expected — no casts processed yet (channel address not set).

### Batcher Behavior

- Polling every ~2s via Temporal `claimPendingJobs` activity
- PostgresTagJobStore returning `claimedCount: 0` on every poll
- No errors, no restarts

### FarcasterListener Status

**No listener logs visible** in the recent log window. The batcher's 2s polling dominates the log stream. The listener may not start without `TAGCASTER_CHANNEL_ADDRESS` set, or its logs may have scrolled off after startup.

---

## Tagcaster Activation Sequence

When ready to activate Tagcaster on staging:

```bash
# Step 1: Set channel address (created during this smoke test)
flyctl secrets set TAGCASTER_CHANNEL_ADDRESS=0xA9D25f2f94848f4a8374DcB93980BDAF2829Cd1b \
  --app tagcaster-processor-staging

# Step 2: Disable dry-run (when ready for real txns)
# Edit fly.toml: TAGCASTER_DRY_RUN = 'false'
# Then redeploy: flyctl deploy --app tagcaster-processor-staging

# Step 3: Verify listener connects and jobs flow
flyctl logs --app tagcaster-processor-staging | grep -i "cast\|enqueue\|batch"
```

**Prerequisites for activation**:
- Tagcaster operator wallet funded (currently 2.0 ETH — sufficient)
- Channel address set as Fly secret
- DRY_RUN flipped to false and redeployed

---

## Observations for /ets-status Design (ets-3xb)

### Health signals that were useful

- `/health` JSON on both processors — structured, easy to parse
- `/metrics` Prometheus format — comprehensive counters and histograms
- `flyctl status` for machine state (started/stopped/standby)
- Wallet balance metrics (`ets_tp_wallet_balance_eth`) for funding alerts
- Batcher singleton status in Tagcaster health response

### Health signals that were missing

- `ets_tp_checkpoint_block` stuck at 0 — **checkpoint lag alerting broken**
- No metric for which event streams are active vs. configured
- No FarcasterListener connection status metric (connected/disconnected/error)
- No `TAGCASTER_CHANNEL_ADDRESS` status in health endpoint
- No Tagcaster state flag summary (ENABLED/DRY_RUN/BATCHING) in health response
- No deployer/admin wallet balance in processor metrics

### Commands to automate in /ets-status

| Command | Layer | Data |
|---------|-------|------|
| `curl <app>/health` | L2, L3 | Processor + batcher status |
| `curl <app>/metrics \| grep ^ets_` | L2, L3 | Workflow counts, wallet balances, job queue |
| `flyctl status --app <app>` | L2, L3 | Machine state |
| `cast balance <addr> --rpc-url <rpc>` | L1 | Deployer, pool, clanker balances |
| `cast block-number --rpc-url <rpc>` | L1 | Chain tip for lag calculation |
| `ets info --network baseSepolia` | L1 | Contract deployment verification |

### Layer isolation

- Layer 2 issues did NOT bleed into Layer 3 analysis — clean separation confirmed
- The batcher runs independently of the event processor
- Each layer's health endpoint is self-contained

