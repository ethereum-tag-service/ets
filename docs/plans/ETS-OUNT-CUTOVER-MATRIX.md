<!-- last-verified: 2026-11-24 -->
# ETS-OUNT Cutover Matrix — Downstream Target-Data and Processor Surface Audit

> Tagcaster rows are dated: Tagcaster moved to github.com/ethereum-tag-service/tagcaster in `ets-jzt6` (2026-11-26).

Authoritative inventory for epic `ets-ount` (replace the async privileged
target-enrichment pipeline with target data supplied in the tagging
transaction; eliminate ETS Core Processor; no legacy ABI compatibility).
Produced by `ets-ount.1`. Every active surface gets a disposition
(change / delete / verified unaffected), evidence, a verification step, and
exactly one owning child bead.

Owning beads: `.3` spec freeze, `.4` shared schema, `.5` contracts accept,
`.6` contracts remove, `.7` Channel API/clients/CLI, `.8` Data API,
`.10` Tagscan, `.11` other subgraph/ABI consumers, `.12` delete Core
Processor + infra, `.13` verification, `.14` docs/constitution/backlog,
`.15` fresh Base Sepolia deploy, `.16` live proof, `.9` Tagcaster post-POC
follow-up (deferred, tracked separately).

## 1. Methodology

Audited the worktree at `origin/main` commit `a42654f2`. `docs/archive/` was
not inspected (binding exclusion). Searches excluded `pnpm-lock.yaml` and
`bun.lock`.

Search commands used (all run from repo root):

```bash
# Symbol sweeps
rg -l -g '!docs/archive/**' 'requestEnrichTarget|enrichTarget|EnrichTargetRequested|TargetEnriched'
rg -l -g '!docs/archive/**' 'EVENT_PROCESSOR_ROLE|isEventProcessor|onlyEventProcessor'
rg -l -g '!docs/archive/**' 'reportSwap|TagSwap'
rg -l -g '!docs/archive/**' -i 'ETS_PROCESSOR_KEY|PROCESSOR_KEY|processor.?wallet|processorAddress'
rg -l -g '!docs/archive/**' 'ets-core-processor'
rg -l -g '!docs/archive/**' -i 'enrich' <per-workspace sweeps>
rg -l -g '!docs/archive/**' -i 'payloadHash|schemaVersion'

# Workspace dependency graph
cat pnpm-workspace.yaml
jq '.dependencies, .devDependencies' apps/*/package.json packages/*/package.json \
  examples/*/package.json test/package.json   # filtered to @ethereum-tag-service/*

# Deployment surfaces
find . -name fly.toml -o -name vercel.json    # excluding node_modules
ls .github/workflows/

# Beads
bd show ets-ount; bd list --status open; bd show <candidates>
```

The exact-symbol sweeps cannot match derived identifiers such as
`EVENTPROCESSOR_POOL_WALLETS`, `ETSEventProcessor`, or `event_processor`.
A widened case-insensitive re-sweep was therefore run and its findings folded
into the matrix (explorer internal status surfaces, contracts test fixtures,
observatory wallet config and fixtures, READMEs):

```bash
rg -li -g '!docs/archive/**' -g '!pnpm-lock.yaml' -g '!bun.lock' \
   -g '!packages/contracts/ignition/deployments/**' \
   'EVENTPROCESSOR|event.?processor'
```

Target-metadata field names traced (from `apps/data-api/schema.graphql:197-293`
`Target` entity and `IETSTarget.sol`): `enriched`, `enrichedBy`,
`schemaVersion`, `payloadHash`, `title`, `description`, `image`, `favicon`,
`httpStatus`, `contentType`, `language`, `extractedAt`, `extractionMethod`,
`enrichmentGasUsed`, `enrichmentGasPrice`, `enrichmentGasCostWei`,
`enrichmentGasPaidBy`, `metadataType`, `platform`, `keywords`, plus
`HtmlMetadata` (`schema.graphql:296-346`) and `ImageMetadata`
(`schema.graphql:349-367`) sub-entities.

Workspace dependency graph on internal packages (who breaks when an upstream
shape changes):

- `@ethereum-tag-service/contracts` → consumed by: channel-api,
  ets-core-processor, t4ag, tagcaster-processor, ets-cli, test/
  (integration-tests). contracts itself consumes channel-api-types.
- `@ethereum-tag-service/channel-api-types` → channel-api,
  channel-api-client, contracts.
- `@ethereum-tag-service/channel-api-client` → t4ag, tagcaster-processor.
- `@ethereum-tag-service/config` → ets-core-processor, explorer,
  tagcaster-processor, test/.
- `data-api` has no workspace deps; its schema is consumed over GraphQL by
  explorer, ets-cli, channel-api (readiness), examples/api, and the deployed
  Graph endpoint.
- No internal deps: site (brand only), marketing-agent, clanker-research,
  tagcaster-research, brand, tsconfig.

