<!-- last-verified: 2026-11-24 -->
# ETS Protocol Economics

How ETS prices its primitives, why, and where the knobs are. Read this alongside the [Constitution](./ETS-PROTOCOL-CONSTITUTION.md) — the Constitution defines what ETS values; this doc defines what ETS charges.

The Constitution's `Protocol Sustainability` principle gives the framing:

> *"Long-term survival requires [...] Protocol fees on high-value operations [...] Centralized relayers now; decentralize later."*

This doc is the operational follow-through on that principle.

## Three things ETS prices

| Primitive | Today | Future direction |
|---|---|---|
| **TAG registration** (`ETSToken.getOrCreateTagIds`) | Free (no protocol fee) | Likely stays free — registry primitive, sustainability covered by tagging-record fees |
| **TAG coin minting** (`ETSChannel.createAndMintTagCoin` → Clanker) | Clanker fees + gas, no ETS protocol fee | Possible ETS-side fee on minting once minting volume justifies it |
| **Tagging records** (`channel.applyTags(request, payload, auth)`) | **Per-tag protocol fee** in ETH, plus a flat per-input `targetDataFee` when the input carries target data, both charged to the channel | **The main economic surface** — covered below |

Tagging records are the high-value operation. They're what generates demand for the rest of the protocol (channels, coins, indexed activity). Charging the protocol fee here aligns with the Constitution's "Aligned Incentives — Usage should be rewarded, not extracted" — the fee tracks ETS's actual cost of providing the service, not an extractive rent.

## Tagging Fees

### Two cost components ETS bears per tagging record

| Component | Type | Today |
|---|---|---|
| **On-chain gas** to broadcast `applyTags(...)` | Variable per call | Paid by `ETS_CHANNEL_API_KEY` for sponsored API writes; by user wallet for direct CLI writes |
| **Operational overhead** (channel-api infra, RPC subscription, subgraph hosting, monitoring, capital lockup on submitter wallet) | Fixed monthly burn, amortized across calls | Paid by ETS as a whole, not currently passed through |

The current flat protocol fee (0.0001 ETH per tag, set on ETS Core at deploy time) doesn't track either component. It's a number that sounded reasonable at deploy and has no mechanical connection to actual cost. That's fine during bootstrap, but it's the gap this design addresses.

### Fee formula (Variant Y)

```
totalFeePerRecord = marginMult × ((estimatedGas × gasPrice) + flatOverheadWei)

where marginMult = 1 + (marginBps / 10_000)
```

- The gas term tracks variable cost — what ETS actually pays the chain to broadcast.
- `flatOverheadWei` is overhead recovery — what ETS pays per-record to exist as a service.
- One margin multiplier applies to the **sum** of both. This makes the fee structure a single "ETS charges its fully-loaded cost plus N%" framing, which is legible to channel operators and easy to tune.

Variant Y was chosen over the alternatives:

- **Variant X** (margin only on gas): hides margin inside whatever number admin picks for `flatOverheadWei`. Less transparent. Pickable if operational reasons later make differential pricing easier to manage.
- **Variant Z** (separate margins on each component): three knobs instead of two. Overkill until there's a concrete reason to subsidize one component while profiting on the other.

### The three knobs

| Storage slot | Who sets it | Cadence | Purpose |
|---|---|---|---|
| `gasAdjustedFeeWei` | Off-chain cron with admin key | ~hourly | `estimatedGas × gasPrice`. Tracks live network conditions. |
| `marginBps` | Admin manually | Quarterly or strategic | Gross-margin target. 0 bps = pure cost recovery. 5000 bps = 50% margin. Negative-effective via subsidy ceiling = bootstrap-growth posture. |
| `flatOverheadWei` | Admin manually | Quarterly | Per-record overhead recovery. Computed from actual operating-cost accounting. |

The contract reads all three on `validateAndConsume(...)` and charges:

```solidity
uint256 fee = ((gasAdjustedFeeWei + flatOverheadWei) * (10000 + marginBps)) / 10000;
```

Three storage slots, two SLOADs per quote, plus a multiplication. Negligible gas overhead vs today's single-slot read.

### Path B: oracle-fed, not per-call computed

We considered **Path A** (channel-api computes the fee live per `POST /quote`, binds it to the envelope signature, contract reads `envelope.protocolFeeWei`) and **Path B** (admin cron updates `gasAdjustedFeeWei` on a schedule; contract reads it like any other storage slot).

Path B was selected for v1:

- **Cost equivalence on Base L2.** With Base gas typically at 0.01-0.1 gwei, even a 10x precision difference between Path A and Path B amounts to fractions of a cent per call. Path A's per-call precision is a feature in search of a problem at L2 prices.
- **Simpler primitive.** Path B is "three settable slots, periodically updated." Path A requires changing how `validateAndConsume` reads its fee, expanding the envelope binding semantics, and a new attack surface to audit (channel-api operator's signature now governs both authorization AND pricing).
- **Constitutional fit.** The Constitution's "Centralized relayers now; decentralize later" explicitly frames operational pricing decisions as deferred-decentralization work. Path B keeps the fee a public, audit-able protocol slot. Path A makes it a per-call operator decision — a stronger trust footprint that's harder to walk back later.

If/when ETS has multiple external Channel API operators that want differentiated pricing models, Path A becomes the v2 evolution. For now, one ETS-run channel-api at modest volume, Path B is the right tier.

### Cron mechanics and subsidy ceiling

The cron is small operationally:

1. Wake every N seconds (start with N=3600 = hourly).
2. Read `eth_gasPrice` and `eth_feeHistory` from RPC.
3. Read `estimatedGas` (use a moving average from recent successful `applyTags` receipts; bootstrap with 200,000 for the first month).
4. Compute candidate `newFee = estimatedGas × gasPrice`.
5. If `newFee > subsidyCeilingWei` (a separate admin-set guard), skip the update and emit a metric. ETS deliberately absorbs the spike rather than passing punitive fees.
6. Otherwise call `ETS.setGasAdjustedFee(newFee)` via `ETS_DEPLOYER_KEY` (or a dedicated cron-only role — see Open Questions).

**Subsidy ceiling rationale**: in a true gas-price black swan (5+ gwei sustained on Base), the gas component of the fee can spike 100x normal. Passing that through to channels makes ETS look extractive precisely when channels are most fee-sensitive. The ceiling caps the upside and protects channel UX during exceptional events. ETS treats the temporary loss as the cost of "behaving like a reasonable utility."

### Operational cost accounting (TODO)

`flatOverheadWei` should derive from real numbers, not vibes. The first canonical value to commit to this doc requires:

| Cost line | Current month $$ | Notes |
|---|---|---|
| Fly.io channel-api hosting | TODO | Check Fly bill |
| Channel API Postgres | TODO | Operation ledger (`channel_api` schema) |
| Alchemy RPC (Base Sepolia + Base mainnet) | TODO | Current tier and usage |
| Graph Studio subgraph | TODO | If on paid tier |
| Monitoring (Grafana Cloud, ntfy, anything else) | TODO | |
| ETS_CHANNEL_API_KEY capital lockup | TODO | Float size × opportunity-cost rate (~5% annualized) |
| Engineering + ops time amortization | TODO | Loaded hourly rate × monthly hours / monthly tx volume — explicit "founder time" recovery |
| **Total monthly burn** | TODO | |
| Expected monthly tx volume (Tagcaster + others) | TODO | |
| Buffer multiplier | 1.5× | First year — buffer for growth lag and capacity headroom |
| `flatOverheadWei` = burn / volume × buffer | TODO | |

This table should be filled in before the first non-placeholder value of `flatOverheadWei` ships to production. Refresh quarterly.

## Target Data: Calldata and Event Costs

Target metadata travels inside the tagging transaction (see the [Autonomous Target Data spec](./AUTONOMOUS-TARGET-DATA-SPEC.md)). Its whole cost is gas on that transaction: calldata for the bytes, plus the `TargetDataObserved` log that carries them raw. Nothing is written to contract storage.

### Who pays

| Cost | Paid by | Notes |
|---|---|---|
| Calldata and log gas for target data | Whoever pays gas for the tagging transaction (`gasSponsor`): the tagger on direct calls, the Channel API submitter on sponsored writes, the broadcaster on router-funded writes | Scales with payload bytes |
| Base L1 data fee for the same calldata | Same `gasSponsor` | Charged by Base on top of L2 gas; not included in the figures below |
| ETS protocol tagging fee | Channel, as today | Per new tag. Target data does not change it |
| ETS protocol target-data fee (`targetDataFee`) | Channel, from the same balance and quote as the tagging fee | Once per input with a non-empty envelope, for every action (APPLY, no-op APPEND, REPLACE, REMOVE). Accrues to the platform treasury |
| Indexing the observation | Carried by the subgraph indexer | Work per observation is bounded by the 2,048-byte cap |

### Target-data fee

`ETS.targetDataFee` is a flat per-observation protocol fee in wei, set by admin (`setTargetDataFee`, event `TargetDataFeeSet`) and deployed at 0.0001 ETH on every network. ETS Core charges it once per raw input whose envelope is non-empty, whatever the action does to the record, so the fee follows emission ([spec §8](./AUTONOMOUS-TARGET-DATA-SPEC.md#8-action-behavior-apply--append--replace--remove)). An input owes `newTagCount × taggingFee + targetDataFee` and `msg.value` must match exactly; an empty envelope owes only the tagging fee. Precomputed-ID entry points carry no envelope and never pay it. The fee accrues to the platform treasury next to the tagging fee and is logged separately (`TargetDataFeeAccrued(treasury, channel, tagger, amount)`), so the subgraph reports it as `Platform.targetDataFeesRevenueEth`. Because it is part of the quoted protocol fee, it counts against `maxTotalFeeWei` and the channel's policy spend cap, which therefore bounds observations as well as tags.

### Measured cost (ets-ount.5)

Measured on local Hardhat at `ets-ount.5` (commit `825f8cb7`, recorded in its PR), before the `.6`–`.12` changes landed: SELF requests through `ETSChannel`, each input creating a fresh Target, Tag, and Tagging Record. The gas values below come from that measurement, not from a pinned test value. `packages/contracts/test/TargetDataObservations.test.ts` asserts only the 7,000,000 and 8,000,000 budgets; it logs the per-observation increment without asserting the 75,000 budget. `ets-ount.13` re-measures all three on the final contracts. None of these are consensus rules.

| Scenario | Target-data bytes | Gas used | ADR-002 budget |
|---|---:|---:|---:|
| 10 records, 512-byte observation each | 5,120 | 5,639,853 | ≤ 7,000,000 |
| 10 records, largest legal payload (8 × 2,048 bytes + 2 empty) | 16,384 | 5,940,004 | ≤ 8,000,000 |
| Incremental cost of one 2,048-byte observation vs an empty envelope | 2,048 | 46,950 | ≤ 75,000 |

These figures predate `targetDataFee`. Since `ets-yxy3`, the 75,000 budget is measured with the fee set to 0, and collecting the fee has its own ADR-002 gate of ≤ 25,000 gas per fee-paying input; the worst case, a no-op APPEND with one input, measures 20,360 ([ADR-002 revision](./ADR-002-AUTONOMOUS-TARGET-METADATA.md#current-path-baseline-and-provisional-budgets)).

The incremental figure works out to about 23 gas per target-data byte. The record, tag, and target writes dominate a tagging transaction: a fresh record costs several hundred thousand gas, and a maximum-size observation adds 46,950. For comparison, the pre-cutover contracts measured 5,864,594 gas for 10 fresh records with no metadata at all (ADR-002 baseline).

The hard caps (10 inputs, 2,048 bytes per input, 16,384 bytes per transaction) bound the worst case any channel can be asked to sponsor in one transaction.

### What this replaced

Before `ets-ount`, ETS fetched metadata after the fact and wrote it in a second `enrichTarget` transaction from processor wallets it funded. That gas, plus the processor's hosting, queue database, checkpoint store, and RPC polling, was an operating cost ETS carried for every target and never passed through. It is gone. Target data now costs only what its producer chooses to include plus the flat `targetDataFee`, paid in the same transaction that makes the claim, and an empty envelope costs no target-data gas or fee.

### Trust, not just cost

Paying for an observation does not make it true. Every observation is an attributed assertion by its producer; conflicting observations coexist and consumers choose among them by provenance. Fees (including the per-observation `targetDataFee`) and gas are the only spam control inside the caps ([spec §14.4](./AUTONOMOUS-TARGET-DATA-SPEC.md#144-griefing-via-oversized-or-malformed-target-data)), and attribution above `ASSERTED` depends on honest platform admin and beacon keys ([spec §14.2](./AUTONOMOUS-TARGET-DATA-SPEC.md#142-provenance-forgery)).

## Worked examples

Baseline parameters (placeholders pending the cost-accounting table above):

| Variable | Placeholder value | Source |
|---|---|---|
| Base L2 gas price (normal) | 0.05 gwei | Post-Dencun typical range |
| Base L2 gas price (spike) | 1 gwei | Big-mint / airdrop conditions |
| ETH price | $4,000 | Round number for $-conversion |
| `gasAdjustedFeeWei` (cron, normal day) | `250,000 × 0.05 gwei = 0.0000125 ETH` | Uses 250k as representative gas estimate |
| `flatOverheadWei` | 0.0001 ETH (~$0.40) | **PLACEHOLDER** pending real operational accounting |
| `marginBps` | 5,000 (50% margin) | Strategic target — adjust per phase |

Gas-unit estimates per `applyTags(...)` call (illustrative placeholders; measured SELF-path figures, which run higher for fresh records, are in [Target Data: Calldata and Event Costs](#target-data-calldata-and-event-costs)):

- Base call (policy validate + target resolve + 1 record write): ~150,000 gas
- Each new TAG registration triggered: +50,000 gas

### Scenario 1 — Tagging record with 3 tags, ALL new to ETS

Gas consumed: `150,000 + (3 × 50,000) = 300,000`. Gas cost at normal price: `300,000 × 0.05 gwei = 0.000015 ETH ≈ $0.06`.

**Fee charged (Variant Y, normal day):**

```
gasAdjustedFeeWei + flatOverheadWei  = 0.0000125 + 0.0001 = 0.0001125 ETH
× (1 + 5000/10000)                   = × 1.5
                                     = 0.00016875 ETH
                                     ≈ $0.675
```

| | Cost / charge |
|---|---|
| ETS actual gas cost | $0.06 |
| Channel pays (protocol fee) | $0.675 |
| ETS net per record | **+$0.615** (almost entirely flat overhead recovery + margin) |

### Scenario 2 — Tagging record with 3 tags, 1 new + 2 existing

Gas consumed: `150,000 + (1 × 50,000) = 200,000`. Gas cost: `200,000 × 0.05 gwei = 0.00001 ETH ≈ $0.04`.

**Fee charged**: same `0.00016875 ETH ≈ $0.675` (Path B doesn't differentiate per call).

| | Cost / charge |
|---|---|
| ETS actual gas cost | $0.04 |
| Channel pays | $0.675 |
| ETS net per record | **+$0.635** |

### What the scenarios show

1. **Gas is rounding-error on Base L2.** Both scenarios charge identically and ETS's spread is ~$0.60 per record either way. The `flatOverheadWei + margin` does ~95% of the revenue work; gas tracking is insurance against spikes, not a meaningful steady-state lever.

2. **The fee structure is honest.** Channel operators can read `gasAdjustedFeeWei`, `flatOverheadWei`, and `marginBps` directly from the contract and reconstruct exactly why they're paying what they're paying. No hidden margin baked into a single opaque number.

3. **Spike behavior is bounded.** Under a sustained 1 gwei spike (20× normal), Path B is stale for up to one cron cycle (~1h) before catching up. Worst case: ETS subsidizes ~1h of API traffic. If the spike sustains, the cron's `setGasAdjustedFee(...)` update brings the fee in line. If the spike exceeds the `subsidyCeilingWei` guard, ETS deliberately stays subsidized rather than gouging during a market event.

## Migration path from today's flat fee

Today: `ETS.taggingFee = 0.0001 ETH` per tag. Single slot. Per-tag, not per-record. Set once at deploy.

The migration:

1. **Add three new slots** to `ETS` (or the policy plugin — see Open Questions on contract surface): `gasAdjustedFeeWei`, `marginBps`, `flatOverheadWei`. Keep `taggingFee` as a back-compat fallback for one release.
2. **Add a feature flag** (`useDynamicFee`) that gates whether `validateAndConsume(...)` reads the new three-slot formula or the old `taggingFee`. Default off until cron is operating and the numbers have been calibrated.
3. **Operate the cron in shadow mode**: it updates `gasAdjustedFeeWei` per the cadence but the fee charged still comes from `taggingFee`. Lets us observe whether the cron's outputs are sane before flipping the feature flag.
4. **Flip the flag** once shadow has run for a meaningful window (e.g., 30 days covering at least one gas-price excursion).
5. **Remove the old `taggingFee` slot** in a later cleanup release.

This is a UUPS-upgrade flow with rollback at every step. No big-bang migration.

## Where this fee lives in the contract surface

Currently `ETS.taggingFee()` lives on ETS Core. The three new slots could live there or on `ChannelApiPolicyPlugin` (which is per-channel). Open question — see below.

The argument for keeping it on ETS Core: tagging fees are a protocol-wide economic policy, not a per-channel one. Operators set the policy plugin's per-channel knobs (signers, attribution modes, etc.) but the cost-of-goods recovery is ETS's business decision, not the channel's.

The argument for putting it on ChannelApiPolicyPlugin: allows future per-channel fee experiments (premium channels, subsidized channels, etc.) without protocol-level changes. Aligns with the "channels are product surfaces" framing in the Constitution.

Both surfaces have legitimate cases. Prototype on ETS Core to start; revisit if/when per-channel fee differentiation becomes a real product question.

## Roadmap: tagging fees to TAG coin holders

**Status:** direction set, design open. Nothing is implemented.

**Today:** ETS Core accrues every tagging fee and target-data fee to the platform treasury (`_processProtocolFees` in `ETS.sol`). TAG coin holders receive no protocol fees. TAG coin trading fees are a separate stream, paid out through Clanker's LP locker to the tag's creator, the minter, the channel owner and the protocol.

**Direction:** allocate a share of tagging fees to TAG coin holders, in proportion to the amount held. This ties protocol usage to TAG coins, in line with the Constitution's "Aligned Incentives: usage should be rewarded, not extracted."

**Prior sketch:** a comment in `_processProtocolFees` (Phase 2, GitHub issue #558.2) describes a different mechanism: use each tag's fee to buy that tag's coin, then split the purchased coins 40% to the tagger as cashback, 40% burned, 20% to the treasury. The holder allocation either replaces this sketch or combines with it; that choice is part of the design.

**Design questions:**

1. **Scope.** Do fees from tagging with `#x` go only to holders of `#x`'s coin, or are fees pooled across all TAG coins?
2. **Share.** What fraction of tagging fees goes to holders, and does it come out of the treasury's share?
3. **Fee types.** Is the target-data fee included, or only the per-tag tagging fee?
4. **Accounting.** ERC-20 balances change with every trade. Pro-rata distribution needs snapshots, checkpointed balances, or an escrow/staking contract. Coins held in the Uniswap pool and in the Clanker LP locker need a rule.
5. **Delivery.** Push to holders, or accrue and let holders claim? Paid in ETH, or by buying the coin (as in the prior sketch)?
6. **Tags without a coin.** Where does their share go until a coin is minted?
7. **Contract surface.** Fee routing lives in ETS Core. Any change is a UUPS upgrade of `ETS.sol`, plus subgraph entities for the new accruals.

## Open questions

1. **Cron-only admin role.** Today `ETS_DEPLOYER_KEY` has `DEFAULT_ADMIN_ROLE`. Cron updates of `gasAdjustedFeeWei` shouldn't require the full admin key — that's overprivileged for a routine operation. Add a dedicated `FEE_ORACLE_ROLE` granted to a separate cron-only key, scoped only to `setGasAdjustedFee(...)`. Reduces blast radius if the cron key leaks.

2. **Subsidy ceiling value.** What's the right `subsidyCeilingWei` for Base L2? Probably "10x the median fee over the past 30 days" — a Schelling point operators can predict. Needs data.

3. **Cron infrastructure.** Lives in channel-api's process? Separate ECS task? Cloudflare Worker on a schedule? Each has tradeoffs around reliability, key custody, and ops surface.

4. **Per-channel fee surface.** ETS Core vs ChannelApiPolicyPlugin (see "Where this fee lives" above).

5. **Per-tag vs per-record.** Today's fee is per-tag (the smoke showed 2 tags = 0.0002 ETH). The new formula expresses everything per-record. Should the multiplication by tag-count stay (and the formula becomes `fee × tagCount`), or shift to a flat per-record charge (cheaper for high-tag-count records, more expensive for single-tag records)? Per-record is simpler and lower friction; per-tag better matches the gas cost of more-tags-per-record. Probably keep per-tag for now to match existing channel-operator mental models.

6. **TAG-coin minting fees.** Out of scope for v1 of this doc; revisit once TAG-coin minting volume justifies its own pricing surface.

7. **Tagging fees to TAG coin holders.** See [Roadmap: tagging fees to TAG coin holders](#roadmap-tagging-fees-to-tag-coin-holders).

## Cross-references

- [ETS-PROTOCOL-CONSTITUTION.md](./ETS-PROTOCOL-CONSTITUTION.md) — Economics principles (Aligned Incentives, Gas Cost Reduction, Protocol Sustainability)
- [ETS-ARCHITECTURE.md](./ETS-ARCHITECTURE.md) — System container diagram; shows where channel-api submitter and the policy plugin sit
- [apps/channel-api/SPEC.md](../../apps/channel-api/SPEC.md) — Channel API surface and the trust model for sponsored mode
- [packages/contracts/CLAUDE.md](../../packages/contracts/CLAUDE.md) — UUPS upgrade workflow (for adding the three new fee slots)

## Changed By

Update this doc when:
- A new economic primitive is introduced (a new fee surface, a new payment mode, a new pricing axis)
- One of the three knobs (`gasAdjustedFeeWei`, `marginBps`, `flatOverheadWei`) changes meaning or computation
- The cron cadence, subsidy ceiling rule, or fee-oracle role changes
- A new variant (X, Z, or something else) replaces Variant Y
- Operational cost-accounting numbers are refreshed (the TODO table above)
