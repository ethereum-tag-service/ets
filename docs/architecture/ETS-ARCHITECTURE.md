<!-- last-verified: 2026-11-24 -->
# ETS — System Architecture

The canonical "what does this system look like?" reference. Read this before drilling into per-service SPECs.

This doc is structural. For protocol principles and decision-making framework, see [ETS-PROTOCOL-CONSTITUTION.md](./ETS-PROTOCOL-CONSTITUTION.md). For per-flow walkthroughs (tag-apply, router-funded settlement, sponsored settlement), see [`sequences/`](./sequences/).

## The shape

ETS is a layered system with **onchain contracts as the substrate**. Actions flow down (a user creates a tag → a CLI/API call → a contract write). Events flow up (an onchain event → a subgraph index → a UI render). This asymmetry is load-bearing: the chain is the canonical state, everything above it is a cache, a service, or a UX.

Target metadata is part of the action, not a later event: the tagger supplies it in the tagging input, signs it, and ETSTarget emits it as an immutable `TargetDataObserved` event in the same transaction ([spec](./AUTONOMOUS-TARGET-DATA-SPEC.md)). No ETS-operated service sits between a tagging transaction and the indexed graph; every service in the diagram below is optional to the protocol.

```mermaid
graph TB
    %% ─────────────────────────────────────────────────────────────
    %% Actors
    %% ─────────────────────────────────────────────────────────────
    tagger([User / Tagger]):::actor
    operator([Channel Operator]):::actor
    pilot([Pilot / Operator]):::actor

    %% ─────────────────────────────────────────────────────────────
    %% Client Surfaces
    %% ─────────────────────────────────────────────────────────────
    subgraph clients [Client Surfaces]
        cli[ETS CLI<br/><i>Node + viem</i><br/>tags · channels · roles · delegation]
        t4ag[t4.ag Minter<br/><i>external repo</i><br/>TAG coin minting UI]
        explorer[Tagscan Explorer<br/><i>Next.js</i><br/>Read-only activity + observation surface]
        site[Site<br/><i>Next.js</i><br/>Public landing pages]
    end

    %% ─────────────────────────────────────────────────────────────
    %% Service Surface
    %% ─────────────────────────────────────────────────────────────
    subgraph services [Service Surface]
        channel_api[Channel API<br/><i>Fastify + Drizzle</i><br/>/capabilities · /quote · /tx-plan<br/>/tag · /operations/:id]
    end

    %% ─────────────────────────────────────────────────────────────
    %% Reactive Layer — Read Events, Produce Indexed State
    %% ─────────────────────────────────────────────────────────────
    subgraph reactive [Reactive Layer]
        subgraph_svc[Subgraph<br/><i>The Graph + AssemblyScript</i><br/>Events → GraphQL entities<br/>incl. TargetDataObservation]
    end

    %% ─────────────────────────────────────────────────────────────
    %% Onchain (Solidity, UUPS-upgradeable)
    %% ─────────────────────────────────────────────────────────────
    subgraph onchain [Onchain — Base Sepolia / Base Mainnet]
        direction TB
        subgraph platform [Platform Contracts]
            access[ETSAccessControls<br/>roles · channel registry]
            core[ETS Core<br/>tags · tagging records]
            token[ETSToken<br/>TAG NFT]
            target[ETSTarget<br/>URI registry · TargetDataObserved]
            factory[ETSChannelFactory<br/>deploys channels]
        end
        subgraph channel_layer [Channel Layer]
            channel[ETSChannel<br/><i>Beacon + per-channel proxies</i><br/>applyTags · replaceTags · removeTags]
            policy[ChannelApiPolicyPlugin<br/>per-channel policy state<br/>signers · submitters · caps]
            router[ChannelApiSettlementRouter<br/>USDC → WETH swap → channel topup]
        end
    end

    %% ─────────────────────────────────────────────────────────────
    %% External Dependencies
    %% ─────────────────────────────────────────────────────────────
    subgraph external [External]
        rpc[(Base RPC<br/>Alchemy / public)]
        clanker[(Clanker<br/>TAG coin deployment)]
        uniswap[(Uniswap v3<br/>USDC/WETH pool)]
        usdc[(USDC<br/>EIP-3009)]
        ipfs[(IPFS<br/>subgraph build)]
        pg[(Postgres<br/>ets_core db<br/>channel_api schema)]
    end

    %% ─────────────────────────────────────────────────────────────
    %% Actor flows
    %% ─────────────────────────────────────────────────────────────
    tagger -->|tags via| cli
    tagger -->|mints| t4ag
    tagger -->|browses| explorer
    operator -->|installs channel · POST /tag| channel_api
    operator -->|operates channel| cli
    pilot -.->|admin · upgrades| access

    %% ─────────────────────────────────────────────────────────────
    %% Actions: clients & services → onchain (write path)
    %% ─────────────────────────────────────────────────────────────
    cli -->|applyTags request,payload,auth<br/>incl. target data| channel
    cli -->|taggerModifyTags| core
    channel_api -->|applyTags via signed envelope| channel
    channel_api -->|view: capabilities · multicall3| policy
    channel_api -->|tx-plan: router-funded settlement| router
    t4ag -->|createAndMintTagCoin| channel
    cli -->|channel admin ops| factory

    %% ─────────────────────────────────────────────────────────────
    %% Onchain internal calls
    %% ─────────────────────────────────────────────────────────────
    channel -->|validateAndConsume| policy
    channel -->|writeTaggingRecord| core
    core -->|observeTargetData · same tx| target
    router -->|swap USDC→WETH| uniswap
    router -->|topup + applyTags| channel
    router -->|pull USDC EIP-3009| usdc
    core -->|deployToken| clanker
    factory -->|deploy| channel
    channel -.->|reads roles| access

    %% ─────────────────────────────────────────────────────────────
    %% Events: onchain → reactive layer (read path)
    %% ─────────────────────────────────────────────────────────────
    onchain -.->|events via eth_getLogs / WS| rpc
    rpc -.->|indexed events| subgraph_svc
    subgraph_svc -.->|build/deploy artifacts| ipfs

    %% ─────────────────────────────────────────────────────────────
    %% Reactive → Service & Clients (read surfaces)
    %% ─────────────────────────────────────────────────────────────
    subgraph_svc -.->|GraphQL| explorer
    subgraph_svc -.->|GraphQL capability reads| channel_api
    subgraph_svc -.->|GraphQL| t4ag

    %% ─────────────────────────────────────────────────────────────
    %% Data stores
    %% ─────────────────────────────────────────────────────────────
    channel_api <-->|operation ledger| pg

    %% ─────────────────────────────────────────────────────────────
    %% RPC fanout
    %% ─────────────────────────────────────────────────────────────
    cli -.->|JSON-RPC| rpc
    channel_api -.->|JSON-RPC| rpc

    %% ─────────────────────────────────────────────────────────────
    %% Styling
    %% ─────────────────────────────────────────────────────────────
    classDef actor fill:#fff7e6,stroke:#cc7700,color:#663300,stroke-width:2px
    classDef onchainBox fill:#e6f3ff,stroke:#0066cc,color:#003366
    classDef serviceBox fill:#f0e6ff,stroke:#6633cc,color:#330066
    classDef clientBox fill:#e6ffe6,stroke:#006600,color:#003300
    classDef reactiveBox fill:#fff0e6,stroke:#cc6600,color:#663300
    classDef externalBox fill:#f5f5f5,stroke:#666666,color:#222222

    class access,core,token,target,factory,channel,policy,router onchainBox
    class channel_api serviceBox
    class cli,t4ag,explorer,site clientBox
    class subgraph_svc reactiveBox
    class rpc,clanker,uniswap,usdc,ipfs,pg externalBox
```