Deployment reality as of 2026-11-24 (commit `a42654f2`, merged today):
main-only integration with SHA-promotion deploys tracked via the GitHub
Deployments API. `.github/workflows/deploy-staging.yml` is
`workflow_dispatch`-only and manually disabled; its header already states the
Fly processor surface is being deprecated (`deploy-staging.yml:8-10`). Vercel
projects (site, explorer, ets-t4ag) track main via per-app `vercel.json`.

## 2. Cutover matrix

Required action values: **change**, **delete**, **verified unaffected**.
Verification shorthand: "build gate" = `pnpm build && pnpm lint && pnpm test`
for the workspace; "sweep" = the §1 symbol sweeps return no active-source
matches for that surface.

Ownership rule for rows split between the two contracts beads: struct and
accept-path rows belong to `.5`; enrich/role/swap symbol-removal rows belong
to `.6`.

### 2.1 Contracts (`packages/contracts`)

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `contracts/ETSTarget.sol` + `interfaces/IETSTarget.sol` | `requestEnrichTarget` (ETSTarget.sol:156), `enrichTarget` (:164), events `EnrichTargetRequested`/`TargetEnriched` (IETSTarget.sol:70,81), minimal `Target` struct (IETSTarget.sol:52) | change | rg sweep; file reads | Hardhat tests + sweep | `.5` (accept target data, emit observation) / removal of enrich surfaces in `.6` — split exactly as the two beads define; struct/accept path rows belong to `.5`, the listed enrich symbols to `.6` |
| `contracts/ETS.sol` tagging path | `getOrCreateTargetId` on applyTags (ETS.sol:219) | change | ETS.sol:219 | Hardhat tests | `.5` |
| `contracts/ETSAccessControls.sol` + interface | `EVENT_PROCESSOR_ROLE` (ETSAccessControls.sol:33), `isEventProcessor` (:139; IETSAccessControls.sol:151) | delete symbols | rg sweep | sweep + tests | `.6` |
| `contracts/ETSToken.sol` + `IETSToken.sol` | `reportSwap` (ETSToken.sol:405), `TagSwap` event (:424; IETSToken.sol:219,378) | delete symbols | rg sweep | sweep + tests | `.6` |
| `contracts/channels/plugins/TargetFilterPlugin.sol` + channel plugin surfaces | Filter on target URI only; no metadata/enrichment dependency found | verified unaffected | rg `enrich` in `contracts/channels/` returns nothing | compile in `.6` gate | `.6` (verification only) |
| Hardhat tests `test/ETSTarget.test.ts`, `ETSAccessControls.test.ts`, `ETSToken.test.ts`, `test/fixtures/ignitionFixture.ts`, `test/types.ts`, `test/ignition-unified-fixture.test.ts`, `test/ETSChannelFactory.test.ts` | Exercise enrich functions, role grant (ignitionFixture.ts:126-135), reportSwap; ETSEventProcessor fixture account (types.ts:42, ignition-unified-fixture.test.ts:31, ETSChannelFactory.test.ts:95,140,316) | change | rg sweep + widened sweep | test run | `.5`/`.6` (each test follows the contract it covers; fixture-account plumbing with `.6`) |
| `test/ChannelApiHashHarness.sol` + `channel-api-types/src/hashFixtures.ts` parity fixtures | Hash parity for signed request shape (inputsHash over targetURI/tagStrings/recordType) | change | hashFixtures.ts; harness file | parity fixture run | `.4` |
| Ignition modules `ignition/modules/ETSTarget.ts`, `ETSAccessControls.ts`, `ETSToken.ts`, `*Upgrade.ts` | Deploy current ABI shapes | change | ls ignition/modules | fresh local deploy | `.5`/`.6` (follow their contract); fresh-network params in `.15` |
| `scripts/deployment/configure-ets.ts` | Grants EVENT_PROCESSOR_ROLE (configure-ets.ts:317-394) | change | file read | local deploy run | `.6` |
| `scripts/deployment/rotate-keys.ts` | Processor rotation path, EVENT_PROCESSOR_ROLE grants/revokes (rotate-keys.ts:22-432) | change | file read | script dry-run | `.6` |
| `utils/accounts.ts`, `scripts/deployment/distribute-funds.ts`, `fund-local-operators.ts`, `anvil-fork.ts`, `e2e-mint-tag-coin.mjs` | EventProcessor wallet position 2 + pool positions 10-12, funding (accounts.ts:14,156-158) | change | rg `PROCESSOR_KEY` sweep | local stack start | `.12` (processor key/wallet/funding plumbing) |
| `scripts/build/generate-ignition-exports.ts` | Maps `ETSEnrichTarget#ETSEnrichTargetProxy` → `enrichTarget`, aliases enrichTarget=target (lines 21,48,181-183) | change | file read | regenerate exports | `.6` |
| `src/deployments.ts`, `src/abi-data/*.abi.json` | Generated exports carrying `enrichTarget` addresses (deployments.ts:16,48,60,74) and enrich/role/swap ABI entries | change (regenerate) | rg sweep | regenerate from new build; sweep generated output | `.6` (regeneration); consumers in `.11` |
| `ignition/deployments/chain-84532/**` (artifacts, build-info) | Deployed-artifact record of the current Base Sepolia deployment; contains all legacy symbols | superseded by fresh deploy — `.15` decides replace-vs-archive; not edited by symbol-removal beads | ls ignition/deployments | n/a (deployed history) | `.15` |
| `packages/contracts/CLAUDE.md`, `SPEC.md`, `config/profiles.ts`, `config/README.md` | Document/configure processor accounts, enrich surfaces | change | rg sweep | doc read + sweep | `.6` (SPEC/config follow the code); final doc sweep `.14` |
| `packages/contracts/AUDIT.md`, `TECHNICAL-DEBT.md` | Mention swap relay/roles as historical findings | AUDIT.md retained history; TECHNICAL-DEBT.md change | rg sweep | n/a / doc read | `.14` |
| `packages/contracts/scripts/README.md` | Documents ETSEventProcessor at HD position 2 (line 93) | change | widened sweep | doc read | `.12` (follows the wallet/funding plumbing row) |

