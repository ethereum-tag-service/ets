# ETS Staging Deployment Runsheet

Deploy the full ETS staging stack (Base Sepolia) to cloud infrastructure.

## Prerequisites

Ensure these are configured in `.env` at the workspace root:

```bash
# Required
ALCHEMY_API_KEY=your-key
STAGING_MNEMONIC="your twelve word staging mnemonic"
TEMPORAL_API_KEY='your-temporal-cloud-api-key'
TEMPORAL_NAMESPACE='ets-staging.your-account'
TEMPORAL_SERVER_URL='us-west-2.aws.api.temporal.io:7233'
```

**CLI Tools Required:**
- `graph` CLI authenticated (`graph auth --studio`)
- `flyctl` CLI authenticated (`flyctl auth login`)
- `vercel` CLI authenticated (`vercel login`) and switched to ETS team (`vercel teams switch ethereum-tag-service`)

---

## Deployment Sequence

### Step 1: Deploy Subgraph to Graph Studio

```bash
cd apps/data-api

# Generate YAML for Base Sepolia staging
pnpm generate-yaml:staging:base

# Deploy to Graph Studio
pnpm deploy:staging:base
```

**Verify:** Check https://thegraph.com/studio/subgraph/ets-base-sepolia-staging/ for indexing progress.

---

### Step 2: Deploy Temporal Processor to Fly.io

```bash
cd apps/temporal-processor

# Deploy to Fly.io staging
./scripts/deploy-flyio.sh staging
```

**Verify:**
```bash
flyctl logs --app ets-temporal-processor-staging
# Look for: "Temporal worker started successfully"
```

---

### Step 3: Deploy Explorer to Vercel

For pnpm monorepos, use the prebuilt workflow:

```bash
cd apps/explorer

# First time only: Link to Vercel project
vercel link --yes

# Pull project settings (includes env vars)
vercel pull --yes

# Build locally (uses full monorepo context)
vercel build --prod

# Deploy prebuilt output
vercel deploy --prebuilt --prod
```

**Important:** After `vercel pull`, fix the Node version in `.vercel/project.json`:
```json
"nodeVersion": "20.x"
```

**Environment variables** are managed via CLI:
```bash
# View current env vars
vercel env ls

# Update subgraph URL (if changed)
# IMPORTANT: Use printf, not echo (echo adds trailing \n which breaks URLs)
vercel env rm NEXT_PUBLIC_SUBGRAPH_URL production --yes
printf '%s' "https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/latest" | vercel env add NEXT_PUBLIC_SUBGRAPH_URL production
```

Current env vars:

- `NEXT_PUBLIC_SUBGRAPH_URL=https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/latest`

---

## Verification Checklist

### Subgraph
```bash
curl -X POST https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/latest \
  -H "Content-Type: application/json" \
  -d '{"query":"{_meta{block{number}}}"}'
```

### Temporal Processor
```bash
flyctl status --app ets-temporal-processor-staging
flyctl logs --app ets-temporal-processor-staging
```

### Explorer
- Visit https://explorer-ethereum-tag-service.vercel.app
- Verify tags load from subgraph
- Check tag detail pages work

---

## URLs

| Component | URL |
|-----------|-----|
| Explorer | https://explorer-ethereum-tag-service.vercel.app |
| Subgraph | https://api.studio.thegraph.com/query/87165/ets-base-sepolia-staging/version/latest |
| Fly.io Dashboard | https://fly.io/apps/ets-temporal-processor-staging |
| Temporal Cloud | https://cloud.temporal.io/namespaces/ets-staging.ocgd9 |

---

## Troubleshooting

### Vercel build fails with pnpm
Use the prebuilt workflow (`vercel build --prod` then `vercel deploy --prebuilt --prod`). This builds locally with full monorepo context.

### Temporal worker not connecting
Check that `TEMPORAL_API_KEY`, `TEMPORAL_NAMESPACE`, and `TEMPORAL_SERVER_URL` are set in `.env` and that secrets were staged with `flyctl secrets set --stage`.

### Subgraph indexing stuck
Check Graph Studio for error logs. Common issues:
- Wrong network name (should be `base-sepolia` for staging)
- Missing startBlock values

### Subgraph "state at block X is pruned" errors

**Problem:** Graph Studio's shared RPC nodes prune historical state on testnets. When subgraph handlers make `eth_call` to read contract state (e.g., `tagMaxStringLength`, `platformPercentage`), they fail on older blocks.

**Why it happens:**

- Testnet nodes aggressively prune state to save costs
- Subgraph handlers execute `eth_call` at the block being indexed
- If that block's state is pruned, the call fails

**Root cause fix (applied):** The `logCritical()` function in `apps/data-api/src/utils/logCritical.ts` was changed from `log.critical()` to `log.error()`. In Graph Node, `log.critical()` halts indexing, but our handlers have valid fallback values for reverted calls.

**Workaround (if still stuck):** Run `configure-ets.ts` to emit fresh events at current block height:

```bash
cd packages/contracts
HARDHAT_NETWORK=baseSepolia npx tsx scripts/deployment/configure-ets.ts
```

This emits `ReleaseAddressesEmitted` and other events at the current (non-pruned) block, allowing the subgraph to read contract state successfully.

---

## Seeding Test Data

The stack-manager's `seed` and `seed-trades` commands support the `staging-cloud` profile for seeding data against the live staging environment.

### Usage

```bash
# Set the profile for staging-cloud
export STACK_PROFILE=staging-cloud

# Seed tagging records (creates tags, channels, tagging records)
./scripts/stack/stack-manager.sh seed 4

# Execute trades on minted TAG coins
./scripts/stack/stack-manager.sh seed-trades 10
```

### What seed does on staging-cloud

1. **Skips faucet funding** - accounts must be pre-funded on Base Sepolia
2. **Uses live RPC** - connects to Base Sepolia via Alchemy
3. **Uses Graph Studio** - queries the staging subgraph
4. **Uses baseSepolia network** - CLI targets Base Sepolia contracts

### Prerequisites for seeding

- Accounts at HD positions 10-13 (User1-User4) have ETH on Base Sepolia
- `STAGING_MNEMONIC` is set in `.env`
- `ALCHEMY_API_KEY` is set in `.env`
- Temporal Processor is running (Fly.io) to mint TAG coins
