# Channel Model

<!-- last-reviewed: 2026-05-16 -->

The mental model for how ETS channels work — the actors, the gates, and the four ways a tagger may be identified.

This is conceptual. It explains *what the protocol does and why*, not *how to call it*. For the call-level reference, see [`packages/contracts/contracts/channels/PLUGINS.md`](../../packages/contracts/contracts/channels/PLUGINS.md). For the philosophical foundation, see [`docs/architecture/ETS-PROTOCOL-CONSTITUTION.md`](../architecture/ETS-PROTOCOL-CONSTITUTION.md).

> **Status**: draft. Captures the model as of 2026-05-16. Two areas were verified directly against `ETSChannel.sol::_resolveAttributionMode` during the original draft; the rest is conceptual framing. Push back if anything reads wrong.

---

## Why this doc exists

The channel system has more layers than the CLI surface reveals at first glance. Channels are not just "addresses you submit tags to" — they're owned product surfaces with composable policy. Once you understand the actors and the two-layer gating, the rest of the API surface (`channel policy`, `channel access`, `channel fund`, etc.) reads cleanly.

The protocol's complexity is intentional. The complexity *of using it* is not — that's documentation debt. This doc is the start of paying it down.

---

## The four actors

Every tagging action involves four roles. They may collapse onto the same address (commonly: submitter = tagger) or stay distinct (delegated, asserted).

| Role | Who | What they do |
|------|-----|--------------|
| **Submitter** | The address that signs and broadcasts the transaction (`msg.sender`) | Initiates the call. Pays gas (in direct mode) or is the broadcaster on behalf of a sponsor. |
| **Tagger** | The address recorded on-chain as having performed the tagging | The *protagonist* of the record. Appears in the canonical `<tagger> tagged <target>` ledger line. May or may not equal the submitter. |
| **Channel** | A contract instance with an owner + composable plugins | The venue and the rulemaker. Validates submissions against its policy before forwarding to ETS Core. Each channel is owned by exactly one address; the owner configures the channel's plugins. |
| **ETS Core** | The protocol-level recorder (`ETSCore` contract) | The canonical ledger. Writes what the channel tells it to write. Doesn't second-guess attribution — that's the channel's job. |

The trust model: **ETS Core trusts the channel.** The channel is responsible for validating the submitter's claim about who the tagger is. A buggy or compromised channel would be able to record incorrect attributions — but it would do so visibly, with its own address on the record, traceable through events.

---

## The village analogy

Think of ETS as a public town square where people stick labels (tags) onto things (targets).

- The square is the **protocol** itself.
- Inside the square are **neighborhoods** (channels), each owned by someone.
- Each neighborhood has a **bouncer at the gate** deciding who can come in.
- Inside the neighborhood, there are rules about **how you may identify yourself or others** before sticking your label on something.
- At the center of the square sits the **town clerk** (ETS Core), who maintains the canonical ledger. Every recorded tag passes through them, in the form: *"`<tagger>` tagged `<target>` with `<tag>` in `<channel>`."*

Two completely separate concerns:

1. **The bouncer** — *Who is allowed in?*
2. **The naming rules** — *Once inside, what claims about who-is-the-tagger will the channel accept and forward to the town clerk?*

These are different concerns governed by different plugins running at different points in the lifecycle. Mixing them up was the source of confusion in early operator sessions — this doc keeps them separate by design.

---

## Two layers of channel control

A channel exerts two kinds of control over what gets recorded:

### Layer 1: Access gating (the bouncer)

**Plugin**: `TaggerGatePlugin` (a default `IAccessGatePlugin`)

**Runs in**: Phase 1 of the tagging lifecycle (`staticcall canTag()`)

**Question it answers**: *Is this submitter address allowed to submit at all?*

**Modes**:
- `ALLOWLIST` — only listed addresses may submit. Empty list = wide open by default.
- `BLOCKLIST` — anyone may submit *except* listed addresses.

**Owner-gated**: only the channel owner may change mode or update the list.

**Failure**: `AccessGateDenied(plugin, tagger)` revert. The submission never reaches the attribution-mode check.

**Other access gates** are pluggable — a channel may install additional access plugins (rate limiters, content filters), each with their own `canTag()` that must all return true.

### Layer 2: Attribution modes (the naming rules)

**Plugin**: `ChannelApiPolicyPlugin`

**Runs in**: After Phase 1, as part of the channel's request validation before it forwards to ETS Core.