### 2.2 Data API / subgraph (`apps/data-api`)

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `schema.graphql` Target entity | Enrichment fields (lines 216-293), `HtmlMetadata` (296-346), `ImageMetadata` (349-367), TagSwap commentary (:999) | change (observation model) | file read | matchstick + codegen | `.8` |
| `src/mappings/ETSTarget.ts`, `src/entities/Target.ts`, `src/entities/Metadata.ts` | `handleTargetEnriched`, mutable enrichment projection | change | rg sweep | matchstick tests | `.8` |
| `src/mappings/ETSToken.ts` | Disabled `handleTagSwap` + commentary (lines 24,105-125) | delete remnant | file read | sweep | `.8` |
| `templates/subgraph.yaml.mustache` | Wires `TargetEnriched`; commented TagSwap handler (lines 95-98,240-246) | change | file read | generate-yaml + build | `.8` |
| `src/generated/**` | `graph codegen` output (not committed; `package.json` codegen script) | change (regenerates) | package.json scripts | codegen in build | `.8` |
| Tests: `tests/shared/events/ets-target.ts`, `tests/target/etstarget.test.ts`, `tests/e2e/graph-node-smoke.ts` | Build TargetEnriched fixtures; smoke asserts current entities | change | rg sweep | test run | `.8` |
| `apps/data-api/SPEC.md` | Lists `handleTargetEnriched` (SPEC.md:35) | change | file read | doc read | `.8` |
| `apps/data-api/MIGRATION.md` | Historical record of ETSEnrichTarget→ETSTarget merge (lines 16,108-117) | retained history | file read | n/a | `.14` confirms allowlist |
| Deployed subgraph `ets-base-sepolia-staging` (The Graph Studio, query/87165) | Indexes current ABI; serves enrichment fields to consumers | superseded by fresh deploy | `examples/api/fetch/index.ts:3` endpoint | new subgraph deployed and queried in `.16` | `.15` |
| `graph-node/` local compose + `scripts/` deploy tooling | Deploy/config plumbing, no symbol coupling beyond yaml generation | verified unaffected (regenerated inputs) | rg sweep | local graph deploy in `.13` | `.8` |

### 2.3 Channel API, shared clients, CLI

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `packages/channel-api-types/src/request.ts` | `tagExecutionInputSchema` = targetURI/tagStrings/recordType; `inputsHash` binds payload (request.ts:15-36) | change (carry target data inside signed/hashed payload) | file read | parity fixtures from `.4` | `.7` |
| `packages/channel-api-types` canonicalize/hashFixtures/errors | Canonical JSON + hash fixtures over current payload shape | change | rg sweep | fixture parity run | `.4` (schema+fixtures), consumed by `.7` |
| `apps/channel-api/src` (services/tag.ts, quote.ts, planning/tx-plan.ts, signers, repositories, routes, state) | Builds/validates/executes current tagging payload shape end to end | change | rg `target` sweep across src | channel-api test suite + e2e | `.7` |
| `apps/channel-api` drizzle DB (`src/db/schema.ts`, own `schemaVersion`) | Stores operations with current payload shape; `schemaVersion` here is the Channel API DB's own versioning, not target enrichment | change (payload columns/version bump only) | rg `schemaVersion` | db version test | `.7` |
| `apps/channel-api/drizzle.config.ts` | Comment names processor-owned `public.jobs` in the **shared** `ets_core` database (drizzle.config.ts:17-20); Channel API connects to the same instance on 5435 (`.env.template:107`) | change (comment drift) — and the shared-instance constraint binds `.12`: drop processor-owned objects (`public.jobs` etc.) only, never the instance or the `channel_api` schema | file reads | channel-api db tests after `.12` drops processor objects | `.12` |
| `apps/channel-api/SPEC.md`, `CLAUDE.md` | "subgraph enrichment" wording for capabilities reads (SPEC.md:37,320) — channel policy data, not target enrichment | change (wording + new payload docs) | file read | doc read | `.7` |
| `packages/channel-api-client` | Typed client over current request/response shapes | change | package dep graph | client tests | `.7` |
| `.github/workflows/channel-api-e2e.yml` | No processor reference found | verified unaffected (fixtures update with `.7`) | rg `processor` in workflow: no matches | e2e green post-cutover | `.7` |
| `packages/ets-cli` (`commands/targets.ts` enrich command calling `requestEnrichTarget` :360-396, `read-model/targets.ts`, `core/types.ts:12`, `core/context.ts:36`, `utils/network.ts:16`, `commands/info.ts:91`, `commands/testdata.ts:123`, `commands/roles.ts`) | Enrich command, enrichTarget address plumbing, enriched read-model fields, role display | change (remove enrich command/address; update read model) | rg sweep | CLI smoke vs local stack | `.7` |