Solid arrows are **synchronous actions** (RPC calls, HTTP requests). Dotted arrows are **event/data flows** (onchain events, log scans, GraphQL queries).

## Layer-by-layer

### Onchain (substrate)

The canonical state of the protocol. All other layers exist to make this layer usable, observable, or fast.

- **ETSAccessControls** — role registry (DEFAULT_ADMIN, CHANNEL_ADMIN, CHANNEL_FACTORY, CHANNEL, SMART_CONTRACT roles), channel-name registry (`getChannelAddressFromName`). No role exists for an offchain writer
- **ETS Core** — canonical tag/tagging-record storage; enforces the target-data envelope (≤ 10 inputs, ≤ 2,048 bytes per input, ≤ 16,384 bytes per transaction); tagging entry points that accept a caller-supplied tagger admit only registered, unpaused channels; exposes `taggerModifyTags()` (the sovereignty primitive that lets a tagger modify their own records directly)
- **ETSToken** — TAG NFT; one per uniquely-created tag string
- **ETSTarget** — target/URI registry; emits `TargetDataObserved` for each non-empty target-data envelope, callable only by ETS Core. Observations live in logs, never in contract storage
- **ETSChannelFactory** — deploys per-channel proxies via beacon
- **ETSChannel** — operator surface. Post-C5 cutover, the only write path is the unified `applyTags(request, payload, auth)` family + `taggerModifyTags()` on ETS Core. Each channel stores its name, plus a URL and a description that its owner sets with `setChannelProfile` (ETSChannel v0.1.0)
- **ChannelApiPolicyPlugin** — per-channel policy state (`apiEnabled`, funding modes, attribution modes, signers, submitters, spend caps)
- **ChannelApiSettlementRouter** — atomic router-funded settlement: USDC → WETH swap → channel topup → `applyTags` in one transaction

