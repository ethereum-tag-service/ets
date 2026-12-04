<!-- last-verified: 2026-11-24 -->
# Local Fork Stack-up - Path A Fresh Deploy

This page is the operator runbook for **Path A**: a fresh ETS contract deployment on a local Anvil fork of Base Sepolia.

| Path | Use it when | Contract state | Local state removed |
| ---- | ----------- | -------------- | ------------------- |
| **Path A: fresh deploy** | You need current-code contracts, fresh addresses, full-stack smoke coverage, or a clean local ledger. | Deploys new ETS contracts to Anvil and rebuilds package exports for `forkBaseSepolia`. Live Base Sepolia contracts still exist in pre-fork state but are ignored. | `.stack/`, `apps/data-api/.fork-block`, Anvil state volume, graph-node compose volumes, ETS Core Postgres volume (Channel API's `channel_api` schema; Channel API's start step reapplies its Drizzle migrations with `pnpm db:migrate`). |
| **Path B: upgrade rehearsal** | You need to rehearse a UUPS upgrade against already-deployed contracts. | Preserves existing deployment addresses and upgrades implementations/proxies as the rehearsal requires. | Should preserve the deployment under test unless the upgrade guide says otherwise. |

Use Path A for this epic's one-command fresh stack. Use Path B only for upgrade-specific work; see [UPGRADE-GUIDE.md](../deployment/UPGRADE-GUIDE.md).

The first command to try for Path A is:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

That command is intentionally local-only. It refuses non-loopback mutation RPCs and only supports `start all --profile dev-full --fresh`.

## Prerequisites

- Node v20.19.4 at the repo root and Node 22 for `packages/contracts` via `fnm`.
- pnpm v10.14.0.
- Docker daemon running.
- Foundry `cast` on `PATH`.
- `.env` or `.env.local` with:
  - `ALCHEMY_API_KEY` for the Base Sepolia fork source.
  - `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`.
  - CLI `PRIVATE_KEY` in the shell or `~/.config/ets/.env` so `ets tags create` can write during smoke.
  - Channel API values from `.env.template` when Channel API should be usable: at minimum `CHANNEL_API_ENABLED`, `CHANNEL_API_PORT`, `CHANNEL_API_POSTGRES_URL`, `CHANNEL_API_RPC_URL`, `CHAIN_ID`, `ETS_CHANNEL_API_KEY`, and `ETS_CHANNEL_API_TREASURY_KEY`.

Do not set a live RPC URL for the fresh path. Stack-manager forces `RPC_URL=http://127.0.0.1:8545` and `CHAIN_ID=84532` for the guarded workflow.

## One-command Path A

Run:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

The command does this in order:

1. Loads the `dev-full` profile and sets the fresh local Anvil context.
2. Validates that the mutation RPC is loopback-only.
3. Stops local services and removes the intended local state and Docker volumes.
4. Starts a fresh Base Sepolia Anvil fork at `http://127.0.0.1:8545`.
5. Verifies the fork chain ID and Anvil-only RPC methods.
6. Deploys fresh fork contracts with `pnpm --filter @ethereum-tag-service/contracts deploy:fork:baseSepolia`.
7. Rebuilds contract package exports as part of the deploy script so `@ethereum-tag-service/contracts/deployments` resolves `forkBaseSepolia`.
8. Funds local operator accounts with `packages/contracts/scripts/deployment/fund-local-operators.ts`: deployer, platform, and CLI `PRIVATE_KEY`.
9. Starts graph-node, deploys the local subgraph, and runs post-subgraph ETS configuration against the fresh fork RPC.
10. Starts Channel API and waits for `/healthz`.
11. Runs `scripts/stack/smoke-test.sh`.

No step starts an ETS-operated processor. Target data travels inside the
tagging transaction and graph-node indexes it directly from the
`TargetDataObserved` event.

Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. This stack does not start, fund, or configure it.

