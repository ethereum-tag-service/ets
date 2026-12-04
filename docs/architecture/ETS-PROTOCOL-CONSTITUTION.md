# ETS Protocol Constitution

A living document defining the core principles, concerns, and philosophical foundations of the Ethereum Tag Service protocol.

> **Usage**: Reference this document when evaluating architectural decisions, feature proposals, and tradeoffs. Ask: "Does this align with our constitutional principles?"
>
> **Current-state note**: This constitution defines stable protocol principles. For launch-sensitive implementation facts and public claim boundaries, see [docs/product/canon/launch-truth.json](../product/canon/launch-truth.json).

---

## Preamble

Tagging is work. For decades, that work has been performed by users and owned by platforms. The value created — the knowledge of who tagged what, when, and why — has been extracted, siloed, and monetized by gatekeepers.

ETS inverts this dynamic.

In ETS, participants do the work *and* own the output. Sponsorship — paying for the work — is flexible: taggers, channels, or any willing party can sponsor. Sponsors receive attribution and, when tags are minted into TAG coins, economic upside.

The tag graph data is open. Anyone can read it. Anyone can build on it. No API keys. No rate limits. No permission required.

**This is not extraction. Those who do the work, own the work.**

---

## The Protocol Primitives

ETS introduces and maintains two web3 primitives: the **Tag** and the **Tagging Record**.

Like foundational protocols before it:

| Protocol | Primitives | What it registers |
|----------|------------|-------------------|
| DNS | Name, Record | name → IP address, mail server, etc. |
| ENS | Name, Resolver Record | name → address, content hash, etc. |
| **ETS** | **Tag, Tagging Record** | **tag → target, with provenance** |

ETS is a **registry** — simple, decentralized, crypto-powered. It answers one question definitively: *Who tagged what, with what, when, and in what context?*

### What ETS Is

- **A registry**: Canonical storage for Tags and Tagging Records
- **A primitive**: Building block for applications, not an application itself
- **Unopinionated**: Doesn't dictate how tags should be used, what content is tagged, or which provenance posture a channel must choose
- **Permissionless**: Anyone can read; anyone can write directly or with sponsorship under explicit channel policy
- **Verifiable**: The chain is the source of truth for record existence, consent strength, and sponsor identity

### What ETS Is Not

- **Not an application**: Channels (like Tagcaster) are applications built *on* ETS
- **Not a tagging UI**: That's what Channels provide
- **Not prescriptive**: We don't define what tags mean or how they're displayed

### The Two Primitives

**1. The Tag**
A Tag is the humble hashtag, upgraded: permanent, ownable, composable. A unique string registered onchain. Once created, it exists forever — one canonical record, reusable across every application built on ETS. Tags can also be minted into ERC-20 TAG coins through protocol-supported flows.

> **Current implementation note**: The automatic `tag_promotion` model was decommissioned in v0.4.0. In the current Base Sepolia release, TAG coin minting is user-initiated through channel flows such as `mintTagCoin()` and `createAndMintTagCoin()`.

**2. The Tagging Record**
A Tagging Record is the act of applying tag(s) to a target. Like a DNS record binds a name to an address, a Tagging Record binds a Tag to a target — but with full provenance: who tagged, with what consent strength, who paid, when, and where. It captures:
- Who (tagger address)
- How (consent strength / attribution mode)
- What (target URI)
- With what (tag strings)
- When (block timestamp)
- Where (channel context)
- Sponsored by (who paid, and in which sponsor role)

The combination of these two primitives creates an open, composable knowledge graph.

### The Protocol Boundary

ETS has two sides: the protocol and the applications built on it. Nothing
ETS-operated sits between them.