All platform contracts are UUPS-upgradeable (`ETS_DEPLOYER_KEY` holds the admin role). Channel contracts are beacon-upgradeable (one implementation, many proxies).

### Reactive layer

Read onchain events, produce indexed state for upstream consumers.

- **Subgraph** (`apps/data-api`) — TheGraph mappings index protocol events into GraphQL entities, deterministically from logs alone. Each `TargetDataObserved` becomes an immutable `TargetDataObservation` classified `VALID`, `MALFORMED`, or `UNKNOWN`; conflicting observations coexist and no Target stores canonical metadata. Powers explorer, channel-api capability reads, and t4.ag through the public data endpoint

Channel operators run their own backends outside this repo. Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. t4.ag is an external app: github.com/ethereum-tag-service/t4ag.

The ETS Core Processor (target enrichment through a privileged second transaction) was removed in `ets-ount.12`. External cleanup: [ETS-CORE-PROCESSOR-DECOMMISSION.md](../deployment/ETS-CORE-PROCESSOR-DECOMMISSION.md).

### Service surface

- **Channel API** (`apps/channel-api`) — Fastify HTTP service that wraps `ETSChannel.applyTags(...)` writes behind durable operation tracking. Two write modes:
  - **Sponsored** (`POST /tag`): channel funds protocol fees from its own ETH balance. Trust object is the signed envelope
  - **Router-funded** (`POST /tx-plan` → external broadcast → `POST /operations/:id/attest`): client funds with USDC via EIP-3009, the SettlementRouter swaps to WETH and tops up the channel atomically
  - Idempotency via `X-Idempotency-Key`; ambiguous outcomes become durable ledger state (`submission_unknown`, `externally_completed`). See [apps/channel-api/SPEC.md](../../apps/channel-api/SPEC.md)

### Client surfaces

- **ETS CLI** (`packages/ets-cli`) — operator/developer CLI. Bypasses Channel API entirely; calls contracts directly via viem. Useful for channel ops, debugging, scripting. See [packages/ets-cli/SPEC.md](../../packages/ets-cli/SPEC.md)
- **t4.ag Minter** (github.com/ethereum-tag-service/t4ag; outside this repo) — public mint UI for TAG coins on t4.ag
- **Tagscan Explorer** (`apps/explorer`) — read-only activity surface over the subgraph; renders target-data observations with their provenance and never as canonical metadata
- **Site** (`apps/site`) — public landing pages

Operational and research workspaces outside the request path: `apps/ets-observatory` (collectors, Prometheus/Grafana config), `apps/marketing-agent`, `apps/clanker-research`.

### External dependencies

- **Base Sepolia / Base Mainnet RPC** — chain access (Alchemy in production, public fallback in dev)
- **Clanker** — TAG coin deployment partner; ETSChannel calls `createAndMintTagCoin()` on the Clanker factory
- **Uniswap v3** — exact-output USDC/WETH swap inside the SettlementRouter (single-hop, 100bps fee tier on Base)
- **USDC** — EIP-3009 `transferWithAuthorization` used by router-funded settlement
- **IPFS** — subgraph build artifact storage
- **Postgres** (`localhost:5435/ets_core` in dev) — Channel API's database (`channel_api` schema, operation ledger). Drizzle migrations are schema-scoped. The instance keeps its `ets_core` name from when the removed processor shared it

## Environments

The same logical architecture deploys against four environments. Contract addresses differ; the topology doesn't.

| Environment | Chain ID | Anvil-backed | Use |
|---|---|---|---|
| `localhost` | 31337 | yes (Hardhat node) | Fresh Hardhat localhost dev |
| `anvilFork` | 84532 | yes (`--fork-url` Base Sepolia) | **Path A** — fresh local Ignition deploy onto a fork; smoke + integration testing |
| `baseSepolia` / `staging` | 84532 | no | Live testnet; pre-production iteration |
| `base` | 8453 | no | Production |