### 2.4 Tagscan (`apps/explorer`)

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `lib/subgraph.ts` | Queries `enriched`, `enrichedBy`, `schemaVersion`, `title`, `description`, `image`, `httpStatus`, `enrichmentGasCostWei` (lines 298-301,367-370,436,467-472,1131-1183) | change (observation queries + provenance) | file read | explorer tests + manual render | `.10` |
| `components/TargetCard.tsx`, `lib/target.ts`, `lib/formatters.ts`, `lib/copy.ts`, `pages/targets/[id].tsx`, `pages/records/[id].tsx` | Render enrichment-derived title/image; copy describes enrichment model (copy.ts:133-346) | change | rg sweep | render + copy review | `.10` |
| `lib/status.ts` | Hard-coded ETSEventProcessor wallet + pool wallet addresses (lines 17,31-45) | change (drop processor wallets) | file read | status page render | `.10` |
| `pages/api/internal/wallets.ts` + `pages/internal/status.tsx` | Internal status surface imports/filters `EVENTPROCESSOR_POOL_WALLETS` (wallets.ts:9,33), renders pool wallets under an "ETSEventProcessor" section (status.tsx:98-99), and hardcodes a link to the retired fly.io `ets-temporal-processor-staging` app (status.tsx:197) | change (drop processor wallet section + stale link) | widened sweep; file reads | internal status page render | `.10` |
| Tests `tests/target-kind.test.ts`, `target-label.test.ts`, `explorer-url.test.ts`, `fixtures/sponsor.ts` | Enrichment-shaped fixtures | change | rg sweep | test run | `.10` |
| `SPEC.md`, `README.md`, `vercel.json` | Describe enrichment; Vercel project tracks main | change (docs); deploy follows main | rg sweep | Vercel preview post-merge | `.10` (verified live in `.16`) |

