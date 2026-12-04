<!-- last-reviewed: 2026-11-24 -->
# ETS Deployment Guide

How ETS contracts are deployed, configured, and upgraded across environments. Includes the Base Mainnet checklist and environment promotion lifecycle.

> **For upgrades**: See [UPGRADE-GUIDE.md](UPGRADE-GUIDE.md) for the step-by-step upgrade procedure.
>
> **No protocol service to deploy**: A deployment is contracts plus the subgraph. Target data is emitted by the contracts in the tagging transaction and indexed directly; there is no ETS-operated processor. External cleanup of the removed ETS Core Processor is in [ETS-CORE-PROCESSOR-DECOMMISSION.md](ETS-CORE-PROCESSOR-DECOMMISSION.md).
>
> **For config internals**: See [packages/contracts/config/README.md](../../packages/contracts/config/README.md) for how the Hardhat configuration model works.

## Deployment Concepts

### Environments

ETS operates across four environments with a strict promotion flow:

```
Local Dev --> Local Staging --> Cloud Staging --> Production
 Hardhat      Base Sepolia     Base Sepolia     Base Mainnet
 (31337)       (84532)          (84532)          (8453)
```

| Environment | Network | Chain ID | When to Use |
|-------------|---------|----------|-------------|
| **hardhat** | In-process EDR | 31337 | Unit tests (`pnpm test`) |
| **localhost** | Anvil (external) | 31337 | Local development, full-stack testing |
| **forkBaseSepolia** | Anvil fork | 84532 | Pre-deploy validation, upgrade testing, E2E tests |
| **baseSepolia** | Base Sepolia | 84532 | Staging / testnet |
| **base** | Base Mainnet | 8453 | Production |

### Account Roles

Two operational accounts handle deployment and protocol administration. The optional Channel API adds its own submitter and treasury keys. See [KEY-MANAGEMENT.md](KEY-MANAGEMENT.md) for full details.

| Role | Env Var | Responsibilities |
|------|---------|-----------------|
| **ETSAdmin** | `ETS_DEPLOYER_KEY` | Contract deployment, UUPS upgrades, admin configuration, role grants |
| **ETSPlatform** | `ETS_PLATFORM_KEY` | Platform operations, fee collection, contract linking |

Keys are stored in Bitwarden Secrets Manager and loaded via `.env.local` (gitignored). The same env var names are used across all environments -- the values differ per machine.

> **Test accounts**: The `hardhat` network uses Hardhat's built-in 20 default accounts. No env vars needed for tests.

### Deployment Tools

| Tool | When | Why |
|------|------|-----|
| **Hardhat Ignition** | Fresh deploys + upgrades on real networks | Full deployment management, journaling, parameter files |
| **upgrade-driver.ts** | Upgrades on Anvil forks | Ignition's gas estimation breaks on OP forks; the driver uses explicit gas limits |
| **configure-ets.ts** | After any fresh deploy | Grants roles, links contracts, creates default channel |

### The `HARDHAT_NETWORK` Pattern

Hardhat reads `process.env.HARDHAT_NETWORK` at config load to select the deployment profile and load the correct private keys. Always set it as an env var prefix:

```bash
# CORRECT -- PKs loaded from .env.local
HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy ...

# WRONG -- default (empty) accounts, will fail on live networks
npx hardhat ignition deploy ... --network baseSepolia
```

## Fresh Deployment (New Network)

A fresh deployment creates all ETS contracts from scratch. This is rare -- typically only done once per network.

### Prerequisites

- Contracts compile: `pnpm compile`
- Tests pass: `pnpm test`
- `.env.local` has `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`
- Deployer account funded with ETH on target network
- `ALCHEMY_API_KEY` or `INFURA_API_KEY` for RPC access

### Procedure

#### 1. Deploy Contracts

```bash
cd packages/contracts

# Local (Anvil running on :8545)
HARDHAT_NETWORK=localhost npx hardhat ignition deploy ignition/modules/ETSFullDeploy.ts --network localhost

# Base Sepolia
HARDHAT_NETWORK=baseSepolia npx hardhat ignition deploy ignition/modules/ETSFullDeploy.ts --network baseSepolia
```

#### 2. Configure Contracts

Post-deployment setup: role grants, contract linking, default channel creation.

```bash
HARDHAT_NETWORK=baseSepolia npx hardhat run scripts/deployment/configure-ets.ts --network baseSepolia
```