```
┌─────────────────────────────────────────────────────────────────┐
│  APPLICATIONS AND ADAPTERS (offchain, optional)                 │
│                                                                 │
│  Examples: Tagcaster, t4ag, Tagscan, Channel API, ets-cli,      │
│  agents, future integrations                                    │
│  Responsibilities:                                              │
│  • Event detection (Farcaster, Twitter, APIs)                   │
│  • User identity resolution                                     │
│  • Batching strategy                                            │
│  • Composing target data before the tagger signs                │
│  • Transaction submission to their ETSChannel                   │
│  • Reading the graph and selecting among observations           │
│                                                                 │
│  Principle: ETS does not know or care how apps work             │
└─────────────────────────────────────────────────────────────────┘
                 │ tagging transactions        ▲ events, indexed
                 ▼                             │ deterministically
┌─────────────────────────────────────────────────────────────────┐
│  ETS PROTOCOL (Contracts)                                       │
│                                                                 │
│  The primitives: Tag, Tagging Record, Target                    │
│  • ETSChannel: relay pattern for apps to submit on behalf of    │
│    taggers                                                      │
│  • Target data travels in the tagging transaction and is        │
│    emitted as an immutable, attributed observation              │
│  • The canonical, permissionless, onchain registry              │
│                                                                 │
│  Principle: Immutable, verifiable, the source of truth          │
└─────────────────────────────────────────────────────────────────┘
```

| Side | Owns | Does Not Own |
|------|------|--------------|
| **Applications and adapters** | Batching, identity resolution, target-data composition, observation selection, UX | Protocol registry rules, protocol minting rules, the write or read path of any other participant |
| **Protocol** | Primitives, canonical registry, target-data observations and their provenance | Off-chain concerns, deciding which observation is true |

This separation ensures that application-level decisions don't pollute protocol-level infrastructure, and vice versa.

#### No Protocol Processors

The protocol must not depend on any ETS-operated offchain component. No
listener, queue, database, enrichment fetcher, relay, or privileged offchain
key may be required for a tagging record or its target data to reach the
public graph. A tagger who signs and submits a transaction directly, with
every ETS HTTP service offline, gets the same records and observations as
one who uses ETS-operated conveniences.

