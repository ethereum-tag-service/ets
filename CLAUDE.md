# ETS Project Context for Claude

Essential project knowledge for the Ethereum Tag Service (ETS).

## Quick Navigation

| Context | Location |
| ------- | -------- |
| **Public Interface Specs** | [SPECS.md](SPECS.md) — index of per-service SPEC.md files |
| **Protocol Constitution** | [docs/architecture/ETS-PROTOCOL-CONSTITUTION.md](docs/architecture/ETS-PROTOCOL-CONSTITUTION.md) |
| **Contracts** | [packages/contracts/CLAUDE.md](packages/contracts/CLAUDE.md) |
| **ETS Observatory** | [apps/ets-observatory/CLAUDE.md](apps/ets-observatory/CLAUDE.md) |
| **ETS CLI** | [packages/ets-cli/CLAUDE.md](packages/ets-cli/CLAUDE.md) |
| **Infrastructure** | [infrastructure/CLAUDE.md](infrastructure/CLAUDE.md) |
| **Architecture** | [docs/architecture/sequences/](docs/architecture/sequences/) |
| **Multi-Agent Workflows** | [docs/architecture/MULTI-AGENT-WORKFLOWS.md](docs/architecture/MULTI-AGENT-WORKFLOWS.md) |

## Archive Exclusion

**Do NOT explore `docs/archive/`** - contains legacy roadmap files kept for posterity. Only read if explicitly asked.

## Project Overview

Ethereum Tag Service (ETS) is an onchain registry for tags and tagging records—a canonical way to publish and verify who tagged what (tags → targets) with provenance.

Any user can mint an ETS Tag into an ERC-20 TAG coin on Clanker through a channel (`mintTagCoin` / `createAndMintTagCoin`). Minting is user-initiated, not automatic.

For the philosophical foundation and decision-making framework, see the [Protocol Constitution](docs/architecture/ETS-PROTOCOL-CONSTITUTION.md).

## Protocol Decision Framework

When asked to **"evaluate against the protocol"**, **"what would ETS think?"**, or similar, read the Decision Framework section of the [Protocol Constitution](docs/architecture/ETS-PROTOCOL-CONSTITUTION.md) and apply its 6 questions to the proposal at hand:

1. Primitive, 2. Sovereignty, 3. Provenance, 4. Access, 5. Sustainability, 6. Simplicity

Return a brief assessment for each dimension.

## Project Structure

```text
ets/
├── apps/
│   ├── channel-api/         # Optional HTTP Channel API (Fastify + Drizzle)
│   ├── data-api/            # Subgraph: tagging records + target-data observations
│   ├── data-endpoint/       # Public keyless GraphQL endpoint (sepolia.data.ets.xyz)
│   ├── explorer/            # Tagscan explorer UI
│   ├── site/                # Public landing site
│   ├── ets-observatory/     # Observability: collectors, Prometheus/Grafana config
│   └── ...                  # marketing-agent, clanker-research
├── infrastructure/          # Local Postgres (Channel API), observability, Anvil
├── packages/
│   ├── contracts/           # Smart contracts (Hardhat 3, Ignition)
│   ├── ets-cli/             # CLI for contract management
│   ├── channel-api-types/   # Shared request schema, target-data encoding/validation
│   ├── channel-api-client/  # Channel API client helpers
│   ├── config/              # Shared configuration and utilities
│   └── ...
├── docs/
│   ├── architecture/        # Constitution, architecture, target-data spec, sequences
│   └── archive/             # Legacy roadmap files (ignore)
└── scripts/                 # Build, stack, and deployment scripts
```