This script:
- Grants `DEFAULT_ADMIN_ROLE` to ETSPlatform
- Sets up role admin hierarchy (CHANNEL_ADMIN -> CHANNEL_FACTORY -> CHANNEL)
- Grants operational roles to each account
- Links contracts (ETSCore <-> ETSToken)
- Creates the default ETSChannel

DevBuy extension config (when enabled):
- Set `clankerDevBuyExtension` in the chain config and re-run `configure-ets.ts` to apply it.
- If the extension is unset (zero address), ETH-in mints will revert when callers send `msg.value > 0`.
- Base Sepolia validation does not imply Base Mainnet readiness; verify the extension on each chain.

#### 3. Verify Contracts (Testnet/Mainnet Only)

```bash
npx hardhat verify --network baseSepolia <implementation-address>
```

Basescan auto-detects UUPS proxies and links implementations.

#### 4. Generate Exports

Update TypeScript exports so other packages can import addresses and ABIs:

```bash
npx tsx scripts/build/generate-ignition-exports.ts
pnpm build
```

#### 5. Update deployments.ts

If `generate-ignition-exports.ts` doesn't cover the new network, manually add the contract addresses to `src/deployments.ts`.

## Contract Upgrades

ETS uses UUPS proxies for upgradeable contracts. Upgrades deploy new implementation contracts and point existing proxies at them. Storage is preserved.

The full upgrade procedure is documented in **[UPGRADE-GUIDE.md](UPGRADE-GUIDE.md)**.

## Local Development Stack

The stack manager starts all services for local development:

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
```

This starts an Anvil fork, deploys and configures fresh contracts, starts graph-node and Channel API, then runs smoke verification. All services read PKs from `.env.local`.

See [LOCAL-FORK-STACKUP.md](../development/LOCAL-FORK-STACKUP.md) and `scripts/stack/README.md` for full stack documentation.

## Environment Setup

### First-Time Setup

```bash
# 1. Install dependencies
pnpm install

# 2. Configure git hooks
git config core.hooksPath .hooks

# 3. Create .env.local with your keys
cat > .env.local << 'EOF'
ETS_DEPLOYER_KEY=0x...
ETS_PLATFORM_KEY=0x...
ALCHEMY_API_KEY=...
BASESCAN_API_KEY=...
EOF

# 4. Build
pnpm build
```

### Environment Variable Reference

| Variable | Required | Purpose |
|----------|----------|---------|
| `ETS_DEPLOYER_KEY` | Yes (deploys) | Admin/deployer private key |
| `ETS_PLATFORM_KEY` | Yes (deploys) | Platform operations private key |
| `ALCHEMY_API_KEY` | Yes (testnet) | Alchemy RPC for Base Sepolia |
| `INFURA_API_KEY` | Yes (mainnet) | Infura RPC for Base Mainnet |
| `BASESCAN_API_KEY` | Yes (verify) | Contract verification on Basescan |
| `DEPLOYMENT_ID` | Mainnet only | `"staging"` or `"production"` -- selects profile for Base Mainnet |

## Environment Promotion Lifecycle

### Local Development -> Local Staging -> Cloud Staging -> Production

| Phase | Blockchain | Indexing | Purpose |
|-------|-----------|----------|---------|
| Local Dev | Anvil fork (84532) or localhost (31337) | Local graph-node | Rapid iteration |
| Local Staging | Base Sepolia (84532) | Local graph-node | Debug staging chain locally |
| Cloud Staging | Base Sepolia (84532) | Graph Studio | Validate the deployed contracts and subgraph |
| Production | Base Mainnet (8453) | Graph Studio | Live system |

### Change Workflow

1. **Local Dev**: Make changes, test locally with `pnpm test`
2. **Local Staging**: Switch to Base Sepolia config, test against real blockchain
3. **Cloud Staging**: Deploy contracts and subgraph to Base Sepolia
4. **Production**: Deploy to Base Mainnet after staging validation

### Approval Process

- **Staging**: Developer can self-deploy; notify team
- **Production**: Requires code review, staging validation, team approval (2 members), scheduled maintenance window, and rollback plan

### Testing Requirements Before Each Deployment

1. Unit tests: `pnpm test`
2. Integration tests: `pnpm test:integration`
3. E2E tests: Full flow validation
4. Gas estimation: Ensure reasonable costs
5. Load testing: For production deployments

## Base Mainnet Deployment

### Pre-Deployment Requirements

- [ ] Base Mainnet RPC endpoint configured (Alchemy recommended)
- [ ] Role-separated private keys generated and secured
- [ ] Sufficient ETH: ~0.5 ETH staging, ~1.0 ETH production
- [ ] Basescan API key for contract verification
- [ ] The Graph Studio account with API deploy key
- [ ] Parameter files ready: `ignition/parameters/base-staging.json`
- [ ] All changes committed, dependencies installed, contracts compiled

### Staging Deployment Phases

#### Phase 1: Deploy Contracts

```bash
cd packages/contracts

