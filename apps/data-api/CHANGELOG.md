# @ethereum-tag-service/subgraph

## Published versions

One entry for each published version of the ETS subgraph on Base Sepolia, newest first. An entry says what changed for someone who queries the subgraph, what to change in their queries, when the version was deployed to Graph Studio, when it was published to The Graph Network, and its deployment ID. Dates are UTC.

Every published version needs an entry here. The procedure, and the checks that enforce it, are in `docs/deployment/DEPLOYMENT-GUIDE.md`, "Subgraph Schema Changes".

## v0.1.5

- **Deployed to Graph Studio:** 2026-12-04
- **Published to The Graph Network:** 2026-12-04
- **Deployment ID:** `QmZ19JA1F4H35fT3y6eZ7oVEVoMdJ6gWetmQV4XwtUQcNG`

### What changed

A channel has a URL and a description. The channel owner sets both.

- Added `Channel.url` (`String`, nullable): the URL the channel owner set.
- Added `Channel.description` (`String`, nullable): the description the channel owner set.
- Both are null when the owner has not set a value or has cleared it. They are never an empty string.
- Both are null for every channel until the channel contracts are upgraded to ETSChannel 0.1.0 and an owner sets a value.
- The contract limits the URL to 200 bytes and the description to 160 bytes. It does not check that the URL is a valid URL, and it accepts any bytes.
- The subgraph stores the values as the owner submitted them, with two differences. Control characters (U+0000 to U+001F, and U+007F to U+009F) are removed. Bytes that are not valid UTF-8 appear as U+FFFD.
- A value that is empty after control characters are removed is null.

### Query changes

No query changes needed. To read the new values, select `url` and `description` on `Channel`.

## v0.1.4

- **Deployed to Graph Studio:** 2026-12-02
- **Published to The Graph Network:** 2026-12-03
- **Deployment ID:** `QmbZnxwsR8QwBQrTKRx4Dxdwfeje9xDdjUdK8QL5yhuxcD`

### What changed

`Platform.mintedTagCount` counts every tag that has a coin.

- In v0.1.3 a tag was left out of `Platform.mintedTagCount` when the subgraph first indexed the tag with its coin already minted. That happened when the first event indexed for the tag was its coin mint, or a tagging record in the same block as the mint. `mintedTagCount` could be lower than the number of tags with `status: TOKENIZED`.
- In v0.1.4 that mint is counted once.
- No type, field or enum value was added, renamed or removed.

### Query changes

No query changes needed.

## v0.1.3

- **Deployed to Graph Studio:** 2026-12-02
- **Published to The Graph Network:** 2026-12-02
- **Deployment ID:** `QmXrYCBYcn2gzJuHBVCHzjnE9De7FYVcmZD61hycDTgx4r`

### What changed

`Tag.status` has two values: `REGISTERED` and `TOKENIZED`.

- Renamed the `TagStatus` value `PENDING` to `REGISTERED`. A tag with no coin has `status: REGISTERED` and a null `coinAddress`.
- `TOKENIZED` is unchanged. A tag with a coin has `status: TOKENIZED` and `coinAddress` set.
- Removed the `TagStatus` values `MINTED` and `FAILED`. No tag in v0.1.0, v0.1.1 or v0.1.2 had either status.
- When the subgraph could not read a tag from the contract, v0.1.2 stored the status `UNKNOWN`, which is not a `TagStatus` value. v0.1.3 stores `REGISTERED`.

### Query changes

- Replace `PENDING` with `REGISTERED` in filters and in code that reads `Tag.status`.
- Remove `MINTED` and `FAILED` from filters. For example, `status_in: [TOKENIZED, MINTED]` becomes `status: TOKENIZED`.
- `PENDING`, `MINTED` and `FAILED` are not in this version's `TagStatus` enum. A query that names one of them does not validate against this version's schema.

## v0.1.2

- **Deployed to Graph Studio:** 2026-11-25
- **Published to The Graph Network:** 2026-12-01
- **Deployment ID:** `QmVzYYJzDsEt9oBTLirapZrkYX5HY6SZZNtQ2xP5wik5UF`

### What changed

The subgraph records the target-data fee next to the tagging fee. ETS charges a tagging fee for each new tag and a target-data fee for each input that carries target data. For operations, records, observations and sponsors, v0.1.1 recorded the tagging fee only.

Added:

- `TaggingRecordOperation.targetDataFeeWei` and `TaggingRecordOperation.totalFeeWei`. `totalFeeWei` is `taggingFeeWei` plus `targetDataFeeWei`.
- `TaggingRecord.targetDataFeeWei` and `TaggingRecord.totalFeeWei`, for the record's most recent operation.
- `TargetDataObservation.targetDataFeeWei`, `TargetDataObservation.feeSponsorUser` and `TargetDataObservation.taggingRecordOperation`: the fee paid for the observation, who paid it, and the operation it belongs to. `taggingRecordOperation` is null when the input changed no tagging record after the fee was charged: an append, remove or replace that changed nothing, or a replace whose only change was a removal.
- `User.totalTargetDataFeesSponsoredWei` and `User.totalProtocolFeesSponsoredWei`.
- `Channel.totalTargetDataFeesSponsoredWei` and `Channel.totalProtocolFeesSponsoredWei`.
- `Platform.totalTargetDataFeesSponsoredWei`.
- `ChannelApiRequest.targetDataFeeWei`.
- The entity `PendingTargetDataFee`. The subgraph uses it while indexing. It is not meant to be queried.

Changed meaning:

- `User.taggingRecordsFeeSponsored` and `Channel.taggingRecordsFeeSponsored` count operations whose tagging fee plus target-data fee is above zero. In v0.1.1 they counted operations with a tagging fee above zero.
- `TaggingRecord.feeSponsorUser` and `TaggingRecordOperation.feeSponsorUser` name the payer of both fees. On an operation that updates a record it is null when `totalFeeWei` is 0. On the operation that creates a record it is always set.
- `User.isSponsor` is true for an address that has paid a target-data fee, and `Platform.sponsorCount` counts that address. In v0.1.1 paying a target-data fee did not make an address a sponsor.
- `ChannelApiRequest.totalFeeWei` includes target-data fees, except for router-funded requests, where it is the router's quoted total, as in v0.1.1.
- `totalTaggingFeesSponsoredWei` on `User`, `Channel` and `Platform` is unchanged. It excludes target-data fees.

Nothing was renamed or removed.

### Query changes

No query changes needed. To show the full protocol fee of an operation or record, select `totalFeeWei` in place of `taggingFeeWei`.

## v0.1.1

- **Deployed to Graph Studio:** 2026-11-25
- **Published to The Graph Network:** Not recorded.
- **Deployment ID:** `QmWZBjHqVNTuvkGH4XQpmFr55qYwTGTtyPq45D42z3Eb1Z`

### What changed

A wallet that sends the tagging fee to a channel with its own transaction is recorded as the fee sponsor.

- When a transaction is sent to a channel with value attached and has a tagging fee above zero, `TaggingRecord.feeSponsorUser` and `TaggingRecordOperation.feeSponsorUser` name the sender. In v0.1.0 they named the channel.
- The sender's `User.taggingRecordsFeeSponsored` and `User.totalTaggingFeesSponsoredWei` count that fee. In v0.1.0 the channel's `User` and `Channel` totals counted it.
- In every other write through a channel the channel is the fee sponsor, as in v0.1.0. That includes a call that reaches the channel through another contract.
- A tagger who changes their own record by calling ETS directly is the fee sponsor of that operation's tagging fee, as in v0.1.0.
- `Platform` totals are unchanged.
- No type, field or enum value was added, renamed or removed.

### Query changes

No query changes needed.

## v0.1.0

- **Deployed to Graph Studio:** 2026-11-25
- **Published to The Graph Network:** Not recorded.
- **Deployment ID:** `QmRw5TzjdtWxAyK4QsfxFLwr5YoJS7iGyWHUpT65ogAGzs`

### What changed

The first version that indexes the ETS contracts deployed to Base Sepolia on 2026-11-25.

- v0.0.28 and earlier versions index the contracts that were deployed before that date. Their data is not in this version.
- This version names the channel as fee sponsor for every tagging fee paid in a write through a channel (changed in v0.1.1). A tagger who changes their own record by calling ETS directly is the fee sponsor of that operation's tagging fee.
- For operations, records, observations and sponsors, this version records the tagging fee without the target-data fee (changed in v0.1.2).
- This changelog does not list the schema differences between v0.0.28 and v0.1.0.

### Query changes

A query written for v0.0.28 or an earlier version needs to be checked against this version's schema.

## Earlier package history

The entries below predate the published-version entries above. They are kept as written.

## 2025-10-15