Expected wall time is dominated by contract deploy/build and graph-node startup. Treat "several minutes" as normal on a warm machine, and use the timing lines in `.stack/logs/contracts-deploy.log`, `.stack/logs/local-operator-funding.log`, `.stack/logs/smoke.log`, and the stack-manager output to find slow steps. The smoke target for stop-to-`tags create` and stop-to-`tags list visible` remains under two minutes on a warm local machine.

To validate the argument parsing and cleanup plan without deleting state:

```bash
STACK_FRESH_DRY_RUN=1 ./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

## Restart Boundary

Path A fresh deployment exports are valid for the Anvil fork that created them. Restarting individual app services is supported while that same Anvil fork is still running:

```bash
./scripts/stack/stack-manager.sh restart channel-api
```

After `./scripts/stack/stack-manager.sh stop all` stops Anvil, use the fresh command again:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

Do not use non-fresh `start all --profile dev-full` as a Path A recovery after Anvil has stopped. It starts a new ephemeral fork without redeploying fresh contracts, so the previously exported `forkBaseSepolia` addresses can have no local code and Path A smoke will fail at the fresh contract code check.

## Smoke And Evidence

`--fresh` invokes smoke automatically. For a stack that is already running, rerun the same verification with:

```bash
./scripts/stack/stack-manager.sh smoke
```

Smoke checks:

- Required local tools.
- Anvil RPC, chain ID, and Anvil-only methods.
- Fresh deployment exports and onchain code at exported addresses.
- CLI `anvilFork` account, balance, and contract address coherence.
- Subgraph manifest address coherence.
- ETSChannel info and policy state.
- Subgraph visibility for ETSChannel and a newly-created unique smoke tag.
- Channel API `/healthz` and `/channels/ETSChannel/capabilities` when enabled.

Evidence locations:

| Evidence | Location |
| -------- | -------- |
| Fresh startup step logs | `.stack/logs/*.log` |
| Smoke runner log | `.stack/logs/smoke.log` |
| Per-step smoke artifacts | `.stack/logs/smoke/` |
| Current Channel API log | `.stack/logs/channel-api.log` |
| Opt-in Path A e2e evidence | `.stack/evidence/path-a-fresh/<timestamp>/` |

## Manual CLI/API Spot Checks

For a manual verification pass, create a unique tag and apply it to a unique target before running `targets info`. `tags create` only registers tag strings; it does not create a target record for `https://example.com`.

```bash
MANUAL_SUFFIX="$(date -u +%Y%m%dT%H%M%SZ)"
MANUAL_TAG="#manual-verify-${MANUAL_SUFFIX}"
MANUAL_TARGET="https://example.com/ets-path-a-${MANUAL_SUFFIX}"

pnpm --dir packages/ets-cli ets --network anvilFork channel info ETSChannel
pnpm --dir packages/ets-cli ets --network anvilFork channel policy info ETSChannel
pnpm --dir packages/ets-cli ets --network anvilFork tags create "$MANUAL_TAG"
pnpm --dir packages/ets-cli ets --network anvilFork tags apply "$MANUAL_TARGET" "$MANUAL_TAG"
pnpm --dir packages/ets-cli ets --network anvilFork tags list --limit 50
pnpm --dir packages/ets-cli ets --network anvilFork targets info "$MANUAL_TARGET"
curl http://localhost:3001/healthz
curl http://localhost:3001/channels/ETSChannel/capabilities
```

The `tags list` output should include the fresh smoke tag and the manual tag. The `targets info` command should use `MANUAL_TARGET`; do not use a fixed URL unless this run has already created that target.

The opt-in e2e harness wraps the full fresh command, records sanitized stdout/stderr, per-step timings, address tables, chain/fork/subgraph metadata, health URLs, log tails, and stop-to-tag timings:

```bash
PATH_A_E2E_ALLOW_SKIP=1 scripts/e2e/path-a-fresh-stack-e2e.sh
```

It stops the stack at the end unless `PATH_A_E2E_LEAVE_RUNNING=1` is set and recorded in the summary.

## Inspecting Each Layer

Anvil:

```bash
cast chain-id --rpc-url http://127.0.0.1:8545
curl -s -X POST http://127.0.0.1:8545 \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","method":"anvil_nodeInfo","params":[],"id":1}'
./scripts/stack/stack-manager.sh logs anvil
```

Contracts and exports:

```bash
pnpm --filter @ethereum-tag-service/contracts deploy:fork:baseSepolia
pnpm --filter @ethereum-tag-service/contracts build
node -e 'process.env.ANVIL_TARGET="baseSepolia"; const {getDeployment}=require("./packages/contracts/dist/deployments.cjs"); console.log(getDeployment("baseSepolia"))'
```

Graph-node and subgraph:

```bash
./scripts/stack/stack-manager.sh logs graph-node
curl -s -X POST http://localhost:8000/subgraphs/name/ets-local \
  -H "Content-Type: application/json" \
  -d '{"query":"{ _meta { block { number } } channels(first:5) { id name } }"}'
```

Target-data observations (indexed directly from the tagging transaction):

```bash
curl -s -X POST http://localhost:8000/subgraphs/name/ets-local \
  -H "Content-Type: application/json" \
  -d '{"query":"{ targetDataObservations(first:5, orderBy: timestamp, orderDirection: desc) { id classification tagger channel attributionMode title } }"}'
```

Channel API:

```bash
./scripts/stack/stack-manager.sh logs channel-api
curl -s http://127.0.0.1:3001/healthz
curl -s http://127.0.0.1:3001/channels/ETSChannel/capabilities
```

CLI:

```bash
pnpm --filter @ethereum-tag-service/ets-cli ets --network anvilFork info --detailed
pnpm --filter @ethereum-tag-service/ets-cli ets --network anvilFork tags list --limit 20
```

## Troubleshooting

### `--fresh` refuses the RPC

Failure signature: `Refusing ... against non-loopback RPC` or `Local Anvil chainId mismatch`.

- Use only `./scripts/stack/stack-manager.sh start all --profile dev-full --fresh`.
- Do not run fresh mutations against `testnet-local`, `testnet-cloud`, or `mainnet`.
- Check `RPC_URL` in logs; it should be `http://127.0.0.1:8545`.

### CLI or Channel API shows stale addresses

- Rebuild contract exports: `pnpm --filter @ethereum-tag-service/contracts build`.
- Confirm `ANVIL_TARGET=baseSepolia` for consumers that resolve deployment exports.
- Check `.stack/logs/contracts-deploy.log` for the fresh deployment summary.
- If Channel API is already responding before stack-manager starts it, stop the stale process: `./scripts/stack/stack-manager.sh stop channel-api`, then check `lsof -i :3001`.

### Missing CLI key

Failure signatures include smoke failure during `ets info`, `ets tags create`, or CLI output with no current account.

- Export `PRIVATE_KEY` for the CLI account, or put it in `~/.config/ets/.env`.
- Rerun funding only if needed:
  ```bash
  pnpm --dir packages/contracts exec tsx scripts/deployment/fund-local-operators.ts --rpc http://127.0.0.1:8545 --chain-id 84532
  ```

### Missing roles or incomplete ETS configuration

- Check `.stack/logs/contracts-deploy.log` and `.stack/logs/graph-node.log`.
- Verify `ETS_DEPLOYER_KEY` and `ETS_PLATFORM_KEY` are set and valid.
- Re-run the full fresh command after fixing keys. Path A is meant to be disposable.

### Subgraph lag

- Smoke waits for ETSChannel and the smoke tag, but graph-node can lag while it catches up from the fork block.
- Inspect `_meta.block.number` and `.stack/logs/graph-node.log`.
- If the stack is otherwise healthy, rerun `./scripts/stack/stack-manager.sh smoke` before redeploying everything.

### Channel API capabilities returns 503

- Check `/healthz` first, then `.stack/logs/channel-api.log`.
- Confirm `CHANNEL_API_ENABLED=true` when write/capabilities routes should be active.
- Confirm the capabilities payload references the fresh policy plugin from `.stack/logs/smoke/contracts.tsv`.
- A stale Channel API process on port 3001 can keep serving old fork addresses; stop it and rerun the fresh command.