HARDHAT_NETWORK=base pnpm hardhat ignition deploy ignition/modules/ETSCore.ts \
  --network base \
  --deployment-id staging \
  --parameters ignition/parameters/base-staging.json \
  --verify
```

Artifacts land in `ignition/deployments/chain-8453-staging/`. Then:

```bash
tsx scripts/generate-ignition-exports.ts
HARDHAT_NETWORK=base DEPLOYMENT_ID=staging tsx scripts/configure-ets.ts
```

#### Phase 2: Deploy Subgraph

Every published version needs its `apps/data-api/CHANGELOG.md` entry first
(["Subgraph Schema Changes"](#subgraph-schema-changes), step 3). A bare
`graph deploy` does not check for it, so run the check before deploying:

```bash
cd apps/data-api
node scripts/check-changelog.mjs --publishing <version>   # stops here when the entry is missing
pnpm generate-yaml --target base --environment staging
pnpm codegen && pnpm build
graph auth --studio [deploy-key]
graph deploy --studio ets-base-staging --version-label v<version>
```

Test query after sync (5-15 min):
```graphql
{
  tags(first: 5, orderBy: timestamp, orderDirection: desc) {
    id
    tagId
    coinAddress
    originalInput
    status
  }
}
```

#### Phase 3: Verify Target-Data Indexing

No service deploy is needed: target data reaches the subgraph from the
`TargetDataObserved` event in the tagging transaction. Build and link the CLI
once, then apply a tag with a target-data observation and query it:

```bash
cd packages/ets-cli && pnpm build && pnpm link
ets tags apply "https://example.com/staging-check" "#testflow-staging" \
  --network base --attribution self --target-data '{"title":"Staging check"}'
```

```graphql
{
  targetDataObservations(first: 5, orderBy: timestamp, orderDirection: desc) {
    id
    classification
    tagger
    channel
    attributionMode
    title
  }
}
```

#### Phase 4: Deploy Explorer Frontend

```bash
cd apps/explorer
pnpm build && vercel --prod
```

Tagscan reads the subgraph from two server-only variables in the Vercel
project: `SUBGRAPH_URL`, The Graph Network gateway URL
(`https://gateway.thegraph.com/api/deployments/id/<deployment id>`), and
`GRAPH_API_KEY`, set from the secrets manager. A Graph Studio deploy does
not move Tagscan: publish the version to The Graph Network, then set
`SUBGRAPH_URL` to the new deployment's gateway URL.

#### Phase 5: End-to-End Validation

Uses the CLI built and linked in Phase 3.

```bash
ets tags create "#testflow-staging-2" --network base --channel ETSChannel
```

`tags create` registers the tag only; it mints no coin.

Verify:
- [ ] Transaction confirmed on Basescan
- [ ] Subgraph indexes the tag with status `REGISTERED` (it stays `REGISTERED` until a user mints its coin through `mintTagCoin`)
- [ ] Subgraph indexes the Phase 3 observation as `VALID` with its tagger, channel, and attribution mode
- [ ] Explorer displays the tag and the Phase 3 observation with its provenance

### Production Deployment

**Prerequisites**:
- Staging validated and stable for 1-2 weeks
- No critical issues in staging
- Production private keys secured
- Production budget allocated

Follow identical steps as staging, replacing:
- `staging` -> `production` in all commands
- Use `base-production.json` parameters
- Use production private keys
- Deploy subgraph to `ets/base` (not `ets/base-staging`)

### Emergency Rollback

```bash
# 1. Unpublish subgraph (deprecate version in Graph Studio)

# 2. Rollback explorer
vercel rollback

# 3. Investigate, fix, test on staging, redeploy
```

## Subgraph Schema Changes

A change to `apps/data-api/schema.graphql` reaches consumers as a new
subgraph deployment. graph-node indexes every deployment from its start
block, so a schema change always means a full reindex, and the old and new
deployments serve side by side until every consumer has moved.