### 2.5 ETS Core Processor and exclusive infrastructure (all delete)

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `apps/ets-core-processor/**` (src, tests, drizzle migrations, Dockerfile, fly.toml, deploy scripts, CLAUDE/SPEC/README/CHANGELOG, docs/sequences) | The enrichment runtime itself. SPEC confirms enrichment-only: `tag_promotion` decommissioned v0.4.0, minting is user-initiated `mintTagCoin()` (SPEC.md:29) | delete | SPEC.md read; rg sweeps | workspace removed; root build green; sweep | `.12` |
| Fly.io apps for ets-core-processor (staging/prod) + their secrets | Deployed runtime; `deploy-staging.yml` dispatch-only and manually disabled | delete (apps + secrets destroyed) | fly.toml; deploy-staging.yml:8-27 | `flyctl apps list` shows none | `.12` |
| `.github/workflows/ets-core-processor-tests.yml` | CI for the runtime | delete | workflow read | CI config green | `.12` |
| `.github/workflows/verify.yml` | Path filters for `apps/ets-core-processor/**` (verify.yml:55-56) | change | file read | verify run green | `.12` |
| `.github/workflows/deploy-staging.yml` | `ets-core-processor` as dispatch choice (line 26) | change (drop choice) or delete workflow if tagcaster promotion moves too — decision for `.12`; tagcaster option must survive until `ets-ount.9` unless owners retire it | file read | dispatch list | `.12` |
| `infrastructure/docker-compose.yml` + `infrastructure/CLAUDE.md`/`SPEC.md` | ETS Core PostgreSQL (port 5435), volume `ets-core-postgres-data`, metrics 9091 (CLAUDE.md:33-103). **The 5435 instance is shared: Channel API stores its `channel_api` schema in the same `ets_core` database** (`.env.template:107`, `apps/channel-api/drizzle.config.ts:17-20`) | change (drop processor-owned DB objects + metrics rows; the instance and `channel_api` schema stay, or Channel API migrates first — `.12` decides and documents) | file reads | compose up; healthcheck; channel-api db tests | `.12` |
| `scripts/stack/services/ets-core-processor.sh`, `cloud-ets-core-processor.sh` | Start/stop/cloud wrappers | delete | ls services/ | stack-manager start all | `.12` |
| `scripts/stack/stack-manager.sh`, `lib/{config-loader,health-checker,state-manager,smoke-runner,log-manager,view-logs,infra-postgres,cloud-deployer}.sh`, `services/{healthcheck,seed-data,channel-api,tagcaster-processor}.sh` | Service registry entries, health checks, processor-key funding (seed-data.sh:148-171,570-649), stale "Processor handles coin deployment" comment (seed-data.sh:538) | change | rg `ets-core-processor` sweep | fresh `stack-manager.sh start all` | `.12` |
| `scripts/stack/lib/smoke-contracts.sh` | Asserts `enrichTarget` deployment export (lines 47,107-141) | change | file read | smoke run | `.12` |
| `scripts/stack/tests/path-a-fresh.test.sh`, `service-failures.test.sh`, `scripts/e2e/path-a-fresh-stack-e2e.sh` | Fixture enrichTarget address (path-a-fresh.test.sh:348); processor lifecycle cases | change | rg sweep | test run | `.12` (stack tests); cross-stack behavior re-proved in `.13` |
| `scripts/stack/README.md` | Processor-heavy throughout (~lines 30-260): service table row claiming "target enrichment, TAG coin deployment" (line 30 — the coin-deployment claim is stale, see §2.5 runtime row), start/logs examples (lines 55,70-71) | change | rg sweep; file read | doc read | `.12` |
| `packages/config/src/{environments,types,validation}.ts` + README/SPEC | `eventProcessor` wallet position, `gasLimits.enrichment`, `features.targetEnrichment` (environments.ts:66-324; types.ts:95-145; validation.ts:85-114) | change (delete processor/enrichment config fields) | rg sweep | config consumers compile | `.12` |
| `.env.template` | `ETS_PROCESSOR_KEY`, `EVENTPROCESSOR_POOL_SIZE` (lines 43,151-155,174,183) | change | file read | template review | `.12` |
| `SPECS.md` | Processor SPEC row, `ETS_PROCESSOR_KEY`/DB env rows, processor flow description (lines 22,58-113,153-157) | change | file read | doc sweep | `.12` |
| Root `CLAUDE.md` | Processor nav row (:12), local-logs section (:86-91), `ETS_PROCESSOR_KEY` (:185), project-structure tree (also lists nonexistent `apps/app` — pre-existing staleness) | change | file read | doc sweep | `.12` (processor rows); broader staleness `.14` |
| Secrets/funding/RPC: `ETS_PROCESSOR_KEY`, `EVENT_PROCESSOR_PRIVATE_KEY`, HD positions 2 and 10-12, processor RPC polling | Key model documented in SPECS.md:97-99, contracts/utils/accounts.ts:14; processor is the only `EVENT_PROCESSOR_PRIVATE_KEY` consumer (ets-core-processor/SPEC.md Configuration) | delete (keys retired, wallets defunded, Fly secrets destroyed) | rg sweeps | role query on new deployment shows no processor grants | `.12` |

### 2.6 Observatory (`apps/ets-observatory`)

