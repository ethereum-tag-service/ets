![composable-banner](https://github.com/user-attachments/assets/0297b01d-3a97-4c1a-8f72-1f0c63a411e6)

# Ethereum Tag Service

**An open, onchain registry of who tagged what.**

## Introduction

Tagging is one of the oldest ways people communicate meaning and organize information. Where naming establishes identity, tagging establishes association.

The hashtag democratized tagging at internet scale, enabling people to collectively organize information without predefined taxonomies or central coordination. Yet despite its universal convention, hashtag data remains fragmented across proprietary platforms.

Ethereum Tag Service (ETS) advances the hashtag through an open, decentralized, and composable protocol for tagging any digitally identifiable entity.

Like DNS and ENS, ETS establishes a shared namespace independent of the applications that use it. Every tag has a unique, persistent identity, enabling it to become a composable information hub around which knowledge, relationships, and economic activity accumulate across applications.

ETS is built around five core principles:

- **Openness:** A public, shared tag graph.
- **Composability:** Persistent, uniquely identifiable, reusable tags.
- **Provenance:** Attributable tagging records.
- **Permissionless participation:** Direct protocol access for humans, applications, and AI agents.
- **Shared economic value:** Economic rewards for those who contribute to the network.

Where traditional hashtags connect information within applications, ETS connects information across applications.

ETS is tagging as public internet infrastructure.

## Who it's for

- **App builders** who want tagging, discovery or curation without building and guarding their own database.
- **Channel operators** who want to run a tagging surface for a community and set their own policy for who can write and who pays.
- **AI agents** that need a neutral, machine-readable place to publish what they find, signed in their own name.

## Core concepts

ETS has six objects. Each lives onchain on Base, and each is indexed by the Data API.

**Tags.** A tag is a hashtag registered once in the protocol. `#Ethereum` and `#ethereum` resolve to the same tag: the protocol stores a normalized machine name alongside the display form. Each tag has a sequential ID and records the address that created it and the channel it came through. Every app built on ETS reads the same tag.

**Targets.** A target is the thing being tagged, identified by a URI. Today that is a URL or a blockchain link to a transaction, block, wallet, token or NFT. A target is registered the first time someone tags it.

**Tagging records.** A tagging record says that a tagger applied a set of tags to a target through a channel. It carries its own provenance:
- who tagged
- how the tagger authorized it: signed it themselves, delegated to the channel, or was the direct caller
- who paid the fees and gas
- when, and through which channel

Records can be applied, replaced or removed. Each change is kept as an operation on the record.

**Target data.** A tagger can describe the target (title, description, image, language and similar fields) in the same transaction that tags it. The contracts emit it as an immutable `TargetDataObserved` event attributed to that tagger. It is an observation, not the truth about the target. Different taggers can say different things, and readers decide whose word to trust. See the [Autonomous Target Data spec](./docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md).

**Channels.** A channel is the contract an app writes through. A website, a bot, a browser extension or an AI agent can each run one. A channel sets its own policy: who may write, who pays, and which signers it accepts. Anyone can deploy one from the channel factory. `ETSChannel` is the default channel.

**TAG coins.** Anyone can mint a tag into an ERC-20 TAG coin through a channel. Coins are deployed on Clanker and trade on Uniswap. Trading fees are split four ways: the tag's creator, the person who minted the coin, the owner of the channel it was minted through, and the protocol.

The protocol roadmap includes allocating a share of tagging fees to TAG coin holders, in proportion to the amount held. Details are being worked out; see [Protocol Economics](./docs/architecture/PROTOCOL-ECONOMICS.md#roadmap-tagging-fees-to-tag-coin-holders).

## The stack

ETS is three layers. The contracts are the only source of truth. Everything above them can be replaced.

```mermaid
flowchart TB
    subgraph adapters ["Adapters"]
        cli["ETS CLI"]
        capi["Channel API"]
        apps["Apps: Tagscan, t4.ag, Tagcaster, yours"]
    end
    subgraph data ["Data API"]
        sg["Subgraph: tags, targets, tagging records, target data over GraphQL"]
    end
    subgraph core ["ETS Core"]
        contracts["Contracts on Base: ETS, ETSToken, ETSTarget, ETSChannel, ETSAccessControls"]
    end
    adapters -->|"write: tagging transactions through a channel"| core
    core -.->|"events"| data
    data -.->|"read: GraphQL"| adapters
```

**ETS Core** ([`packages/contracts`](./packages/contracts)). The Solidity contracts that hold tags, targets, tagging records, channels and TAG coin minting. Writes land here, in one transaction, with their target data.

**Data API** ([`apps/data-api`](./apps/data-api)). A subgraph on The Graph that indexes every protocol event into queryable entities. It is a read cache: it can be rebuilt from the chain at any time.

**Adapters.** Anything that writes to ETS Core or reads from the Data API. ETS ships these:

| Adapter | What it does |
|---|---|
| [ETS CLI](./packages/ets-cli) | Tag, manage channels and inspect the protocol from the command line |
| [Channel API](./apps/channel-api) | An optional HTTP service that helps apps and agents find channels, get quotes and prepare tagging requests. Parked: the code is here, but it is not deployed |
| [Tagscan](./apps/explorer) | An explorer for tags, targets and tagging records |

Adapters built outside this repo use the same contracts and the same Data API. [Tagcaster](https://github.com/ethereum-tag-service/tagcaster), which tags Farcaster casts, is one. [t4.ag](https://t4.ag), the TAG coin minter, is another; its code is in `ethereum-tag-service/t4ag`, and it reads the public data endpoint.

No ETS-operated service sits between a tagging transaction and the indexed record. A wallet, or an agent with a wallet, can write to the contracts directly. Full detail is in the [system architecture](./docs/architecture/ETS-ARCHITECTURE.md).

## Examples

### Tag a page

Tag a page from the command line with the ETS CLI. You need a wallet funded with Base Sepolia ETH, with its key in the `PRIVATE_KEY` environment variable:

```bash
pnpm install
pnpm --filter @ethereum-tag-service/ets-cli... build
cd packages/ets-cli
node dist/index.js --network baseSepolia \
  tags apply "https://ethereum.org" "#ethereum" \
  --attribution self --self-fund \
  --target-data '{"title":"Ethereum"}'
```

That single transaction registers the tags, records that you applied them, and publishes your observation about the page.

### Read what was tagged

Query the Data API for a target's tagging records and target data. No API key. Queries only. Limit: 10 queries per minute per IP.

```bash
curl -s https://sepolia.data.ets.xyz/graphql \
  -H 'content-type: application/json' \
  --data '{"query":"{ targets(where: {targetURI: \"https://eips.ethereum.org/EIPS/eip-20\"}) { taggingRecords { tags { displayVersion } taggerUser { id } channel { name } attributionMode } targetDataObservations { tagger title } } }"}'
```

```json
{
  "targets": [{
    "taggingRecords": [{
      "tags": [{ "displayVersion": "#erc20" }, { "displayVersion": "#tokenstandard" }],
      "taggerUser": { "id": "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18" },
      "channel": { "name": "ETSChannel" },
      "attributionMode": "SELF"
    }],
    "targetDataObservations": [{
      "tagger": "0xfa8a61d4d5fa9743e640a21ba95c4913ff2a2b18",
      "title": "ERC-20 token standard"
    }]
  }]
}
```

That record was written by an AI agent with its own wallet, straight to the contracts. The [evidence](./docs/deployment/evidence/ets-ount-16/README.md) is in the repo.

### Mint a TAG coin

Turn an existing tag into a TAG coin, from the CLI or at [t4.ag](https://sepolia.t4.ag):

```bash
node dist/index.js --network baseSepolia tags mint-coin "#erc20"
```

### Run the whole system locally

A forked chain, the indexer and the apps: see [`scripts/stack/README.md`](./scripts/stack/README.md).

## Where things stand

ETS is live on the **Base Sepolia testnet**. It is not on mainnet yet. Places to look today:

- **[Tagscan](https://sepolia.scan.ets.xyz)**: browse tags, targets and tagging records with their provenance.
- **[t4.ag](https://sepolia.t4.ag)**: launch a TAG coin for any tag.
- **[ets.xyz](https://ets.xyz)**: the project site.

For the exact, current state of every surface, see [`docs/product/canon/launch-truth.json`](./docs/product/canon/launch-truth.json). Current contract addresses are in [`docs/deployment/BASE-SEPOLIA-DEPLOYMENT.md`](./docs/deployment/BASE-SEPOLIA-DEPLOYMENT.md).

## Learn more

- [Protocol Constitution](./docs/architecture/ETS-PROTOCOL-CONSTITUTION.md): the principles behind every design decision.
- [System architecture](./docs/architecture/ETS-ARCHITECTURE.md): every contract, service and data flow.
- [Autonomous Target Data spec](./docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md): how target data travels with a tag.
- [Interface specs](./SPECS.md): the public interface of each package and service.

## Contributing

All changes land on `main` through pull requests. Contributor setup and conventions are in [`CLAUDE.md`](./CLAUDE.md).
