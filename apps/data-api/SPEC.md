<!-- last-verified: 2026-11-26 -->
# apps/data-api — Public Interface Specification

ETS Subgraph — on-chain event indexing into a GraphQL read model.

## Stability

| Interface | Stability |
|-----------|-----------|
| GraphQL schema (entity types, fields) | **Stable** — consumed by explorer and external clients |
| Event handler exports | **Stable** — subgraph runtime contract |
| Deployment scripts | Internal |

## Public API Surface

- GraphQL endpoint (local): `http://localhost:8000/subgraphs/name/ets-local`
- Graph Node admin endpoint (local): `http://localhost:8020`
- Schema source: `apps/data-api/schema.graphql`
- Schema version: `0.2.0` (immutable target-data observations replace the mutable enriched-target projection; fulltext search fields)
- Deprecated compatibility field: `Platform.platformEarningsEth` mirrors `protocolEarningsEth`; prefer `protocolEarningsEth`
- Target-data revenue: `Platform.targetDataFeesRevenueEth` and `Platform.targetDataFeeCount` sum ETS Core `TargetDataFeeAccrued` events; `Platform.totalRevenueEth` includes them. `GlobalSettings.targetDataFee` tracks `TargetDataFeeSet`
- Per-operation fees (subgraph 0.1.2): `TaggingRecordOperation` and `TaggingRecord` report `taggingFeeWei`, `targetDataFeeWei` and `totalFeeWei` (their sum); `TargetDataObservation.targetDataFeeWei` / `feeSponsorUser` / `taggingRecordOperation` record the fee paid for each observation. Sponsor totals split the same way: `User`/`Channel` `totalTaggingFeesSponsoredWei`, `totalTargetDataFeesSponsoredWei`, `totalProtocolFeesSponsoredWei`; `Platform.totalTargetDataFeesSponsoredWei`; `ChannelApiRequest.targetDataFeeWei` (non-router `totalFeeWei` includes it; router-mode `totalFeeWei` keeps mirroring the router's quoted total, which already includes the target-data fee, so the event amount is not added again). `TargetDataFeeAccrued` carries no record id: it is matched to the record event of the same raw input by log order (the fee precedes the input's `TaggingRecordCreated`/`Updated` and its `TargetDataObserved`; see `src/entities/PendingTargetDataFee.ts` and `docs/plans/SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md`). The payer follows the tagging-fee rule. `PendingTargetDataFee` is an internal cursor entity, not a query surface

- Channel profile (subgraph 0.1.5): `Channel.url` and `Channel.description`, both nullable `String`. They hold the values of the channel's latest `ChannelProfileSet(string,string)` event (ETSChannel `VERSION` 0.1.0), stored from the event with no contract call. Null means not set: a channel that has emitted no such event has null for both, and an empty string in the event is stored as null. The contract caps the URL at 200 bytes and the description at 160 bytes, does not validate the URL format and accepts any bytes. The handler removes control characters (U+0000 to U+001F, and U+007F to U+009F; `stripControlCharacters` in `src/utils/helpers.ts`) before storing, and a value left empty is stored as null. graph-node decodes event strings with lossy UTF-8, so invalid bytes arrive as U+FFFD and are kept. The subgraph does not remove bidirectional or other format characters, does not check the URL's scheme or syntax, and does not escape either value for HTML

**GraphQL Entity Types:**

`User`, `Target`, `TargetDataObservation`, `ETSTargetCoreChange`, `Tag`, `TagByCoinAddress`, `TagByPoolId`, `TaggingRecord`, `TaggingRecordOperation`, `Administrator`, `Platform`, `ChannelAdmin`, `Channel`, `ChannelApiPolicy`, `ChannelApiRequest`, `ChannelApiPolicySource`, `ChannelApiRequestLookup`, `ChannelApiRouterContext`, `ChannelApiTaggerEpoch`, `PendingTargetDataFee` (internal), `Tagger`, `Creator`, `Release`, `GlobalSettings`, `TagCoinMetrics`, `TagCoinHolder`

**Enums:** `TargetType`, `BlinkChainAssetType`, `TagStatus`, `TaggingAction`, `AttributionMode`, `FundingMode`, `ProvenanceTier`, `AttributionSource`, `GasSponsoredAccuracy`, `FinalityStatus`, `TargetDataClassification`