**Question it answers**: *The submitter is claiming that `<tagger>` is the one who tagged. Is the form of that claim acceptable on this channel?*

Four modes are defined; channels can enable any subset (except implicit-self, see below).

These two layers compose: a submitter is denied if either fails. The bouncer turns them away (access gate revert), OR the naming rules reject their claim (attribution-mode revert).

---

## The four attribution modes

The mode is determined by **what evidence the request carries**, not by a separate flag. The channel inspects the request and computes which mode applies, then checks that the mode is enabled by its policy.

| Mode | What the request carries | Who's recorded as the tagger | Channel-side check |
|------|--------------------------|------------------------------|---------------------|
| **implicit-self** | Nothing extra (no `requestSignature` field) | The submitter | None — implicit-self is the protocol floor |
| **self** | `requestSignature` signed by the tagger themselves | The submitter (= tagger) | Recovered signer must equal `request.tagger`; channel must have `self: true` |
| **delegated** | `requestSignature` by an authorized signer **and** a delegation envelope signed by the tagger | The tagger (≠ submitter) | Recovered signer must be on the channel's Authorized Signers allowlist; delegation envelope must verify against `request.tagger`; channel must have `delegated: true` |
| **asserted** | `requestSignature` by an authorized signer (no delegation envelope) | The tagger (≠ submitter) | Recovered signer must be on the channel's Authorized Signers allowlist; channel must have `asserted: true` |

The Authorized Signers allowlist is **shared** between `delegated` and `asserted`. The channel owner maintains it via `ets channel policy add-signer` / `remove-signer`. The difference between the two modes is only the presence of the tagger's signature in a delegation envelope.

### When each mode applies (operator's perspective)

- **implicit-self** — the default for any walk-up submitter. No extra ceremony.
- **self** — when a channel wants stronger attestation than "this EVM tx happened": a tagger's signature over a structured request payload (with deadline, clientRequestId, etc.) for audit/replay-resistance.
- **delegated** — relayed submission where the tagger has signed an envelope authorizing a specific relay to broadcast for them. The tagger doesn't need ETH or gas; the relay does.
- **asserted** — the channel itself (via a trusted operator on its Authorized Signers list) records a tag *on behalf of* a tagger who has not signed anything. **Origin use case**: Tagcaster relays tagging records on behalf of Farcaster users who never directly interact with ETS contracts. The user is recorded as the tagger; the Tagcaster relay is the submitter and the asserter.

---

## Why implicit-self is the floor

Implicit-self is **not toggleable**. A channel can disable `self`, `delegated`, and `asserted`, but implicit-self is always available to any submitter who passes the bouncer.

The protocol-level rationale: every recorded tagging action must have a known actor. Something must be the `<tagger>`. The only entity guaranteed to exist at the moment of submission is the submitter (`msg.sender`). The protocol guarantees that they can always claim themselves as the tagger.

Concretely: a channel could (mistakenly or maliciously) disable all explicit attribution modes. Even then, a permitted submitter can still tag — they're recorded as having tagged themselves. The protocol preserves their right to self-expression.

**What implicit-self does NOT bypass**:
- The bouncer (TaggerGatePlugin Phase 1 gate) — if your address isn't allowed in, you never reach the attribution-mode check
- Rate limits, tag/target filters, fee requirements, pause state
- Any other Phase 1 access gates the channel has installed

The "implicit-self bypass" framing some early sessions used was misleading. Implicit-self only "bypasses" the *channel's attribution policy* in the narrow sense that it's the always-allowed default — it does not bypass any of the channel's other gates.

---

## The full plugin lifecycle

Every tagging action runs through a six-phase lifecycle inside the channel before reaching ETS Core. See [PLUGINS.md](../../packages/contracts/contracts/channels/PLUGINS.md) for the canonical lifecycle reference. Quick summary:

```
Phase 1 — Pre-Hooks
  Access gates (staticcall canTag → revert on false)   ← TaggerGatePlugin
  Before plugins (call beforeAction → revert propagates)

Phase 2 — Fee computation                              ← ChannelFeePlugin
Phase 3 — Balance validation
Phase 4 — ETS Core execution                           ← attribution-mode resolution
Phase 5 — Plugin fee distribution
Phase 6 — After hooks (try/catch)
```

Attribution mode resolution happens in Phase 4, inside the channel's call to `_resolveAttributionMode` (`ETSChannel.sol`). This is the point where the channel inspects the request, verifies signatures against the Authorized Signers list, and chooses the applicable mode. The chosen mode must be enabled in the channel's `ChannelApiPolicyPlugin` policy or the call reverts.