### Consumers

| Consumer | Reads | Setting |
|---|---|---|
| Public data endpoint (`apps/data-endpoint`, `sepolia.data.ets.xyz`) | A pinned gateway deployment | `SUBGRAPH_URL` in its Vercel project |
| Tagscan (`apps/explorer`) | A pinned gateway deployment | `SUBGRAPH_URL` and `GRAPH_API_KEY` in its Vercel project |
| t4.ag (`t4.ag`, github.com/ethereum-tag-service/t4ag; outside this repository, so the consumer check does not see its queries) | The public data endpoint, from the browser | `NEXT_PUBLIC_SUBGRAPH_URL` in its Vercel project `ets-t4ag`; default in its `lib/config.ts` |
| ETS CLI (`packages/ets-cli`) | Studio `version/latest` | `SUBGRAPH_URLS` in `src/core/context.ts`; `ETS_SUBGRAPH_URL` overrides |
| Shared config (`packages/config`) | A pinned Studio version | `TARGET_VERSIONS` in `src/subgraph.ts`; `SUBGRAPH_VERSION_*` overrides |
| marketing-agent (`apps/marketing-agent`) | Whatever it is pointed at | `GRAPH_ENDPOINT` |
| Tagcaster viewer `tagcaster-web` (`tagcaster.app`, the `web/` app in github.com/ethereum-tag-service/tagcaster; outside this repository, so the consumer check does not see its queries) | A pinned gateway deployment, server-side | `SUBGRAPH_URL` and `SUBGRAPH_API_KEY` in its Vercel project |
| Outside readers | The public data endpoint | none: the endpoint's URL does not change |

The CLI follows `version/latest`, so it moves to a new version as soon as the
version is deployed to Studio, before any repointing. The data endpoint
serves `/schema.graphql` from the commit it was built from, which can
describe a newer version than its `SUBGRAPH_URL` until it is repointed.

### The consumer check

`pnpm check:graphql` (`scripts/graphql/check-consumer-queries.mjs`) collects
every GraphQL document in the repository's JavaScript and TypeScript files,
and every tracked `.graphql`/`.gql` file that holds operations or fragments,
and validates it against the API schema graph-node generates from
`schema.graphql` (`scripts/graphql/subgraph-api-schema.mjs` builds that
schema: query fields, `_filter` inputs, `_orderBy` enums, `_meta`, fulltext
fields). The Verify workflow runs it on every pull request that touches the
schema or a consumer, so a pull request that removes a field, filter or enum
value fails while any consumer still uses it, naming the consumer file and
line.

- `pnpm check:graphql --schema-ref <commit>` validates the same consumers
  against the schema at another commit, such as the one the serving
  deployment was built from.
- `pnpm check:graphql --schema <file>` validates against a schema file.
- `pnpm check:graphql --list` prints every document found.

What it does not cover:

- Variable values. A sort field or enum passed as a variable
  (`$orderBy: Channel_orderBy!`, default `firstSeen` in the CLI) is checked
  only for its type name, not its value.
- Filter objects passed as a `$where` variable. Their keys and enum values
  are built at runtime and are not checked: the target page's scope
  (`apps/explorer/lib/plain/target-page.ts`, `where: { target: id }`), the
  list cursor filters (`apps/explorer/lib/plain/cursor.ts`, `listVariables`:
  `<sortField>_lt`/`_gt` and `id_lt`/`id_gt` under `or`), and the sitemap's
  `after` filters (`apps/explorer/lib/plain/sitemap.ts`, `afterWhere`).
- Documents outside JavaScript and TypeScript: `curl` queries in
  `scripts/stack/` and `scripts/e2e/`, and examples in Markdown.
- Test files, which send documents to stubbed fetches.
- Server limits that are not schema rules (`first` at most 1000, `skip` at
  most 5000).

The check is stricter than graph-node in one way: graph-node runs GraphQL
spec validation only when `ENABLE_GRAPHQL_VALIDATIONS` is set, and the check
always runs it (allowing `ID` where `String` is expected, which graph-node
coerces).

### Procedure

1. **Classify the change.** Additive: a new entity, field, filterable field
   or enum value. Breaking: removing or renaming a type, field, argument or
   enum value; changing a field's type or nullability; changing what a value
   means. A rename is a removal plus an addition. A new enum value is
   additive for the schema but breaking for a consumer that filters on it or
   handles every value, until that consumer reads the new deployment.