Target metadata travels inside the tagging transaction and is emitted as a
`TargetDataObserved` event. There is no ETS-operated processor: nothing
offchain is a protocol dependency (see the Protocol Constitution's "No
Protocol Processors").

Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster.
t4.ag, the TAG coin minter, is an external app in its own repo:
github.com/ethereum-tag-service/t4ag. It reads the public data endpoint.

## Setup & Installation

```bash
git clone <repo-url> && cd ets
pnpm install
git config core.hooksPath .hooks  # Pre-commit: UBS scan + Biome lint
cp .env.template .env  # Configure API keys
pnpm build
./scripts/stack/stack-manager.sh start all --profile dev-full
```

**Prerequisites**: Node.js v20.19.4 (default via fnm), pnpm v10.14.0, fnm (Node version manager)

## Essential Commands

| Command | Purpose |
| ------- | ------- |
| `pnpm build` | Build all packages |
| `pnpm lint` | Lint with Biome |
| `pnpm test` | Run tests |
| `./scripts/stack/stack-manager.sh status` | Check stack status |

## Technology Stack

- **Contracts**: Solidity 0.8.12, Hardhat 3, OpenZeppelin, Ignition — except `ETS.sol` (and `UUPSTesting.sol`, which imports it) at solc 0.8.28 / evmVersion cancun / viaIR for the EIP-1153 transient-storage accumulator (Base has Cancun since Ecotone)
- **Frontend**: Next.js 14, React, TypeScript
- **Blockchain**: Migrating ethers.js → viem
- **Testing**: Vitest (contracts), Jest (apps)

## Coding Principles

- Prefer simple solutions
- Avoid code duplication - check for existing functionality first
- Write environment-aware code (dev, test, prod)
- Only make requested changes
- Keep files under 200-300 lines
- Never mock data for dev/prod (only tests)
- Never overwrite .env without confirmation

```typescript
import { getContractAddresses } from "@ethereum-tag-service/contracts/deployments"
import { ETSCoreABI } from "@ethereum-tag-service/contracts/abis"
```

## Subgraph Changes (apps/data-api)

Every published subgraph version has an entry in `apps/data-api/CHANGELOG.md`, written for someone who queries the subgraph and has not read the code. A pull request that changes `schema.graphql`, `src/mappings/`, `src/entities/`, `src/utils/`, the manifest template, `scripts/generate-yaml.ts` or a contract ABI in `packages/contracts/src/abi-data/*.abi.json` adds or updates the entry for the next version (`## v<version>`, with `Deployed to Graph Studio`, `Published to The Graph Network`, `Deployment ID`, `### What changed`, `### Query changes`). Three checks enforce that the entry exists and has those parts: on a pull request, `pnpm check:subgraph-changelog --base <base commit>` fails when one of those paths changed and either no entry is newer than `src/version.ts` or `CHANGELOG.md` itself did not change; on every CI run, `pnpm check:subgraph-changelog` fails when the version in `src/version.ts` has no complete entry; before a Studio deploy, `apps/data-api/scripts/deploy.ts` and `scripts/stack/services/cloud-subgraph.sh` stop when the version being published has no entry. No check reads what the entry says: its accuracy is the author's and the reviewer's job. The procedure is [DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](docs/deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes).

<!-- BEGIN_AGENT_MAIL_SNIPPET -->
## MCP Agent Mail — Multi-Agent Coordination

Coordination layer for AI coding agents: identities, inboxes, threads, and advisory file reservations.
Server: `http://127.0.0.1:8765` | Web UI: `http://127.0.0.1:8765/mail`

### On Session Start (every agent, every time)

`<ets-checkout>` below is the absolute path of the main ETS checkout.

1. Health check: `mcp__mcp-agent-mail__health_check()` — if unhealthy, warn and skip steps 2-4
2. Register: `mcp__mcp-agent-mail__macro_start_session(human_key="<ets-checkout>", program="claude-code", model="<your-model>", task_description="<brief>")`
3. Store identity for statusline: `bash ~/.claude/agent-mail/register.sh <YourAgentName>`
4. Check inbox: `mcp__mcp-agent-mail__fetch_inbox(project_key="<ets-checkout>", agent_name="<YourName>")`

> **Note**: In Claude Code, MCP tool names use the `mcp__mcp-agent-mail__` prefix. In examples below, short names like `file_reservation_paths(...)` refer to the corresponding MCP tool `mcp__mcp-agent-mail__file_reservation_paths(...)`.

### File Reservations (before editing)

Reserve files before you edit:
```
file_reservation_paths(
  project_key="<ets-checkout>",
  agent_name="<YourName>",
  paths=["apps/channel-api/src/**"],
  ttl_seconds=3600, exclusive=true,
  reason="<bead-id>"
)
```
- Use specific patterns, not broad globs
- Include the bead ID in `reason` for traceability
- Renew with `renew_file_reservations` if work exceeds 1 hour
- Release on completion: `release_file_reservations(project_key, agent_name)`

### Messaging

Send messages using `thread_id` matching the bead ID (e.g., `ets-xyz`):
```
send_message(
  project_key="<ets-checkout>",
  sender_name="<YourName>", to=["<PilotOrPeer>"],
  subject="[ets-xyz] <description>",
  body_md="<details>",
  thread_id="ets-xyz", ack_required=true
)
```
- Check inbox at task boundaries (after completing a sub-task, before starting the next)
- Acknowledge messages with `ack_required=true` via `acknowledge_message`

### Rules

- **Never edit files without holding a reservation.** Once installed, the pre-commit guard blocks commits that conflict with others' reservations.
- **Manual agents** use these reservations. PH v1 workers run without Agent Mail; the PH controller owns their isolated worktrees, scoped Git publication, PR reviews, merges, and bead closure. Non-pilot workers never force-push, create or delete branches, merge, rebase, check out other branches, or change tracker authority.
- **On conflict**: STOP. Message the pilot (or reservation holder) for resolution. Do NOT proceed.
- Prefer `macro_start_session` (bundles ensure_project + register + inbox check) over granular tools.

### Beads + Agent Mail Conventions

| Concept | Convention |
|---------|-----------|
| Mail `thread_id` | bead ID (e.g., `ets-xyz`) |
| Mail subject | `[ets-xyz] description` |
| File reservation `reason` | bead ID |
| Commit message | include bead ID for traceability |
<!-- END_AGENT_MAIL_SNIPPET -->

## Security Considerations

- Never commit `.env` files or private keys
- Use environment variables for API keys (`$BASESCAN_API_KEY`)
- Operational accounts use role-separated private keys:
  - `ETS_DEPLOYER_KEY` — contract deployment + admin (upgrades, config)
  - `ETS_PLATFORM_KEY` — platform operations + fee collection
- Store keys in `.env.local` (gitignored) or a secret manager, never in `.env`
- UUPS upgrades require `ETS_DEPLOYER_KEY` (deployer must have `DEFAULT_ADMIN_ROLE`)
- `STAGING_MNEMONIC` is legacy — only needed for pool/test wallets (positions 3+)

## Beads Workflow Rules (PH v1)

`bd` is the only execution tracker after the one-way cutover. The historical
`br` store is an owner-only, read-only archive outside this repository. Do not
run `br sync`, import from the archive again, or commit `.beads/` files. `bd`
uses one shared graph discovered through the main Git worktree; PH controls
claims and leases. `bv` must use robot flags only.
Existing pre-cutover worktrees are retired from PH dispatch until refreshed
from `main`; do not commit from their older hooks.

**Tagcaster tracker.** Tagcaster work lives in its own local-only `bd`
tracker (prefix `tagcaster`), not in this graph. Reach it from here, and this
graph from the Tagcaster checkout, by setting `BEADS_DIR` per command:

```bash
BEADS_DIR=<tagcaster-checkout>/.beads bd show tagcaster-kuf   # from ETS
BEADS_DIR=<ets-checkout>/.beads bd show ets-k5p9              # from Tagcaster
```

`bd where` shows the database in use. From this checkout bd also warns
`beads.role not configured` on stderr; the command still runs. A plain
`bd dep add` cannot cross trackers; name the other bead's ID in a comment.

**CRITICAL: Bead Closing Rule**
NEVER close a bead until its associated PR is merged. Creating a PR is NOT completion.

A bead stays `in_progress` until:
1. CI passes
2. PR is reviewed
3. PR is merged

PH v1 closes each child only after its exact-SHA PR is reviewed, CI passes,
and the PR merges. For manual work, record the PR on the bead with
`bd comments add <id> "PR: <url>"`.

Exception: Hotfixes committed directly to main with `HOTFIX=1` (no PR required).

**Feature Branch Requirement**
NEVER commit work directly to `main`. When starting work on any plan or bead, ALWAYS create a feature branch first. The only exception is explicit hotfixes.

**Feature Branch Creation**
Start from the current `origin/main` in an isolated worktree. The shared `bd`
graph is not part of the branch; never stage or reset `.beads/`.

```bash
# Pilot/controller operation, not a worker command
git fetch origin main
git switch -c feature/my-feature origin/main
git branch --set-upstream-to origin/main
```
**Feature Branch Push Pattern**
NEVER use `git push -u` for feature branches. The pre-commit hook requires upstream to be `origin/main`.

```bash
# CORRECT
git push origin feature/my-feature  # No -u flag

# WRONG - breaks pre-commit hook
git push -u origin feature/my-feature
```
