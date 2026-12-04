# Scripts

Utility scripts for the ETS monorepo.

## Directory Structure

```text
scripts/
├── validateUpstreamBranch.ts  # Git hook validator
├── build/                     # Build utilities
├── deployment/                # Release and deployment
├── e2e/                       # External validation scripts
├── graphql/                   # Subgraph consumer query check
├── load/                      # Staging load validation
├── stack/                     # Local dev stack (stack-manager.sh)
└── temporal/                  # Temporal infrastructure
```

## build/

Build and publish utilities.

| Script                  | Purpose                              | Usage                        |
| ----------------------- | ------------------------------------ | ---------------------------- |
| `formatPackageJson.ts`  | Strip devDeps for publishing         | `pnpm changeset:prepublish`  |
| `updateVersion.ts`      | Update version.ts across packages    | `pnpm version:update`        |

## deployment/

Release and deployment scripts.

| Script                  | Purpose                              | Usage                        |
| ----------------------- | ------------------------------------ | ---------------------------- |
| `post-release-sync.ts`  | Sync branches after release          | `pnpm post-release-sync`     |

## e2e/

External validation scripts that run against live network dependencies.

| Script                  | Purpose                                        |
| ----------------------- | ---------------------------------------------- |
| `channel-api-e2e.ts`    | Channel API Base Sepolia E2E: `launch` profile (sponsored SELF) by default; `--extended` adds asserted, delegated, and router scenarios |
| `path-a-fresh-stack-e2e.sh` | Opt-in Path A local fresh-stack evidence harness |

## graphql/

Validates every GraphQL document in the repository against the API schema
graph-node generates from `apps/data-api/schema.graphql`. CI runs it in the
Verify workflow. See [DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](../docs/deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes).

| Script                       | Purpose                                        | Usage                 |
| ---------------------------- | ---------------------------------------------- | --------------------- |
| `check-consumer-queries.mjs` | Extracts consumer queries and validates them   | `pnpm check:graphql`  |
| `subgraph-api-schema.mjs`    | Builds the query API schema from the subgraph schema | imported by the check |
| `repo-module-loader.mjs`     | Resolves and loads repository TypeScript for the check (Node 20.6+) | imported by the check |
| `check-consumer-queries.test.mjs` | Tests the check's placeholder rules         | `pnpm check:graphql:test` |

The same CI job runs `pnpm check:subgraph-changelog`
(`apps/data-api/scripts/check-changelog.mjs`), which fails when the subgraph
version in `apps/data-api/src/version.ts` has no entry in
`apps/data-api/CHANGELOG.md` or an entry lacks a required line or section.
On pull requests it also runs with `--base <base commit>`. When the subgraph's
schema, mappings, entities, utils, manifest template, `generate-yaml.ts` or a
contract ABI in `packages/contracts/src/abi-data/` changed, it fails unless
the changelog has an entry for a newer version and the changelog file changed
in the same pull request. The check does not read what an entry says.

## load/

Staging load and rollout validation scripts.

| Script                  | Purpose                                        |
| ----------------------- | ---------------------------------------------- |
| `channel-api.k6.ts`     | Channel API v1 sustained, burst, and contention load gate |

## stack/

Local development stack management. See [stack/README.md](stack/README.md).

```bash
./scripts/stack/stack-manager.sh start all --profile dev-full --fresh
./scripts/stack/stack-manager.sh start all --profile dev-full
./scripts/stack/stack-manager.sh status
./scripts/stack/stack-manager.sh stop all
```

## temporal/

Temporal server infrastructure and monitoring.

| Script                    | Purpose                              |
| ------------------------- | ------------------------------------ |
| `setup-cli.sh`            | Configure Temporal CLI for staging   |
| `debug-failed.sh`         | List/debug failed workflows          |
| `tp-metrics.sh`           | Real-time metrics dashboard          |
| `tp-checkpoint.sh`        | Show checkpoint details              |
| `tp-queue-depth.sh`       | Queue depth metrics                  |
| `tp-throughput.sh`        | Throughput monitoring                |
| `setup-infrastructure.sh` | Initial Temporal server setup        |
| `start-infrastructure.sh` | Start Temporal server (Docker)       |
| `stop-infrastructure.sh`  | Stop Temporal server                 |
| `check-infrastructure.sh` | Health check for Temporal            |
| `restart-processor.sh`    | Restart Temporal Processor           |
| `manage-workers.sh`       | Manage worker processes              |