**Tag status:** `Tag.status` is `REGISTERED` (no coin; `coinAddress` null) or `TOKENIZED` (coin minted; `coinAddress` set). ets-zpdc.21 replaced `PENDING` with `REGISTERED` and removed the never-written `MINTED` and `FAILED`.

**Fulltext search fields:** `targetDataObservationSearch` (observation `title`/`description`), `targetSearch` (`Target.targetURI`)

**Target-data observations** (AUTONOMOUS-TARGET-DATA-SPEC.md §5, §11): `TargetDataObservation` is immutable and identified positionally by transaction hash + log index. All conflicting observations for a target are retained and queryable (by target, channel, tagger, attribution mode/rank, transaction hash, block); raw bytes, version, and hash stay inspectable; the eight ADR-002 v0 core fields are projected only for `VALID` payloads. No observation is canonical target truth — consumers select using the exposed ordering fields (`attributionRank` desc, `timestamp` desc, `logIndex` desc). Tagging records relate to observations through the shared transaction hash (`TaggingRecord.txnHash` / `TaggingRecordOperation.transactionHash`); the event carries no record pointer.

## External Interfaces

**On-chain event ingestion** (configured in `templates/subgraph.yaml.mustache`):
- Static data sources: `ETSAccessControls`, `ETSToken`, `ETSTarget`, `ETS`, `ClankerFactory`, `ClankerLpLocker`
- Dynamic template data sources: `ETSChannel`, `TagCoin`, `TagCoinMetadata`

**Event handler exports** (public mapping entrypoints):
`handleTagCreated`, `handleTagCoinDeployed`, `handleTargetCreated`, `handleTargetDataObserved`, `handleTaggingRecordCreated`, `handleTaggingRecordUpdated`, `handleTokenCreated`, `handleClaimedRewards`, `handleTransfer`, `handleUpdateImage`, `handleChannelProfileSet`, plus access-control/channel handlers and Channel API policy/request handlers in `src/mappings/channel-api.ts`.

## Behavioral Contracts

- Input: blockchain logs from configured contracts and start blocks.
- Output: eventually-consistent queryable GraphQL entities for ETS registry, tagging records, channels, TAG coins, and metrics.
- Side effects: entity creation/update in Graph Node PostgreSQL storage. No write APIs exposed.

## Configuration

| Variable | Purpose |
|----------|---------|
| `GRAPH_ETHEREUM_NETWORK` | Blockchain network for graph-node |
| `INFURA_API_KEY` | RPC provider authentication |

**Operational scripts:**
- `scripts/deploy.ts` (`--config localhost|base-staging|base-production`, optional `--dev-block`). A Studio deploy is labelled `v<version>` from `src/version.ts` and stops when `CHANGELOG.md` has no entry for that version
- `scripts/check-changelog.mjs` (`pnpm check:subgraph-changelog` from the repository root). It checks that `CHANGELOG.md` entries exist and have `Deployed to Graph Studio`, `Published to The Graph Network`, `Deployment ID`, `### What changed` and `### Query changes`; it does not check what they say. Without arguments: the version in `src/version.ts` has a complete entry. `--base <git ref>` (pull requests): when `schema.graphql`, `src/mappings/`, `src/entities/`, `src/utils/`, `templates/subgraph.yaml.mustache`, `scripts/generate-yaml.ts` or `packages/contracts/src/abi-data/*.abi.json` differs from the base, an entry newer than `src/version.ts` exists and `CHANGELOG.md` differs from the base too. `--publishing <version>` (deploy gate): that version has an entry
- `scripts/generate-yaml.ts` (`--target`, `--environment`, optional `--dev-block`)
- `scripts/start-graph-node.sh`, `scripts/start-graph-node-with-network.sh`

## Dependencies

- `@ethereum-tag-service/contracts` deployment addresses/ABIs.
- Graph Node + IPFS + Postgres runtime (`apps/data-api/graph-node/docker-compose.yml`).
- Upstream blockchain RPC provider.

## Changed By

Update this spec when modifying:
- `schema.graphql` — entity type or field changes
- `src/mappings/` — new event handlers or handler signature changes
- `templates/subgraph.yaml.mustache` — data source or start block changes
- `scripts/deploy.ts` — deployment config changes

Add or update the `CHANGELOG.md` entry for the next version in every pull request that changes the subgraph (DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes", step 3).