---

## What this looks like in the CLI today

Operators primarily interact with channels via the CLI (`ets channel ...`). The CLI surface is uneven — it covers some plugins fully and others not at all. Honest map:

| Concern | Plugin | CLI commands today |
|---------|--------|---------------------|
| Submitter allowlist/blocklist (the bouncer) | `TaggerGatePlugin` | ❌ None — operators must use `cast send` directly |
| API kill switch | `ChannelApiPolicyPlugin` | ✅ `ets channel policy set-api-enabled` |
| Funding modes (direct/sponsored/router) | `ChannelApiPolicyPlugin` | ✅ `ets channel policy set-funding-mode` |
| Attribution modes (self/delegated/asserted) | `ChannelApiPolicyPlugin` | ✅ `ets channel policy set-attribution-mode` |
| Authorized signers (for delegated + asserted) | `ChannelApiPolicyPlugin` | ✅ `ets channel policy add-signer` / `remove-signer` |
| Router submitters (for router mode) | `ChannelApiPolicyPlugin` | ✅ `ets channel policy add-router-submitter` / `remove` / `disable` |
| Risk caps, request size limits | `ChannelApiPolicyPlugin` | ❌ None — `cast send` required |
| Channel fees | `ChannelFeePlugin` | ❌ None |
| Rate limiting | `RateLimiterPlugin` | ⚠ Plugin exists in source; not deployed |
| Tag content filter | `TagFilterPlugin` | ⚠ Plugin exists in source; not deployed |
| Target URL filter | `TargetFilterPlugin` | ⚠ Plugin exists in source; not deployed |
| Funding the channel with ETH | (any sponsored channel) | ✅ `ets channel fund <name> <amount>` |
| Inspect current policy | `ChannelApiPolicyPlugin` | ✅ `ets channel policy info` |
| Inspect access gate state | `TaggerGatePlugin` | ❌ Not in `channel info` output today |

Closing the gaps in this table is tracked in beads (see related reading).

---

## Common operator scenarios

A quick taxonomy of channel configurations and what they require. (For runnable smoke tests, see the upcoming operator runbook — separate bead.)

| Goal | Configuration |
|------|--------------|
| Open public channel; channel pays | `sponsored: true` + channel funded; access gate ALLOWLIST mode with empty list |
| Channel is just a label; taggers pay their own gas | `direct: true`, `sponsored: false`, `router: false` |
| Strict private channel (only specific addresses can submit) | TaggerGatePlugin ALLOWLIST mode + explicit list |
| Curated channel (most allowed, ban specific addresses) | TaggerGatePlugin BLOCKLIST mode + the banned addresses |
| Relayed submissions where the user signs but doesn't broadcast | `delegated: true` + the relay's address on Authorized Signers list + delegation envelope flow |
| Channel records actions on behalf of users who never signed anything (Tagcaster model) | `asserted: true` + the relay's address on Authorized Signers list |
| USDC settlement via bonded router | `router: true` + router submitters allowlisted + `ChannelApiSettlementRouter` flow |
| Emergency lockdown | `ets channel pause` (blunt) or `set-api-enabled false` |

---

## Related reading

- [PLUGINS.md](../../packages/contracts/contracts/channels/PLUGINS.md) — call-level plugin reference, with the full six-phase lifecycle
- [ETS-PROTOCOL-CONSTITUTION.md](../architecture/ETS-PROTOCOL-CONSTITUTION.md) — philosophical foundation and decision framework
- [packages/ets-cli/SPEC.md](../../packages/ets-cli/SPEC.md) — CLI public interface
- [ETS-ARCHITECTURE.md](../architecture/ETS-ARCHITECTURE.md) — system container diagram
- (Forthcoming) Channel operator runbook — practical smoke recipes for each scenario above

---

## TBD / known gaps in this doc

- This doc covers the per-channel policy plugins (`ChannelApiPolicyPlugin`, `TaggerGatePlugin`) but does not yet cover `ChannelFeePlugin` semantics in depth. Add when the fee model is more settled.
- The "Common operator scenarios" table is a starting taxonomy; the runbook bead will expand each into runnable smoke recipes.
- The four-mode table was verified against `ETSChannel.sol::_resolveAttributionMode` on 2026-05-16. If the resolution function evolves, re-verify and update here.
- No diagrams yet. The two-layer / four-actor / six-phase concepts would benefit from one good architecture diagram. Defer to a follow-up.