Processor-exclusive monitoring is part of the `.12` deletion scope ("all
exclusive … monitoring … surfaces").

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `config/{flows,metrics,anomalies,services,remediation,wallets}.json` | `target-enrichment` flow (flows.json:76-81), `ets_tp_enrichments_total` metrics (metrics.json:115-132), processor service entries, "Event Processor" wallet role (wallets.json:20) | change (remove processor flows/metrics/anomalies/wallets) | file reads; widened sweep | observatory collectors run clean | `.12` |
| `test/test/fixtures/{flowing,l3_wallet_critical,v1_flat_wallet}.jsonl` | Fixture rows carry `event_processor`/`pool_*` wallet balances (flowing.jsonl:1) | change (regenerate fixtures without processor wallets) | widened sweep | observatory tests | `.12` |
| `collectors/ets-status-extract.sh`, `collectors/lib/checkpoints.sh`, `analysis/ets-flow-analysis.sh` | Scrape processor status/checkpoints | change | rg sweep | collector run | `.12` |
| `prometheus/prometheus.yml`, `prometheus/rules/ets-core-alerts.yml` | Scrape 9091; processor alert rules | change (drop scrape job + rule file) | rg sweep | promtool check | `.12` |
| Grafana: `provisioning/dashboards/ets-core/overview.json`, `provisioning/dashboards/infrastructure/overview.json` (ETS Core Processor panels, lines 67-71,262), `dashboards/{ets-flows,machine-health}.json`, `provisioning/alerting/rules.yml`, `grafana/fly.toml` (deployed Grafana) | Processor dashboards/alerts | change | rg sweep; file read | dashboards load without missing targets | `.12` |
| `dashboard/src/main.rs` (Rust TUI), `README.md`, `SPEC.md` | Processor panels/rows | change | rg sweep | cargo build + run | `.12` |
| Tagcaster rows in the same configs | Tagcaster monitoring | verified unaffected now | rg sweep | n/a | `ets-ount.9` (post-POC) |

### 2.7 Tagcaster (deferred post-POC — inventory only)

All rows disposition: **post-POC follow-up, tracked in `ets-ount.9`** (not
owned by this epic's implementation beads). Known breakage risk is documented
in §4.

| Surface | Current dependency | Evidence |
|---|---|---|
| `apps/tagcaster-processor/src/config/index.ts` | `etsEnrichTarget` address aliased to target (lines 60,237) | file read |
| `apps/tagcaster-processor/src/types/index.ts` | `TargetEnrichmentWorkflowInput`, `EnrichmentEventResult`, `TargetEnrichmentResult`, `EnrichTargetRequestedEvent` (lines 4-100) | file read |
| `apps/tagcaster-processor` runtime (walletPool, fly.toml, Dockerfile, DB on 5434) + `.github/workflows/tagcaster-processor-tests.yml` + `scripts/stack/services/{tagcaster-processor,cloud-tagcaster-processor}.sh` | Depends on `@ethereum-tag-service/contracts` and `channel-api-client`; submits via Channel API | package.json deps |
| Tagcaster docs: `docs/architecture/sequences/04-tagcaster-batching-flow.md`, `05*`, `apps/tagcaster-processor/CLAUDE.md` | Describe current flow | rg sweep |

### 2.8 Other workspaces and consumers

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `apps/t4ag` | contracts + channel-api-client consumer; no enrichment symbol usage (only HTML `target="_blank"`); Vercel project ets-t4ag tracks main | change (dependency bump to new shapes; mint flow re-verified) | rg sweep; package deps | t4ag build + mint proof | `.11` (live mint visible in `.16`) |
| `apps/site` | brand only; no matches | verified unaffected | rg sweep: no matches | site build | `.11` |
| `examples/api` (fetch + apollo-client) | Queries deployed subgraph; selects only `target { targetURI targetType }` — no enrichment fields (fetch/index.ts:29-31); endpoint URL is the staging subgraph (:3) | change (endpoint repoint after `.15`); queries verified unaffected | file read | run examples against new endpoint | `.11` |
| `test/` workspace (`@ets/integration-tests`) | Depends on config + contracts; `test/README.md` describes the retired Temporal processor (lines 40-159) | change (config/validation vs new stack; README rewrite) | rg sweep | integration suite run | `.13` |
| `apps/marketing-agent`, `apps/clanker-research`, `apps/tagcaster-research` (active code), `packages/brand`, `packages/tsconfig` | No enrichment/processor/swap matches in active code | verified unaffected | rg sweeps: no matches | root build | `.11` (verification only) |
| `apps/tagcaster-research/integration-tests-archive/**` | Archived tests and README referencing the full enrichment flow | retained history | rg sweep | n/a | allowlist (§6) |
| `biome.json`, root `package.json`, `turbo.json` | Workspace lists include ets-core-processor | change (drop entries when workspace deleted) | rg `ets-core-processor` | root lint/build | `.12` |

### 2.9 Documentation and canon

| Surface | Current dependency | Action | Evidence | Verification | Bead |
|---|---|---|---|---|---|
| `docs/architecture/ETS-ARCHITECTURE.md`, `METADATA-EXTRACTION.md`, `sequences/03-target-enrichment.md` (+ `.png`), `sequences/01-tag-coin-creation.md`, `02-tagging-record-creation.md`, `sequences/README.md`, `PROTOCOL-ECONOMICS.md`, `ETS-PROTOCOL-CONSTITUTION.md`, `MULTI-AGENT-WORKFLOWS.md`, `architecture/README.md` | Describe enrichment pipeline, processor layer, swap relay | change (03-target-enrichment likely delete/replace) | rg sweeps | doc-audit blocklist pass | `.14` |
| `docs/architecture/ADR-002-AUTONOMOUS-TARGET-METADATA.md` | Decision record from `ets-ount.2` (done) | verified unaffected (authoritative input) | file exists | n/a | `.3` builds on it |
| `docs/deployment/{CLOUD-OPERATIONS,DEPLOYMENT-GUIDE,KEY-MANAGEMENT,UPGRADE-GUIDE,README}.md`, `docs/development/{ETS-STACK,LOCAL-FORK-STACKUP,pilot-house-v1}.md` | Processor deploy/ops/key instructions | change | rg sweeps | doc read | `.14` |
| `docs/product/canon/launch-truth.json` | `ets-core-processor` surface with claim boundary already anticipating `.12` removal (lines 226-240) | change (flip to removed, with evidence) | file read | canon validator | `.14` |
| `docs/product/canon/surface-inventory.json` | Lists `ets-core-processor` (line 7) | change | file read | canon validator | `.14` |
| `docs/product/canon/{00-current-product-plan,02-decision-log,03-roadmap-now-next-later,04-launch-constellation}.md` | Reference processor/enrichment | change (02-decision-log is append-only: append, don't rewrite) | rg sweeps | canon review | `.14` |
| Root `CHANGELOG.md` | Historical release notes naming enrichment | retained history | rg sweep | n/a | allowlist (§6) |
| `docs/plans/*` legacy plans (list in §6) | Historical plans naming swept symbols | retained history | rg sweeps | n/a | allowlist (§6); `.14` may prune |

## 3. Generated vs source vs historical vs deployed

- **Source** (hand-edited; owning beads change/delete them): everything in §2
  not listed below.
- **Generated** (regenerate, never hand-edit; the sweep must be re-run on the
  regenerated output):
  - `packages/contracts/src/deployments.ts` and
    `packages/contracts/src/abi-data/*.abi.json` — emitted by
    `scripts/build/generate-ignition-exports.ts` from Ignition output.
  - `apps/data-api/src/generated/**` — `graph codegen` output (not committed).
  - `apps/data-api` build-time `subgraph.yaml` — from
    `templates/subgraph.yaml.mustache` via `generate-yaml.ts`.
  - `apps/ets-core-processor` compiled `.js.map`/`.d.ts.map` strays in `src/`
    — deleted with the app.
- **Historical** (retained, excluded from later sweeps): §6 allowlist.
- **Deployed** (live artifacts, changed by operations not by edits):
  - Base Sepolia contracts recorded in
    `packages/contracts/ignition/deployments/chain-84532/**` (also the
    on-disk record of that deployment).
  - The Graph Studio subgraph `ets-base-sepolia-staging` (query/87165).
  - Fly.io apps: ets-core-processor (delete, `.12`), tagcaster-processor
    (post-POC, `ets-ount.9`), observatory Grafana (change, `.12`).
  - Vercel projects: site, explorer, ets-t4ag — track main; redeploy
    automatically with merged code.
  - Role grants + funded processor wallets on Base Sepolia (retired in `.12`,
    absent from the `.15` fresh deployment).

## 4. Indexed data and fresh-deployment implications

- The epic mandates a fresh Base Sepolia deployment (`.15`) with no legacy ABI
  compatibility. The new subgraph indexes the new contracts from their start
  block. Existing indexed enrichment data (mutable Target projections,
  HtmlMetadata/ImageMetadata, enrichment gas fields) lives only in the current
  staging subgraph and current contracts; it is abandoned with them. **No data
  migration is required and none should be built.**
- The old subgraph endpoint stays queryable until retired; consumers
  (explorer, ets-cli, examples, channel-api readiness) repoint to the new
  endpoint as part of their own beads, gated on `.15`.
- `ignition/deployments/chain-84532/**` is the audit record of the current
  deployment; `.15` decides whether the fresh deployment replaces it in place
  or archives it. Until then no bead deletes it.
- **Ordering risk (documented, not solved here):** `tagcaster-processor`
  builds against `@ethereum-tag-service/contracts` and
  `@ethereum-tag-service/channel-api-client`. The breaking cutover in
  `.6`/`.7` will break its build/runtime before `ets-ount.9` lands. Since
  Tagcaster is explicitly post-POC and holds no protocol role, the expected
  state after cutover is: tagcaster-processor stopped/parked, its CI workflow
  either tolerating the break or disabled by `.12`'s CI edit, with revival
  scoped entirely to `ets-ount.9`. `.12` should record that decision
  explicitly.
- Current deploy flow (main-only + SHA promotion via GitHub Deployments API,
  `deploy-staging.yml` disabled) means no automation redeploys the processor;
  deletion in `.12` is file/app cleanup, not pipeline surgery.
- **Shared database constraint:** the "ETS Core" Postgres instance on 5435 is
  not processor-exclusive — Channel API stores its `channel_api` schema in the
  same `ets_core` database (`.env.template:107`,
  `apps/channel-api/drizzle.config.ts:17-20`). `.12` may drop only the
  processor-owned objects (notably `public.jobs`), or move Channel API to its
  own instance first; it must not delete the instance or volume wholesale.

## 5. Open-bead dispositions (proposals only — nothing closed here)

Superseded by the `.14` audit in
[ETS-OUNT-BEAD-DISPOSITIONS.md](./ETS-OUNT-BEAD-DISPOSITIONS.md), which
re-reads every bead below plus a fresh sweep and revises three proposals.
The table is kept as the `.1` record.

| Bead | Title (abridged) | Proposal | Reason |
|---|---|---|---|
| `ets-f4w` (P2) | Processor error-handling quality | close | Targets temporal-processor (already replaced) and processor code deleted by `.12`; fold any still-relevant tagcaster residue into `ets-ount.9` |
| `ets-0wo` (P2 epic) | Observability hardening | rewrite | Scope is processor/Temporal-era; re-scope to surviving services after `.12` |
| `ets-450` (P2) | Activity timeout alert | retain (re-home under tagcaster/`ets-ount.9`) | `resolveFarcasterUser` is a Tagcaster concern, deferred post-POC |
| `ets-5ny` (P2) | Deployment revert spike alert | close | Built around `TagPromotionWorkflow`/`ets_tp_workflows_total`; tag_promotion decommissioned v0.4.0 and metric dies with the processor |
| `ets-4nr` (P3) | Failed workflow sweeper | close | Queries Temporal, which is already gone; processor queue deleted by `.12` |
| `ets-17se.5` (P2) | Contract clarity nits incl. swap deadline | retain | "Swap" here is the Uniswap leg of `mintTagCoin`, unrelated to the reportSwap/TagSwap relay being removed |
| `ets-opg2.5.9` (P3) | TargetFilterPlugin deploy + CLI | retain | Filters target URIs; no enrichment dependency; re-verify against `.5` request shape before implementing |
| `ets-ount.9` (P3) | Tagcaster atomic target data | retain | The designated post-POC owner of every §2.7 row |
| `ets-3ip4.12` (P2) | Tagscan list-pattern follow-ups | retain | General Tagscan UI debt; `.10` should coordinate to avoid double-touching list components |
| `ets-1b1m.3` (P2) | Purge STAGING_MNEMONIC remnants | retain | Independent key-hygiene work; overlaps some scripts `.12` deletes — re-check after `.12` |
| `ets-cgw` (P2) | EventProcessor wallet pool balance observability & auto-funding | close | Hardens exactly the machinery this epic deletes: the pool at HD positions 10-12, EVENT_PROCESSOR_ROLE grants, and silent `enrichTarget` failures (`.6`/`.12` remove all three). Nothing survives to re-scope; generic wallet-balance observability for surviving wallets belongs in the `ets-0wo` rewrite |
| `ets-sbo` (P2) | Deployer wallet balance observability & auto-funding | rewrite | The problem (Clanker deployer wallet depletion) survives the cutover, but the bead's prescribed home is `prometheus/rules/ets-core-alerts.yml`, which `.12` deletes. Re-home the rules to a surviving rules file as part of the `ets-0wo` re-scope |

No other open bead matched the processor/enrichment/swap sweeps, including
the widened `EVENTPROCESSOR|event.?processor` sweep
(`bd list --status open` on 2026-11-24; dispositions above cover ets-f4w,
ets-0wo, ets-450, ets-5ny, ets-4nr, ets-17se.5, ets-opg2.5.9, ets-ount.9,
ets-3ip4.12, ets-1b1m.3, ets-cgw, ets-sbo).

## 6. Retained-history allowlist

Later beads' symbol sweeps may ignore matches in exactly these paths. Nothing
else is exempt. All paths verified present at `a42654f2`.

- `docs/archive/**` (never inspected, per standing exclusion)
- `CHANGELOG.md` (root)
- `packages/contracts/AUDIT.md`
- `apps/data-api/MIGRATION.md`
- `apps/tagcaster-research/integration-tests-archive/**` (widened by `.14`
  from the single `target-enrichment.test.ts`: the directory's `README.md`
  and `target-enrichment-metadata-extraction.test.ts` also hit the sweep and
  are the same archived history)
- `docs/product/canon/02-decision-log.md` (append-only; new entries allowed)
- `docs/plans/TARGET-ENRICHMENT.md`
- `docs/plans/ETS-HH6S-HOURLY-SWAP-VOLUME-PLAN.md`
- `docs/plans/MINT-TAG-COIN-PLAN.md`
- `docs/plans/ETS-SDK-IMPLEMENTATION-PLAN.md`
- `docs/plans/ETS-SDK-IMPLEMENTATION-PLAN-CC.md`
- `docs/plans/ETS-SDK-IMPLEMENTATION-PLAN-V2-CC.md`
- `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md`
- `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-CODEX.md`
- `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md`
- `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2-codex.md`
- `docs/plans/FLOW-OBSERVABILITY-PLAN.md`
- `docs/plans/FLOW-OBSERVABILITY-IMPLEMENTATION-CHECKLIST.md`
- `docs/plans/FLOW-OBSERVABILITY-RECOMMENDATIONS.md`
- `docs/plans/LOCAL-STACK-HEALTHCHECK.md`
- `docs/plans/SPONSOR-CUTOVER.md`
- `packages/contracts/ignition/deployments/chain-84532/**` (deployed-artifact
  record; fate decided by `.15`, see §4)

`docs/plans/ETS-OUNT-CUTOVER-MATRIX.md` (this file) necessarily contains every
swept symbol; sweeps exclude it as well.
