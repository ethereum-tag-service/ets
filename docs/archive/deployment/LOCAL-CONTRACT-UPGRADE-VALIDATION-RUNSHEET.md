# Local Contract Upgrade Validation Runsheet

Validate an ETS contract upgrade locally against an Anvil fork before running any live deployment.

This runsheet is for behavior validation on a local fork. It is not a substitute for the live upgrade process in [CONTRACT-UPGRADE-GUIDE.md](./CONTRACT-UPGRADE-GUIDE.md).

## When To Use This

Use this runsheet when you need to prove that:

- the upgrade transactions succeed on a local fork
- the upgraded contracts preserve existing state
- the new feature path works end-to-end
- the local subgraph can index the resulting events

Typical examples:

- UUPS proxy upgrades
- ETS Core or ETSToken feature upgrades
- changes that affect `configure-ets.ts`
- changes that emit new events that must appear in the local subgraph

## Preconditions

- `.env` contains `STAGING_MNEMONIC` and `ALCHEMY_API_KEY`
- dependencies are installed with `pnpm install`
- Hardhat work is run on Node 22
- you are targeting Base Sepolia fork validation unless you explicitly need another fork

## Validation Sequence

Run the steps in this order:

1. Start a fresh local fork
2. Compile contracts and validate upgrade parameters
3. Fund fork accounts that need gas
4. Run the local fork upgrade
5. Verify upgraded contract state on-chain
6. Start or restart graph-node
7. Run post-upgrade configuration
8. Exercise one real feature flow
9. Query the subgraph and compare with on-chain state
10. Record findings and caveats

Do not collapse this into "upgrade worked". Local validation is only useful if the feature path and indexing path both work.

## Step 1: Start A Fresh Fork

Use a fresh Anvil fork when validating an upgrade locally.

```bash
./scripts/stack/stack-manager.sh start anvil --profile dev-full
```

Why fresh matters:

- old fork state makes subgraph replay less reliable
- historical RPC reads can fail on long-lived fork state
- a fresh fork reduces false negatives during graph-node replay

Check the fork:

```bash
./scripts/stack/stack-manager.sh status anvil
```

## Step 2: Switch To Node 22 And Compile

```bash
cd packages/contracts
eval "$(fnm env)"
fnm use 22
pnpm compile
```

If compile fails here, stop. Local upgrade validation is not meaningful until the artifacts are current.

## Step 3: Validate Upgrade Parameters

Validate the parameter file against the deployment source of truth before sending any upgrade transaction.

```bash
cd packages/contracts
npx tsx scripts/deployment/validate-upgrade-params.ts \
  ignition/parameters/baseSepolia-upgrade.json \
  baseSepolia
```

This catches stale proxy addresses and invalid reward/config values before the upgrade runs.

## Step 4: Fund Required Accounts On The Fork

Forks do not automatically fund the `STAGING_MNEMONIC` accounts.

At minimum, ensure the deployer and any test actors have gas. The local fork upgrade script already funds the deployer if needed. Feature-level test scripts may fund their own actors as well.

If you are using custom actors outside the existing scripts, fund them before proceeding.

## Step 5: Run The Fork Upgrade

Use the fork-specific upgrade path for local validation.

```bash
cd packages/contracts
eval "$(fnm env)"
fnm use 22
npx tsx scripts/deployment/upgrade-fork.ts
```

Notes:

- this path is intended for local OP-chain fork validation
- it bypasses the live Ignition deployment constraints that do not behave well on an Anvil fork
- it should be treated as local behavior validation, not as a dry-run of live deployment mechanics

## Step 6: Verify On-Chain State Immediately

Check the upgraded contracts before you involve graph-node.

Examples:

```bash
cast call <TOKEN_PROXY> 'VERSION()(string)' --rpc-url http://localhost:8545
cast call <TOKEN_PROXY> 'getRewardSlots()((bytes32,uint16)[])' --rpc-url http://localhost:8545
```

Verify:

- the version is the expected upgraded version
- new config or storage fields are populated correctly
- existing state is still present

If on-chain state is wrong, stop here. Do not debug the subgraph until the chain state is correct.

## Step 7: Start Or Restart Graph Node

After the upgrade is in place, start or restart graph-node so the local subgraph uses the current fork and deployment data.

```bash
./scripts/stack/stack-manager.sh restart graph-node
```

Then confirm the local GraphQL endpoint exists:

```bash
curl -s -X POST http://localhost:8000/subgraphs/name/ets-local \
  -H "Content-Type: application/json" \
  -d '{"query":"{ _meta { block { number } hasIndexingErrors } }"}'
```

Do not treat container uptime as success. The useful check is whether the subgraph deployment is queryable.

## Step 8: Run Post-Upgrade Configuration

If your upgrade depends on refreshed configuration events or role setup, run the configure script after graph-node is up.

```bash
cd packages/contracts
eval "$(fnm env)"
fnm use 22
HARDHAT_NETWORK=baseSepolia npx hardhat run scripts/deployment/configure-ets.ts --network forkBaseSepolia
```

This is especially important when the subgraph depends on fresh emitted events such as release or platform configuration events.

## Step 9: Exercise One Real Feature Flow

Run a representative end-to-end action that uses the upgraded behavior.

Example for ETSToken mint validation:

```bash
cd packages/contracts
set -a
source ../../.env
set +a
node scripts/e2e-mint-tag-coin.mjs
```

A good validation flow should prove more than "transaction succeeded". It should show:

- feature transaction succeeded
- emitted events are correct
- on-chain reads match expectations
- the subgraph eventually indexes the new state

## Step 10: Query The Subgraph

Query the exact fields affected by the upgrade and compare them with chain state.

Example:

```bash
curl -s -X POST http://localhost:8000/subgraphs/name/ets-local \
  -H "Content-Type: application/json" \
  -d '{"query":"{ _meta { block { number } hasIndexingErrors } }"}'
```

For feature-level validation, query the feature entities directly, not only `_meta`.

For a tag coin mint flow, verify fields like:

- tag status
- coin address
- minter
- mint channel
- mint tx hash

## Pass Criteria

Consider the local validation successful only if all of these are true:

- upgrade transactions succeeded
- upgraded contracts return the expected version/config/state
- the representative feature flow succeeds
- the subgraph indexes the resulting events
- queried subgraph fields match on-chain truth

## Watchpoints

- Prefer a fresh fork over a reused long-lived fork.
- Keep the order strict: `fork -> preflight -> upgrade -> on-chain verify -> graph-node -> configure -> feature flow -> subgraph query`.
- "Graph node is running" and "subgraph is queryable" are different states.
- "Upgrade succeeded" and "feature works end-to-end" are different states.
- If graph-node replay stalls after a fresh restart on an old fork, suspect historical RPC/fork-state issues before suspecting the new contract logic.

## Related Docs

- [CONTRACT-UPGRADE-GUIDE.md](./CONTRACT-UPGRADE-GUIDE.md)
- [STAGING-RUNSHEET.md](./STAGING-RUNSHEET.md)
- [BASE-SEPOLIA-DEPLOYMENT.md](./BASE-SEPOLIA-DEPLOYMENT.md)