2. **Ship consumers that work on both schemas first.** Every consumer must
   work against the deployment that serves now and the one that will. In the
   pull request that changes `schema.graphql`, `pnpm check:graphql` checks
   the consumers against the new schema; also run
   `pnpm check:graphql --schema-ref <commit the serving deployment was built from>`.
   Both must pass. Filter only with values both schemas have, translate old
   values to new ones where responses are read, and do not select a new field
   until the consumer reads a deployment that has it. Merge and deploy these
   consumer changes before publishing the subgraph.
3. **Write the changelog entry.** Every published version has an entry in
   `apps/data-api/CHANGELOG.md`, including a version that changes only how
   a value is counted. Add `## v<version>` above the previous entry, in the
   pull request that changes the subgraph, with the same layout as the
   entries there: `Deployed to Graph Studio`, `Published to The Graph
   Network`, `Deployment ID`, `### What changed` and `### Query changes`.
   Write it for someone who queries the subgraph and has not read the
   code: the fields, entities and enum values added, renamed or removed,
   any existing field whose meaning or counting changed, and what to
   change in a query, or "No query changes needed". Until the version is
   published, the two dates and the deployment ID hold
   `TO BE FILLED AT PUBLISH`. What is enforced, and where:
   - **Pull request.** `pnpm check:subgraph-changelog --base <base commit>`
     (Verify workflow, GraphQL Consumers job) looks at these paths:
     `schema.graphql`, `src/mappings/`, `src/entities/`, `src/utils/`,
     `templates/subgraph.yaml.mustache` and `scripts/generate-yaml.ts`
     under `apps/data-api`, and `packages/contracts/src/abi-data/*.abi.json`.
     When one of them differs from the pull request's base (a renamed file
     counts under both its old and its new path), it fails unless the
     changelog has an entry for a version newer than the one in
     `src/version.ts` and `apps/data-api/CHANGELOG.md` itself differs from
     the base. An unpublished entry that is already on the base does not
     cover a later change: that change has to be added to it.
   - **Every run of that job.** `pnpm check:subgraph-changelog` fails when
     the version in `src/version.ts` has no entry, when entries are out of
     order or duplicated, when an entry lacks one of the five parts above,
     or when the entry for the `src/version.ts` version or an older one
     holds a placeholder.
   - **Deploy.** `apps/data-api/scripts/deploy.ts` and
     `scripts/stack/services/cloud-subgraph.sh` run the check with
     `--publishing <version>` and do not deploy to Studio a version that
     has no entry.
   - **Not checked by any of them:** what the entry says. Whether it lists
     every change, and whether each statement is true, is for the author
     and the reviewer.
4. **Publish the new version alongside the old.** Deploy a new Studio
   version label (`v0.1.3` after `v0.1.2`) with
   `./scripts/stack/stack-manager.sh cloud-deploy staging --only subgraph`
   or `pnpm deploy:staging:base` in `apps/data-api`; both run the
   changelog gate. A bare `graph deploy --studio` skips it: run
   `node apps/data-api/scripts/check-changelog.mjs --publishing <version>`
   first. The old version keeps serving.
   The label comes from `apps/data-api/src/version.ts`.
   The new version reindexes from the start block. It is ready when
   `_meta { block { number } hasIndexingErrors }` shows the chain head and
   `false`. Publish it to The Graph Network for the gateway consumers, and
   record the version and deployment ID in
   [BASE-SEPOLIA-DEPLOYMENT.md](BASE-SEPOLIA-DEPLOYMENT.md). Replace the
   three placeholders in the changelog entry with the Studio deploy date,
   the network publish date and the deployment ID, in the pull request
   that moves `src/version.ts` to the new version.
5. **Repoint consumers one at a time, the data endpoint first.** For each
   consumer in the table above: change its setting, redeploy it, and run a
   smoke query through it that selects `_meta { deployment }` (it must name
   the new deployment ID) and the part of the schema that changed. Move to
   the next consumer only when the smoke query passes. Change the default in
   code (`packages/config/src/subgraph.ts`) in a pull request. The ETS CLI is the exception to this order: it reads Studio's
   `version/latest`, so it moves to the new version in step 4, before the
   data endpoint. That is why step 2 must already cover it.
6. **Remove shims.** When every consumer reads the new deployment, remove
   the code that handled both schemas. The `--schema-ref` run against the
   old schema is no longer needed.