### Changed
- **MAJOR REFACTOR**: Complete TAG Coins architecture migration from CTAG NFTs (#543)
- Migrated all event handlers from `Transfer` (NFT mints) to `TagCreated` events
- Updated Tag entity to use composite IDs (`tagId-coinAddress`) instead of BigInt tokenIds
- Removed tag count tracking (sequential tagIds make this derivable)
- Simplified Channel tag statistics (removed Platform tag stats)
- Fixed Target entity to not access non-existent enrichment fields from contract
- Fixed TaggingRecord to use tuple values instead of struct getter methods
- Updated all contract ABI references to match TAG Coins architecture

### Removed
- Auction-related entities and mappings (ETSAuctionHouse.ts, Auction.ts)
- Relayer entities (migrated to Channel in contracts but kept naming for now)
- RelayerAdmin entity
- Owner entity and related tracking
- Platform tag stats tracking (redundant with sequential IDs)
- Transfer event handlers for tag minting
- 100+ obsolete contract ABI files from old architecture

### Added
- Channel.ts and ChannelAdmin.ts entities (Relayer → Channel renaming)
- ETSChannel.ts mapping for channel-specific events
- Graph Node integration to start-stack.sh (local development only)
- Graph Node log streaming with color-coded output
- Automatic subgraph deployment when starting local stack
- MIGRATION.md documenting the TAG Coins refactor

### Fixed
- Docker Compose volume mount issues (removed for local development)
- Contract interface mismatches (tuple access patterns)
- ensureTag signature (now accepts string compositeId instead of BigInt)
- Deployment block mapping for environment names

## 0.0.6

### Patch Changes

- [#508](https://github.com/ethereum-tag-service/ets/pull/508) [`f896c72`](https://github.com/ethereum-tag-service/ets/commit/f896c72eb60e3df072829a20f732fb1c0ed2bf0e) Thanks [@mhpaler](https://github.com/mhpaler)! - Update contracts to support cross-relayer tagging record editing. Update subgraph and sdk-core to align.

## 0.0.5

### Patch Changes

- [#473](https://github.com/ethereum-tag-service/ets/pull/473) [`dd527ea`](https://github.com/ethereum-tag-service/ets/commit/dd527ea061686107510492dcedf7ea2a2555a18c) Thanks [@mhpaler](https://github.com/mhpaler)! - Update typescript and viem.

## 0.0.4

### Patch Changes

- [#401](https://github.com/ethereum-tag-service/ets/pull/401) [`d544088`](https://github.com/ethereum-tag-service/ets/commit/d544088664ac78424d290ee417c85dd9bf205749) Thanks [@mhpaler](https://github.com/mhpaler)! - Support multi-chains for ETS testnet.

- [#396](https://github.com/ethereum-tag-service/ets/pull/396) [`b11d21e`](https://github.com/ethereum-tag-service/ets/commit/b11d21ea8ede9938442165da29550dfef405a658) Thanks [@mhpaler](https://github.com/mhpaler)! - @ethereum-tag-service/contracts: use hardhat chain instead of localhost for local development

  Replace localhost chain (id: 1337) with hardhat chain (id: 31337) in multiChainConfig
  to align with Hardhat's default chain ID and prevent network connection issues during
  local development. This ensures consistent chain ID usage across the application.

  @ethereum-tag-service/sdk-core fix: use local RPC for Hardhat development environment

  Update clientFactory to use local RPC URL for chain ID 31337 (Hardhat) instead of
  attempting to use Alchemy. This enables proper client initialization during local
  development while maintaining Alchemy RPC usage for testnet and mainnet environments.

  @ethereum-tag-service/subgraph feat(subgraph): upgrade and optimize subgraph implementation

  - Upgrade specVersion to 0.0.4 and enable nonFatalErrors
  - Improve address comparison using equals() instead of string conversion
  - Update docker compose syntax for newer versions
  - Add better error handling with GraphProtocol logging
  - Optimize zero address checks in Creator, Platform, and Relayer entities

- [#394](https://github.com/ethereum-tag-service/ets/pull/394) [`465ffe6`](https://github.com/ethereum-tag-service/ets/commit/465ffe6a5d99a469e770d5118e231eccf3faa86f) Thanks [@mhpaler](https://github.com/mhpaler)! - Modify subgraph deployment scripts to take target chain as an argument. See package.json for new scripts.

## 0.0.3

### Patch Changes

- [#370](https://github.com/ethereum-tag-service/ets/pull/370) [`4d2a9f2`](https://github.com/ethereum-tag-service/ets/commit/4d2a9f27ab59017b87294573ebc5f5f5a08d22f7) Thanks [@mhpaler](https://github.com/mhpaler)! - Added tagging record txnHash as field to the subgraph api.

## 0.0.2

### Patch Changes

- [#364](https://github.com/ethereum-tag-service/ets/pull/364) [`c85ab03`](https://github.com/ethereum-tag-service/ets/commit/c85ab033adbff506a27e0c747da01a0ac53e9f59) Thanks [@mhpaler](https://github.com/mhpaler)! - Add and configure and execute repository & package linting.

## 0.0.1

### Patch Changes

- ddefb50: Initial alpha-testnet release of sdk packages.
