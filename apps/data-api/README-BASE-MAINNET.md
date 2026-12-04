# Running Graph Node with Base Mainnet

This guide explains how to run a local Graph Node instance that indexes Base Mainnet events (both staging and production deployments) or localhost Anvil fork events.

## Prerequisites

1. **Infura API Key**: Required for Base Mainnet RPC access
   - Add to your root `.env` file: `INFURA_API_KEY=your_key_here`

2. **Docker**: Graph Node runs in Docker containers
   - Ensure Docker Desktop is running

3. **ETS Contracts**: Must be deployed on Base Mainnet
   - Check `packages/contracts/src/deployments.ts` for addresses

## Quick Start

### 1. Start Graph Node for Base Mainnet

```bash
cd apps/data-api

# For staging deployment on Base Mainnet:
pnpm graph:node-start:base
# Or: ./scripts/start-graph-node-with-network.sh staging

# For production deployment on Base Mainnet:
./scripts/start-graph-node-with-network.sh production

# For localhost Anvil fork:
./scripts/start-graph-node-with-network.sh localhost
```

This will:
- Configure Graph Node to connect to Base Mainnet via Infura (or localhost for Anvil fork)
- Start Docker containers (graph-node, IPFS, PostgreSQL)
- Expose GraphQL endpoint at http://localhost:8000

### 2. Generate Base Mainnet Subgraph Configuration

```bash
# For staging deployment:
pnpm graph:prepare:base
# This runs: pnpm generate-yaml:staging:base

# For production deployment:
pnpm generate-yaml:production:base
```

This creates `subgraph.yaml` with:
- Base Mainnet contract addresses from `deployments.ts`
- Correct network name: `base`
- Proper deployment blocks from deployment configuration

### 3. Create and Deploy Subgraph

```bash
# First time only - create the subgraph
pnpm graph:create-local

# Deploy to local Graph Node
pnpm graph:deploy:local-base-sepolia

# Or step by step:
pnpm codegen           # Generate TypeScript types
pnpm build             # Build the subgraph
pnpm graph:ship-local  # Deploy to local node
```

### 4. Query the Subgraph

GraphQL playground: http://localhost:8000

Example query:
```graphql
{
  tags(first: 10, orderBy: createdAt, orderDirection: desc) {
    id
    machineName
    displayVersion
    coinAddress
    status
    mintedAt
    creator {
      address
    }
  }
}
```

## Available Commands

| Command | Description |
|---------|-------------|
| `pnpm graph:node-start` | Start with localhost Hardhat (default) |
| `pnpm graph:node-start:base-sepolia` | Start with Base Sepolia testnet |
| `pnpm graph:node-start:base-mainnet` | Start with Base mainnet (production) |
| `pnpm graph:node-stop` | Stop all Graph Node containers |
| `pnpm graph:node-clean` | Clear graph data (keeps containers running) |
| `pnpm graph:prepare:base-sepolia` | Generate subgraph.yaml for Base Sepolia |
| `pnpm graph:deploy:local-base-sepolia` | Full deploy to local node with Base Sepolia config |

## Network Configuration

The script `start-graph-node-with-network.sh` supports:
- `localhost` - Local Hardhat node (default)
- `baseSepolia` or `staging` - Base Sepolia testnet
- `base` or `production` - Base mainnet

### Environment Variables

Set in Docker compose dynamically:
```bash
GRAPH_ETHEREUM_NETWORK="base-sepolia:https://base-sepolia.g.alchemy.com/v2/$ALCHEMY_API_KEY"
```

## Testing TAG Coin Creation Flow

1. **Start the stack**:
   ```bash
   # Terminal 1: Graph Node with Base Sepolia
   cd apps/data-api
   pnpm graph:node-start:base-sepolia
   pnpm graph:deploy:local-base-sepolia

   # Terminal 2: Temporal processor
   cd ../..
   ./scripts/start-stack.sh --network staging --services temporal
   ```

2. **Create a TAG coin**:
   ```bash
   cd packages/ets-cli
   pnpm build
   pnpm ets create-tag "bitcoin" --network baseSepolia
   ```

3. **Monitor events in GraphQL**:
   - Watch for `TagCreated` event from ETS
   - Wait ~15s for Temporal to deploy on Zora
   - See `CoinCreatedV4` event update Tag status to TOKENIZED
   - Monitor Uniswap V4 events (when added to subgraph)

## Troubleshooting

### "ALCHEMY_API_KEY not found"
Add your Alchemy API key to the root `.env` file

### Graph Node won't start
```bash
# Check Docker logs
cd apps/data-api/graph-node
docker compose logs graph-node

# Restart clean
pnpm graph:node-stop
pnpm graph:node-clean
pnpm graph:node-start:base-sepolia
```

### Subgraph deployment fails
```bash
# Ensure correct network in subgraph.yaml
grep "network:" subgraph.yaml
# Should show: network: base-sepolia

# Regenerate if needed
pnpm graph:prepare:base-sepolia
```

### No data showing up
- Verify contracts are deployed on Base Sepolia
- Check deployment blocks in `upgradeConfig/baseSepoliaStaging.json`
- Ensure events are being emitted on chain
- Check Graph Node is syncing: http://localhost:8020

## How It Works

1. **Docker Compose** uses environment variable for ethereum network:
   ```yaml
   ethereum: '${GRAPH_ETHEREUM_NETWORK:-mainnet:http://host.docker.internal:8545}'
   ```

2. **Start script** sets the correct RPC based on network:
   - localhost → `mainnet:http://host.docker.internal:8545`
   - baseSepolia → `base-sepolia:https://base-sepolia.g.alchemy.com/v2/$KEY`

3. **Subgraph YAML** must match the network identifier:
   - Network in docker: `base-sepolia`
   - Network in subgraph.yaml: `base-sepolia`

4. **Graph Node** indexes events from Base Sepolia in real-time

## Benefits

✅ Test real Base Sepolia events without deploying to The Graph Studio
✅ Instant feedback on subgraph changes
✅ Monitor complete TAG coin lifecycle locally
✅ Develop and test Uniswap V4 event indexing
✅ No cost for indexing (vs hosted service)

## Next Steps

After verifying the setup works:
1. Add Uniswap V4 event handlers to the subgraph
2. Index Zora coin trading events
3. Replace Zora SDK with subgraph queries in Explorer UI
4. Deploy to The Graph Studio for production use