ETS people may run adapters. An adapter has no protocol role, and its
disappearance leaves the protocol's write and read paths fully working. The
normative boundary is in the
[Autonomous Target Data spec §12](AUTONOMOUS-TARGET-DATA-SPEC.md#12-adapters-not-processors).

### Why ERC-20, Not ERC-721

ENS uses ERC-721 (NFTs) to represent names. This makes sense: a name is unique, has one owner, and transfers atomically. One person owns `vitalik.eth`.

ETS uses ERC-20 (fungible tokens) to represent Tags. This is deliberate.

| Primitive | Nature | Token Model |
|-----------|--------|-------------|
| ENS Name | One-to-one (unique owner) | ERC-721 (NFT) |
| ETS Tag | Many-to-many (shared usage) | ERC-20 (fungible) |

Tags are fundamentally different from names:
- **Shared usage**: Thousands of people use `#ethereum` — no single owner
- **Value from volume**: A tag's significance comes from collective adoption
- **Divisible stakes**: Fractional ownership reflects proportional contribution
- **Currency-like behavior**: Tags flow, accumulate, and appreciate like money

This is the insight we surface on [ets.xyz](https://ets.xyz):

> **"Hashtags were always money. We didn't invent this. We just made it visible."**

When you tag content, you're not just organizing — you're participating in a micro-economy. Early and frequent usage of a tag that later achieves significance is now attributable and rewardable. The ERC-20 model makes this economic reality legible onchain.

---

## The Fundamental Shift

| Aspect | Current Model (Extractive) | ETS Model (Participatory) |
|--------|---------------------------|---------------------------|
| Who does the work? | Users (free labor) | Participants (taggers) |
| Who pays? | Publishers (infrastructure) | Sponsors (gas, flexible) |
| Who owns the data? | Publishers (walled garden) | Everyone (permissionless) |
| Who monetizes? | Publishers (ads, analytics) | Sponsors (TAG token upside) |
| What do taggers get? | Distribution + organization | Distribution + organization + attribution + economic upside |

---

## Core Principles

### Ownership & Governance

#### Participant Sovereignty

Those who do the work, own the work.

Sponsorship is the mechanism by which participants claim ownership. It is:
- **Flexible**: Taggers, channels, or any party can sponsor
- **Optional**: Channels may subsidize users; users may self-sponsor
- **Rewarded**: Sponsors receive attribution and economic upside when tags tokenize

```
Sponsorship Options:
├── Tagger sponsors     → pays gas, owns TAG upside directly
├── Channel sponsors    → subsidizes users, owns TAG upside
├── Protocol sponsors   → (future) treasury subsidies for public goods
└── Hybrid              → tagger pays partial, channel tops up
```

#### Progressive Decentralization

ETS moves toward greater decentralization over time:
- **Today**: Tag ownership is decentralized; channel operation is centralized
- **Tomorrow**: Relayer networks, distributed indexing, governance

Decentralization is a journey, not a launch requirement. Ship centralized, decentralize progressively.

---

### Core Value Proposition

#### Provenance Preservation

The foundational value proposition: **who tagged what, with what, where, when, and why**.

Every tagging record preserves:
- Tagger identity and consent strength
- Sponsor identity across gas, fee, and settlement roles
- Target (what was tagged)
- Tags applied
- Timestamp (block)
- Channel (where/context)

This is ETS's moat. Never compromise provenance for convenience.

#### Verifiability & Auditability

Anyone should be able to independently verify:
- A tag existed at a certain time
- Which consent model was used
- Who created/sponsored it
- Which participant paid gas, protocol fee, or settlement
- The complete tag graph

Without trusting ETS infrastructure. The chain is the source of truth.

---

## Provenance: Two Orthogonal Models

ETS distinguishes two separate protocol questions:

- **Who tagged?** This is the attribution or consent model.
- **Who paid?** This is the sponsorship or payment model.

Both are first-class protocol facts. Neither replaces the other.

This Constitution's `attribution` refers to the Channel API consent layer: `asserted`, `delegated`, `self`, and `implicit-self`. It is distinct from the sponsor spec's `attributionSource` field (`OBSERVED` or `CORRECTED`) in the [Sponsor Participant Implementation Spec](../plans/SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md). Both fields coexist on `TaggingRecordOperation`: one answers consent strength, the other answers whether sponsor attribution was observed directly from the triggering event or corrected later through the sovereignty path.

### Attribution Modes

| Mode | Meaning | What it requires | What ETS surfaces |
|------|---------|------------------|-------------------|
| `asserted` | The channel claims the tagger identity. | Channel-authorized request only; no tagger proof. | `attributionMode = asserted` on events, subgraph entities, API responses, and explorer views. |
| `delegated` | The tagger pre-authorized the channel. | Channel-authorized request plus the tagger's signed delegation. | `attributionMode = delegated` on events, subgraph entities, API responses, and explorer views. |
| `self` | The tagger signed this exact request. | Tagger request signature for the exact write. | `attributionMode = self` on events, subgraph entities, API responses, and explorer views. |
| `implicit-self` | The tagger called directly as `msg.sender`. | Direct wallet submission by the tagger. | `attributionMode = implicit-self` on events, subgraph entities, API responses, and explorer views. |

Strength order runs from weakest to strongest: `asserted < delegated < self == implicit-self`.

Channels declare which API-relayed attribution modes they accept. `implicit-self` remains the direct-user path. Operators choose their channel's provenance posture, such as `SELF_ONLY`, `CONSENT_REQUIRED`, or `ANY`; the protocol does not grade that choice. It records the choice so downstream consumers can evaluate it explicitly.

### Sponsor Roles And Path Matrix

ETS distinguishes three sponsor roles:

- **`gasSponsor`**: the top-level transaction sender that paid network gas
- **`feeSponsor`**: the address whose balance directly funded the ETS protocol tagging fee
- **`settlementPayer`**: the participant economically funding the request when that differs from the fee sponsor

The canonical role definitions, field names, and consumer guidance live in the [Sponsor Participant Implementation Spec](../plans/SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md). Consumer rollout and the `NEXT_PUBLIC_SPONSOR_UI_ENABLED` feature flag live in the [Sponsor Attribution Cutover Plan](../plans/SPONSOR-CUTOVER.md).

| Path | `gasSponsor` | `feeSponsor` | `settlementPayer` | `attributionSource` |
|------|--------------|--------------|-------------------|---------------------|
| Path A — router-funded | Whoever broadcasts the router transaction | channel | `payerIntent.payer` | `OBSERVED` |
| Path B — sponsored | Whoever broadcasts the valid signed envelope | channel | `null` | `OBSERVED` |
| Path C — implicit-self direct | tagger | channel | `null` | `OBSERVED` |
| Path E — `taggerModifyTags()` | tagger | tagger | `null` | `CORRECTED` |

> Path D (read-only capabilities / `quoteAuthorizedRequest`) is intentionally absent from this matrix — it does not move funds and has no settlement participants. See [`ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md`](../plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md) for the full path enumeration.

Sponsored execution remains permissionless on the broadcaster axis: any address holding a valid signed envelope may broadcast it. The trust object is the channel's signer authorization, not a privileged submitter address. ETS may operate a hosted submitter pool as a first-party convenience, but channel operators may also self-host their own backend architecture.

### Provenance Floor Rule

ETS preserves a minimum attribution strength once a record exists. A record's attribution strength may never be downgraded after creation. Any modification must use an attribution mode at least as strong as the record's stored `attributionMode`.

| Original mode | Allowed modification modes |
|---------------|----------------------------|
| `asserted` | `asserted`, `delegated`, `self`, `implicit-self` |
| `delegated` | `delegated`, `self`, `implicit-self` |
| `self` | `self`, `implicit-self` |
| `implicit-self` | `self`, `implicit-self` |

This is the Provenance Floor Rule: preserve or strengthen consent proof, never weaken it.

### Sovereignty And Client Choice

`taggerModifyTags()` on ETS Core remains the protocol-level escape hatch. It bypasses channel policy entirely. `TaggerSelfModified` continues to be emitted. The shipping sponsor model's `OBSERVED -> CORRECTED` correction pattern depends on this primitive, so the Channel API adds capabilities without reducing baseline tagger sovereignty.

The permissionless primitive is the onchain channel entry point, not a single hosted service. ETS ships two first-party clients in v1: the HTTP Channel API service and `ets-cli`. Channel operators may self-host their own backend architecture. A future first-party web UI is a v2 candidate, not a protocol dependency. Tagcaster and t4ag are operator backends built on ETS, not protocol-owned services.

---

### Economics

#### Aligned Incentives

Usage should be rewarded, not extracted:
- **For Taggers**: Popular tags → TOKEN upside
- **For Channels**: Reduce infrastructure costs, potential revenue share
- **For Sponsors**: Attribution + economic participation

The protocol succeeds when all participants benefit from its growth.

#### Gas Cost Reduction

Lower costs expand access. Strategies include:
- Batching multiple records per transaction
- Efficient contract design
- L2/rollup deployment options
- Sponsor subsidies for users

**Tension**: More provenance data = more gas. Balance carefully.

#### Protocol Sustainability

Long-term survival requires:
- Clear funding model (protocol fees, grants, treasury)
- Ongoing development resources
- Infrastructure cost coverage
- Governance for upgrades
- 100% transparent cost and revenue reporting

Open source is not free. Plan for sustainability — and show your work.

---

### Integration

#### Simple Integration

Complexity kills adoption. Channel integration should be:
- Minimal boilerplate
- Clear documentation
- Reference implementations
- Predictable costs

A developer should go from zero to tagging in under an hour.

#### Permissionless Integration

Anyone can deploy a Channel. No approval required. No API keys. No terms of service.

This is essential for:
- Decentralization legitimacy
- Innovation at the edges
- Censorship resistance

#### Ecosystem Composability

ETS is infrastructure, not a silo. Tags should interoperate with:
- ENS names
- Farcaster profiles
- Lens handles
- NFT metadata
- Any onchain identity

Build bridges, not walls.

---

### Operations

#### Sustainable Throughput

The protocol must handle increasing volume without degradation:
- Batch processing amortizes costs
- Burst capacity handles viral moments
- Backpressure mechanisms prevent data loss

Throughput enables network effects. Network effects create value.

#### Data Availability & Queryability

Tagged data must be *useful*. A knowledge graph no one can query is worthless.

Requirements:
- Performant subgraph/indexer
- Ergonomic APIs
- Cross-chain data availability (future)
- Historical data preservation

#### Graceful Degradation

When things fail — and they will — data shouldn't be lost:
- Queue operations during outages
- Retry failed transactions
- Preserve pending work across restarts
- Alert on anomalies

The current batching system (PENDING → FAILED_RETRY → PENDING) exemplifies this principle.

---

## Architectural Tensions

Some principles are in tension. Documenting these helps make tradeoff decisions:

| Tension | Principle A | Principle B | Resolution Strategy |
|---------|-------------|-------------|---------------------|
| **Data vs Cost** | Provenance Preservation | Gas Cost Reduction | Batch to amortize; prioritize essential fields |
| **Speed vs Decentralization** | Sustainable Throughput | Progressive Decentralization | Centralized relayers now; decentralize later |
| **Simplicity vs Flexibility** | Simple Integration | Permissionless Integration | Opinionated defaults; escape hatches for power users |
| **Openness vs Sustainability** | Permissionless Integration | Protocol Sustainability | Protocol fees on high-value operations |

When tensions arise, refer to the Preamble: **Does this serve participant sovereignty?**

---

## Decision Framework

When evaluating a proposal, ask:

1. **Primitive**: Does this belong in the protocol, or in an application layer?
2. **Sovereignty**: Does this increase or decrease participant ownership?
3. **Provenance**: Does this preserve or obscure consent strength and sponsor identity? "Who tagged?" may be `asserted`, `delegated`, `self`, or `implicit-self`; "who paid?" may involve `gasSponsor`, `feeSponsor`, and `settlementPayer`.
4. **Access**: Does this open or gate the data?
5. **Sustainability**: Can we maintain this long-term?
6. **Simplicity**: Is this the simplest solution that works?

If a proposal fails multiple checks, reject or redesign.

---

## Changelog

| Date | Change | Author |
|------|--------|--------|
| 2026-11-24 | Removed the required Layer 2 (ETS Infrastructure / Core Processor) layer; restated the protocol/application boundary and added the no-protocol-processor rule (`ets-ount`) | ETS Team |
| 2026-04-29 | Added provenance two-models section and sponsor/attribution framing; fixed launch-truth links | ETS Team |
| 2026-03-26 | Added current-state note and aligned TAG coin sections with user-initiated channel minting | ETS Team |
| 2025-01-31 | Reorganized principles into 5 groups: Ownership, Value Prop, Economics, Integration, Operations | ETS Team |
| 2025-01-31 | Added "Why ERC-20, Not ERC-721" subsection | ETS Team |
| 2025-01-31 | Added "The Protocol Primitives" section | ETS Team |
| 2025-01-31 | Initial constitution drafted | ETS Team |

---

## See Also

- [Launch Truth Manifest](../product/canon/launch-truth.json)
- [Project CLAUDE.md](../../CLAUDE.md)
- Tagcaster, an external app adapter: github.com/ethereum-tag-service/tagcaster