7. **Retire the old deployment.** When no setting or default in the table
   names the old version, unpublish it from The Graph Network and mark it
   retired in the deployment record.

### Worked example: ets-zpdc.21

ets-zpdc.21 (#846) changed `TagStatus` from `PENDING` to `REGISTERED` and
removed the never-written `MINTED` and `FAILED`: a breaking change.

- **Expand.** #846 changed the consumers only; the serving deployment was
  still `v0.1.2`, which returned `PENDING`. #846 made Tagscan translate
  `PENDING` to `REGISTERED` where it read responses
  (`aliasPendingTagStatus` in `apps/explorer/lib/subgraph.ts`). t4.ag and
  the marketing-agent filtered only with `status: TOKENIZED` and
  `status_not: TOKENIZED`, which both schemas accept. The review of #846
  found by hand that the marketing-agent's `status_in: [TOKENIZED, MINTED]`
  filter would fail on the new schema; the consumer check now finds that
  kind of use. `pnpm check:graphql --schema-ref 66f9b2a9^` (the schema
  before #846) and `pnpm check:graphql` (after) both passed on `main` after
  #846. The `--schema-ref` run stopped passing when the contract step moved
  t4.ag to `status: REGISTERED`, as expected once nothing serves the old
  schema.
- **Publish.** `v0.1.3` (deployment
  `QmXrYCBYcn2gzJuHBVCHzjnE9De7FYVcmZD61hycDTgx4r`), reindexed from the
  start block and published beside `v0.1.2`.
- **Repoint.** The data endpoint first, then Tagscan, t4.ag and the rest,
  each with a smoke query that filters on `status: REGISTERED`. The code
  defaults (`apps/t4ag/lib/config.ts`, `packages/config/src/subgraph.ts`)
  moved to `v0.1.3` in a follow-up pull request.
- **Contract.** That pull request also removed `aliasPendingTagStatus` and
  moved t4.ag's filters to `status: REGISTERED`. Retiring `v0.1.2` is
  pending.

### Outside consumers

Once the repository and the data endpoint are public, readers outside this
repository query the schema, and the consumer check cannot see their
queries. For them:

- **Additive first.** A version adds; it does not remove in the same
  version.
- **Deprecate before removing.** Mark a field with
  `@deprecated(reason: "...")` in `schema.graphql`, naming the replacement
  and the version that removes it. An enum value to be removed is announced
  in the changelog entry.
- **Schema changelog.** Each published version gets an entry in
  `apps/data-api/CHANGELOG.md` listing the types, fields and enum values it
  added, deprecated and removed (step 3 of the procedure, which also says
  what `pnpm check:subgraph-changelog` enforces: that the entry exists and
  has its required parts, not what it lists).
- **Grace period.** 21 days between deprecation and removal. The
  deprecation reason and the changelog entry state the removal date, and
  the removal ships no earlier. The data endpoint's URL stays the same
  across versions, so repointing it is when outside readers see a change.

## Rollback Procedures

### Smart Contract Rollback

Contracts are immutable, but with UUPS proxies you can:
1. Deploy a new (fixed) implementation
2. Point proxy to the new implementation
3. Use circuit breaker pattern for emergency stops

## Troubleshooting

### Contract Deployment Issues

**Gas estimation failures**: Increase gas settings in `hardhat.config.ts` (`gasMultiplier: 1.2`).

**Deployment address mismatch**: Run `tsx scripts/generate-ignition-exports.ts` again.

**Nonce issues**: Wait 30s and retry.

### Subgraph Issues

**Indexing errors**: Verify contract addresses in `subgraph.yaml` match deployed addresses.

**No data returned**: Wait for initial sync (5-15 minutes), check Graph Studio sync status.

### Deployment Log Template

```markdown
# Base Mainnet Deployment - [DATE]

## Contract Addresses
- ETSAccessControls: 0x...
- ETSToken: 0x...
- ETSTarget: 0x...
- ETS (Core): 0x...
- ETSChannelFactory: 0x...
- ETSChannel: 0x...

## Configuration
- Zora Factory: 0x777777751622c0d3258f214F9DF38E35BF45baF3
- Zora Creator EOA: 0x...
- Deployment Block: [block-number]

## Services
- Subgraph: [url]
- Explorer: [vercel-url]

## Test Results
- Test TAG: #testflow-staging
- Tag status: REGISTERED (TOKENIZED only after a manual mintTagCoin)
- Target-data observation: VALID
- End-to-End: PASSED
```
