<!-- last-verified: 2026-11-24 -->
# TAG Coin Creation Flow

Sequence from a user creating a tag through user-initiated TAG coin minting
on Clanker. Every step is an onchain call made by the user's transaction; no
ETS-operated service watches for tags or deploys coins.

## Overview

1. **Tag creation**: ETS validates the tag string, assigns a sequential tag
   ID, records creator and channel, and emits `TagCreated`. No coin exists
   yet.
2. **Coin minting (user-initiated)**: Any user calls
   `ETSChannel.mintTagCoin(tagId)`, or `createAndMintTagCoin(tag)` to create
   and mint in one transaction. ETSToken calls the configured Clanker factory,
   stores the coin address, and emits `TagCoinMinted`, all in that same
   transaction.

The automatic, threshold-based `tag_promotion` model was decommissioned in
v0.4.0. The ETS Core Processor that once deployed coins asynchronously was
removed in `ets-ount.12`.

## Sequence Diagram

```mermaid
sequenceDiagram
    participant User as CLI / t4ag / Wallet
    participant Channel as ETSChannel
    participant ETS as ETS Core
    participant ETSToken as ETSToken
    participant Clanker as Clanker Factory
    participant Pool as Uniswap V4 Pool
    participant Graph as The Graph

    Note over User,ETSToken: 1. Tag creation
    User->>Channel: getOrCreateTagIds([tagString])
    Channel->>ETS: getOrCreateTagId(tagString, creator)
    ETS->>ETSToken: getOrCreateTagId(tagString, channel, creator)
    ETSToken->>ETSToken: Validate tag format<br/>Assign sequential tag ID (new tags only)
    ETSToken-->>Graph: emit TagCreated (no coin address)

    Note over User,Pool: 2. Coin minting (same transaction for every step below)
    User->>Channel: mintTagCoin(tagId) {value: optional dev-buy ETH}
    Channel->>ETS: mintTagCoin(tagId, minter)
    ETS->>ETSToken: mintTagCoin(tagId, channel, minter)
    ETSToken->>ETSToken: Revert if tag invalid or coin already set<br/>Revert if value > 0 and no dev-buy extension
    ETSToken->>Clanker: deployToken{value}(deploymentConfig)
    Clanker->>Pool: Create pool, optional dev-buy swap
    Clanker-->>Graph: emit TokenCreated
    Clanker-->>ETSToken: coinAddress
    ETSToken->>ETSToken: tag.coinAddress = coinAddress
    ETSToken-->>Graph: emit TagCoinMinted(tagId, coinAddress,<br/>minter, creator, mintChannel)

    Graph->>Graph: Tag status REGISTERED → TOKENIZED
    User->>Graph: Query tag + coin data
```

## Key Components

### Entry points

| Call | Who | Effect |
| ---- | --- | ------ |
| `ETSChannel.getOrCreateTagIds(tags)` | Any caller (CLI: `ets tags create "#tag"`) | Creates tags that do not exist; returns tag IDs |
| `ETSChannel.mintTagCoin(tagId)` | Any caller (CLI: `ets tags mint-coin "#tag"`) | Mints the coin for an existing tag |
| `ETSChannel.createAndMintTagCoin(tag)` | Any caller (t4ag minter, which also calls `mintTagCoin` for existing tags) | Creates the tag if needed and mints its coin in one transaction |
| `ETSToken.setTagCoinAddress(tagId, coin)` | Admin only | Deprecated emergency fallback; emits `TagCoinDeployed` |

`ETS.mintTagCoin` is callable only by channels, and `ETSToken.mintTagCoin`
only by ETS Core, so every mint is attributed to the channel it passed through.

### Contracts

- **ETSChannel**: user entry point; pausable; forwards `msg.value` for an optional Clanker dev-buy.
- **ETS Core**: channel-gated pass-through to ETSToken.
- **ETSToken**: validates the tag, deploys through the Clanker factory stored in its configuration, rejects a second mint for the same tag, and records the coin address.

### Indexing

- **ETSToken events**: `TagCreated` (status `REGISTERED`), `TagCoinMinted` and `TagCoinDeployed` (status `TOKENIZED`).
- **Clanker events**: `TokenCreated`.

## Three-Tier Tag Identifier System

1. **originalInput**: the user's exact input (e.g. `#BiTCOin`)
2. **displayVersion**: canonical display format (e.g. `#Bitcoin`)
3. **machineName**: normalized lowercase (e.g. `bitcoin`)

Only one tag exists per `machineName` regardless of capitalization.

## Related Files

- [packages/contracts/contracts/channels/ETSChannel.sol](../../../packages/contracts/contracts/channels/ETSChannel.sol) - `getOrCreateTagIds`, `mintTagCoin`, `createAndMintTagCoin`
- [packages/contracts/contracts/ETS.sol](../../../packages/contracts/contracts/ETS.sol) - channel-gated `mintTagCoin`
- [packages/contracts/contracts/ETSToken.sol](../../../packages/contracts/contracts/ETSToken.sol) - tag storage, Clanker deployment, `TagCoinMinted`
- [packages/ets-cli/src/commands/tags.ts](../../../packages/ets-cli/src/commands/tags.ts) - `tags create`, `tags mint-coin`
- t4.ag - public minter, in its own repo (github.com/ethereum-tag-service/t4ag)
- [apps/data-api/](../../../apps/data-api/) - subgraph

## See Also

- [02-tagging-record-creation.md](./02-tagging-record-creation.md) - tagging, which can create tags but never mints coins
- [Launch truth](../../product/canon/launch-truth.json) - `protocol_model.tag_coin_minting`