The `forkBaseSepolia` deployment environment (separate Ignition `deployment-id`) is auto-preferred by `@ethereum-tag-service/contracts/deployments` when both `ANVIL_TARGET=baseSepolia` and `BLOCKCHAIN_MODE=anvil` are set — so consumers ask for `baseSepolia` and transparently get fork addresses in local dev. See [docs/development/LOCAL-FORK-STACKUP.md](../development/LOCAL-FORK-STACKUP.md).

Future fork rehearsal will use **Path B** (UUPS upgrade against the live Base Sepolia contracts as a forked snapshot) rather than fresh deploy — for production upgrade rehearsal where storage layout and live state matter. See [docs/deployment/UPGRADE-GUIDE.md](../deployment/UPGRADE-GUIDE.md).

## Identities (role-separated keys)

| Key | Role | Used by |
|---|---|---|
| `ETS_DEPLOYER_KEY` | DEFAULT_ADMIN_ROLE | Contract deployment, UUPS upgrades, role grants |
| `ETS_PLATFORM_KEY` | Platform operator | Fee collection, platform-channel ops, policy plugin signer (in default config) |
| `ETS_CHANNEL_API_KEY` | Channel API submitter signer | Signs `AuthorizedTagRequest` envelopes inside channel-api |
| `ETS_CHANNEL_API_TREASURY_KEY` | Channel API treasury signer | Channel ETH balance funding (separate identity from submitter, per SPEC) |

No key belongs to an offchain protocol writer; `ETS_PROCESSOR_KEY` was retired in `ets-ount.12`. `ETS_DEPLOYER_KEY` deploys and upgrades; the platform key also holds admin and channel-admin roles and owns the channel beacon, which bounds what observation provenance can guarantee (see [KEY-MANAGEMENT.md](../deployment/KEY-MANAGEMENT.md#observation-trust-and-the-remaining-privileged-keys)). Production setup uses KMS-backed signers (see [docs/deployment/KEY-MANAGEMENT.md](../deployment/KEY-MANAGEMENT.md)).

## Conventions

**Address resolution.** Every consumer that reads a contract address goes through `@ethereum-tag-service/contracts/deployments`. The resolver respects `ANVIL_TARGET` + `BLOCKCHAIN_MODE` to auto-prefer fork deployments in local dev. Consumers don't need fork-aware code paths.

**Capability reads come from chain head.** Per the Channel API SPEC, `/capabilities` reads must reflect live chain state. Historical block pinning is wrong on Anvil forks (forwards to upstream RPC where local contracts don't exist) and risky on real chains (small reorgs).

**Action provenance vs payment provenance are orthogonal.** A `TagResponse` surfaces both `attribution.mode` (who authorized the tag — `asserted`, `delegated`, `self`, `implicit-self`) and `sponsor.*` (who paid for it — `gasSponsor`, `feeSponsor`, `settlementPayer`).

**No silent fallback.** A sponsored request never demotes to router-funded. A router-funded request never demotes to sponsored. Ambiguous outcomes (`submission_unknown`, `externally_completed`) are durable ledger states, not retries. An input without target data is an empty envelope, final: nothing composes or submits metadata on the tagger's behalf afterward.

**Exact bytes.** Target data is signed and hashed exactly as supplied. No client or service may parse and reserialize it between signing and submission.

## Related references

- [ETS-PROTOCOL-CONSTITUTION.md](./ETS-PROTOCOL-CONSTITUTION.md) — protocol principles and decision framework
- [AUTONOMOUS-TARGET-DATA-SPEC.md](./AUTONOMOUS-TARGET-DATA-SPEC.md) — target-data envelope, observation event, indexing, threat model
- [MULTI-AGENT-WORKFLOWS.md](./MULTI-AGENT-WORKFLOWS.md) — how the project ships features
- [sequences/](./sequences/) — per-flow walkthroughs (router-funded write, sponsored write)
- [SPECS.md](../../SPECS.md) — index of per-service public interface SPECs
- [docs/development/LOCAL-FORK-STACKUP.md](../development/LOCAL-FORK-STACKUP.md) — operator runbook for local Anvil fork dev
- [docs/deployment/](../deployment/) — DEPLOYMENT-GUIDE, UPGRADE-GUIDE, KEY-MANAGEMENT, ETS-CORE-PROCESSOR-DECOMMISSION

## Changed By

Update this doc when:
- A new container is added or removed from the system (e.g., a new service, a contract removed in a cutover)
- A cross-container relationship changes (e.g., the Channel API changes how channels reach the chain)
- A new environment is added or an existing one retired
- Role-separated keys are added, removed, or repurposed
