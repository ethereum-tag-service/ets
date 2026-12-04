<!-- last-reviewed: 2026-10-29 -->
# ETS Subgraph

To develop using a local subgraph, you'll need to have [Docker](https://www.docker.com/products/docker-desktop) installed. Be sure you have already deployed your contracts to the local Hardhat network before running the following commands.

First, open up a new terminal and spin up a local Docker graph node container. It will automatically clean up any old data:

```bash
pnpm graph:node-start
```

In another terminal, generate your local subgraph.yaml (uses a script to parse hardhat config into a template):

```bash
pnpm graph:prepare-local
```

Next, create your local subgraph (only required to run once):

```bash
pnpm graph:create-local
```

Deploy your local subgraph:

```bash
pnpm graph:ship-local
```

Once you make changes to your subgraph in `apps/data-api`, you can deploy your contracts and your subgraph in one go by running:

```bash
pnpm graph:deploy-and-graph
```

If you want to clean the deployed graph & its data but keep the node running, run:

```bash
pnpm graph:node-clean
```

If you want to remove the Docker container, run:

```bash
pnpm graph:node-stop
```

## Publishing a version

Every published version has an entry in [CHANGELOG.md](CHANGELOG.md), written
for someone who queries the subgraph: what changed, what to change in a
query, the Studio deploy date, the network publish date and the deployment
ID. Add the entry in the pull request that changes the subgraph. The steps
are in
[DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](../../docs/deployment/DEPLOYMENT-GUIDE.md#subgraph-schema-changes).

The version label is `src/version.ts`. Three checks read it. They check that
an entry exists and has its required lines and sections. They do not check
what it says.

```bash
# From the repository root. Fails when the version in src/version.ts has no
# entry, or an entry is incomplete. CI runs it in the Verify workflow.
pnpm check:subgraph-changelog

# Pull requests, same CI job. Looks at schema.graphql, src/mappings/,
# src/entities/, src/utils/, templates/subgraph.yaml.mustache,
# scripts/generate-yaml.ts and packages/contracts/src/abi-data/*.abi.json.
# When one differs from the base, it fails unless an entry is newer than the
# version in src/version.ts and CHANGELOG.md differs from the base too.
pnpm check:subgraph-changelog --base origin/main

# Run by scripts/deploy.ts and scripts/stack/services/cloud-subgraph.sh
# before a Studio deploy. Fails when the version being published has no entry.
node scripts/check-changelog.mjs --publishing <version>
```

A bare `graph deploy --studio` runs none of them.

## Testing

Handler-level tests (Matchstick):

```bash
pnpm test:matchstick
```

The blocking Data API CI runner executes each suite separately and validates
the captured Matchstick summary. A failed, missing, duplicated, or zero-test
summary fails the job even if Matchstick exits successfully:

```bash
bash apps/data-api/scripts/ci-data-api-tests.sh
```

For a focused run, validate a captured log with explicit expectations:

```bash
node scripts/verify-matchstick-results.cjs <log> --expected-tests 3 --expected-suite perf/perf-ops
```

If the `graph test` wrapper misdetects the local platform, run the bundled Matchstick binary directly:

```bash
cd apps/data-api
./binary-linux-22
```

Graph-node e2e (local Docker environment):

```bash
pnpm test:graph-node
```

### CI Parity

The CI workflow runs the parity script from the repository root:

```bash
bash apps/data-api/scripts/ci-data-api-tests.sh
```

The optional non-blocking performance job enables Matchstick coverage mode.
Coverage output has no result summary, so that mode relies on the corrected
child-process exit propagation rather than the summary parser.

## Settings

```graphql
query Settings {
  globalSettings(id: "globalSettings") {
    id
    tagMinStringLength
    tagMaxStringLength
    taggingFee
    targetDataFee
  }
}
```

## Tags

```graphql
query Tags($first: Int!, $skip: Int!) {
  tags(first: $first, skip: $skip) {
    id
    status
    coinAddress
    originalInput
    displayVersion
    machineName
    creator {
      id
    }
    channel {
      id
      name
    }
    timestamp
    platformRevenue
  }
}
```

## Channels

```graphql
query Channels($first: Int!, $skip: Int!) {
  channels(first: $first, skip: $skip) {
    id
    name
    url
    description
    owner
    creator
    pausedByOwner
    lockedByProtocol
    firstSeen
    tagsPublished
    taggingRecordsPublished
  }
}
```
