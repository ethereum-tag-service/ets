<!-- last-reviewed: 2026-04-29 -->
# ETS Channel API - Hosted Submitter Registry Design Note

## Status

**SUPERSEDED 2026-04-29 — see "Decision and Supersession" section below.**

This document was a real design exploration that proposed a global ETS-managed onchain submitter registry as the authorization primitive for sponsored execution. After conversation, we landed on an even simpler model that does not require any submitter check at the contract level (signer signature alone is the trust object). The original proposal is preserved as a design history record; the **Decision and Supersession** section at the bottom of this document captures the chosen direction and the reasoning trail.

The simpler model has been folded into `ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md` (v2.5+) and the `ets-1csp` bead epic.

## Purpose

Capture a proposed modification to the current Channel API design:

- keep channel-level API opt-in onchain
- remove per-channel manual approval of ETS-hosted sponsored submitter addresses
- support a real multi-address hosted submitter pool from day one
- preserve provenance and channel sovereignty without forcing channel owners to reason about ETS hot-wallet inventory

This note is about the **hosted ETS API sponsored path** only. It does not redesign the router-funded path, `IMPLICIT_SELF`, or `taggerModifyTags()`.

## Executive Summary

The current v2 plan models sponsored execution as:

- channel owner enables `apiEnabled`
- channel owner enables `FundingMode.SPONSORED`
- channel owner registers `authorizedSigners`
- channel owner allowlists one or more `sponsoredSubmitters`
- the hosted ETS API submits transactions from one of those allowlisted addresses

That is technically coherent, but it is the wrong product and operations boundary for the hosted ETS API.

If ETS is the hosted operator:

- ETS is already paying gas
- ETS is already operating the signing infrastructure
- ETS is already responsible for submitter key rotation, top-ups, health, and incident response

So requiring every channel to manually approve every submitter address leaks ETS infrastructure churn into the channel setup ceremony.

The proposed modification is:

1. Keep `apiEnabled` as a per-channel, onchain source of truth.
2. Redefine its hosted meaning as: "this channel authorizes ETS-hosted API-mediated sponsored execution for this channel, subject to channel policy."
3. Replace per-channel `sponsoredSubmitters` allowlists with a global ETS-managed onchain submitter registry.
4. Keep tagging provenance anchored to the signed request envelope and attribution mode, not to the submitter wallet address.
5. Treat the submitter pool as an ETS-operated execution pool with multiple nonce lanes, strong ops hygiene, and explicit recovery rules.

This keeps channel consent explicit while letting ETS scale throughput without repeatedly asking channels to re-approve submitter addresses.

## The Core Question

The important question is not "must a single submitter EOA be trusted forever?"

It is:

> What does `msg.sender` need to prove onchain for the hosted sponsored path?

Recommended answer:

- `msg.sender` must prove **execution authorization**
- `msg.sender` does **not** need to prove **tagging authorship**

Those are different concerns.

For hosted sponsored execution:

- tagging authorship provenance should come from the signed request envelope plus the resolved attribution mode
- execution authorization should come from channel policy plus membership in an ETS-hosted submitter registry

That separation is what makes a pooled submitter model safe and scalable.

## Problems With The Current Per-Channel Submitter Allowlist Model

### 1. It exposes the wrong abstraction to channels

The channel is not really choosing submitter wallet `A` over submitter wallet `B`.

The channel is consenting to a higher-level relationship:

- "ETS may execute sponsored writes for my channel"

That is what the channel should approve. Wallet inventory is implementation detail.

### 2. It creates infra churn on the consent surface

If ETS rotates submitters, expands the pool, drains a key, or replaces a signer backend, channels should not need another approval ceremony just to keep the hosted API healthy.

### 3. It fights the throughput goal

A serious sponsored write lane will want:

- multiple nonce lanes
- submitter rotation
- temporary draining of unhealthy signers
- chain-specific capacity management

Per-channel address allowlisting makes all of that operationally heavier.

### 4. It conflates authorship provenance with execution provenance

The actual submitter address can still remain observable and useful, but it should not be the primary trust concept the channel configures.

## Proposed Design

### 1. Channel-Level Meaning Of `apiEnabled`

Keep `apiEnabled(channel)` in `ChannelApiPolicyPlugin` as the per-channel source of truth.

Storage position should remain:

- onchain
- per channel
- evented
- authoritative

The hosted API may cache this state for preflight and routing, but any cache is derivative. The plugin remains the source of truth.

For the hosted ETS API sponsored flow, define it as:

> This channel authorizes ETS-hosted API-mediated execution for this channel, subject to the channel's enabled funding modes, accepted attribution modes, registered request signers, spend caps, and request-shape limits.

Important clarifications:

- `apiEnabled` is **not** a blanket bypass.
- `apiEnabled=true` does **not** imply sponsored mode is enabled.
- `apiEnabled=true` does **not** imply any attribution mode is accepted.
- `apiEnabled=false` must continue to have **no effect** on `IMPLICIT_SELF` direct wallet calls.
- `apiEnabled=false` must continue to have **no effect** on ETS Core `taggerModifyTags()`.

Product wording can remain simple:

- "Enable ETS API for this channel"

The explanation layer can clarify that this means the channel is opting into ETS-hosted API execution under explicit policy.

### 2. Replace Per-Channel `sponsoredSubmitters` With A Global Registry

Remove `sponsoredSubmitters[channel][submitter]` as a channel-owned policy concept for the hosted sponsored path.

Introduce a global onchain registry of ETS-hosted submitters, with one deployment per chain.

Recommended conceptual contract:

- `ETSApiSubmitterRegistry`

Recommended responsibilities:

- add hosted submitter
- remove hosted submitter
- emergency disable hosted submitter
- expose `isAuthorizedSubmitter(address) -> bool`
- optionally expose lifecycle metadata such as `validUntil`

Recommended events:

- `HostedSubmitterAdded(address submitter, uint64 validUntil)`
- `HostedSubmitterRemoved(address submitter)`
- `HostedSubmitterEmergencyDisabled(address submitter)`
- `HostedSubmitterReenabled(address submitter, uint64 validUntil)`

This registry represents ETS-hosted execution approval at the protocol layer. It does **not** replace per-channel consent. Per-channel consent still lives in `apiEnabled` and mode toggles.

### 3. Sponsored Path Validation Rule

For the hosted sponsored path, the correct onchain rule becomes:

1. request is not `IMPLICIT_SELF`
2. `apiEnabled[channel] == true`
3. `FundingMode.SPONSORED` is enabled for the channel
4. requested attribution mode is accepted for the channel
5. request signature resolves to a valid `authorizedSigner` for that channel
6. `msg.sender` is an active member of `ETSApiSubmitterRegistry`
7. channel-wide safety checks pass:
   - `usedRequestHash`
   - `policyRevision`
   - request-size limits
   - fee cap
   - spend-cap window
   - pause / lock checks

That means the submitter proves:

- "I am an ETS-hosted execution principal authorized to broadcast this sponsored write."

The signer proves:

- "This request was authorized for this specific channel under this specific policy revision."

The envelope plus attribution mode prove:

- "This is who the tagger is, and this is the provenance strength of the claim."

### 4. What `msg.sender` Still Means

This proposal does **not** make `msg.sender` irrelevant.

It still matters for:

- execution authorization
- gas sponsorship attribution
- nonce management
- operational forensics
- rate / health isolation across the pool

It just stops being a per-channel configuration burden for the hosted ETS API.

Put differently:

- request envelope = tagging provenance
- submitter registry membership = execution provenance

That is the correct separation.

## Recommended Onchain Architecture

### A. ChannelApiPolicyPlugin

Keep channel-scoped state in the plugin:

- `apiEnabled`
- funding mode toggles
- attribution mode allowlist
- `authorizedSigners`
- `usedRequestHash`
- `policyRevision`
- spend caps
- request-size limits
- delegation epoch state

For the hosted sponsored path, remove:

- `sponsoredSubmitters`

No change is required to the `IMPLICIT_SELF` carve-out except preserving it exactly.

Router authorization can remain unchanged for now:

- either still check the singleton router address through existing policy storage
- or simplify separately in a later design pass

This note does **not** require changing router semantics.

### B. ETSApiSubmitterRegistry

Recommended as a dedicated protocol-adjacent contract rather than burying the concept inside broad general access controls.

Reasons:

- submitter lifecycle is operationally distinct from admin roles
- it keeps the trust surface legible
- it makes events and indexability specific
- it avoids turning `ETSAccessControls` into a grab-bag

That said, the design could still be implemented inside `ETSAccessControls` if minimizing deployed contracts is the higher priority. The key requirement is the authorization model, not the exact contract container.

### C. Channel Validation Call

Conceptually:

```solidity
if (isImplicitSelf(request, auth, msg.sender)) {
    enforceCommonSafetyBounds(...);
    return AttributionMode.IMPLICIT_SELF;
}

require(apiEnabled[channel], "API_DISABLED");
require(isFundingModeEnabled(channel, request.fundingMode), "FUNDING_MODE_DISABLED");
require(isAttributionModeAccepted(channel, request.attributionMode), "ATTRIBUTION_MODE_DISABLED");

if (request.fundingMode == FundingMode.SPONSORED) {
    require(submitterRegistry.isAuthorizedSubmitter(msg.sender), "UNAUTHORIZED_SUBMITTER");
} else if (request.fundingMode == FundingMode.ROUTER) {
    require(msg.sender == settlementRouter, "UNAUTHORIZED_ROUTER");
} else {
    revert("UNSUPPORTED_FUNDING_MODE");
}

require(validAuthorizedSigner(channel, request, auth), "INVALID_REQUEST_SIGNATURE");
enforceCommonSafetyBounds(...);
consumeRequestHash(...);
```

That is materially simpler than per-channel submitter pool management while preserving explicit policy checks.

## API Runtime Implications

### 1. The API Does Not Need A Singular `ETS_CHANNEL_API_KEY` Concept

The singular name becomes misleading.

Operationally the hosted API should think in terms of:

- `ETS_API_SUBMITTER_POOL`

In local dev this may still be one hex key. In staging and prod it should be a list of remote signer handles backed by KMS/HSM.

Suggested config vocabulary:

- `CHANNEL_API_SUBMITTER_POOL_IDS`
- `CHANNEL_API_SUBMITTER_POOL_ADDRESSES`
- `CHANNEL_API_SUBMITTER_MIN_BALANCE_WEI`
- `CHANNEL_API_SUBMITTER_DRAIN_THRESHOLD`

The exact variable names are less important than avoiding the product implication that there is only one blessed hosted submitter key.

### 2. Submitter Selection

The hosted API should choose a submitter from the active pool, not bind a channel to one submitter.

Recommended runtime model:

- pool is global per chain
- every submitter has:
  - onchain address
  - signer backend handle
  - health state
  - gas balance
  - current nonce / pending tx count
  - last success / error timestamps
- only healthy, funded, onchain-authorized submitters enter the selection set

Recommended selection behavior:

- choose from healthy submitters only
- prefer simple, explainable balancing over cleverness
- examples:
  - least pending txs
  - weighted round robin among healthy lanes
  - power-of-two choices using pending queue depth and recent failure score

The key requirement is not the exact algorithm. It is:

- one pool
- many nonce lanes
- deterministic enough to debug
- conservative around retries

### 3. One Operation Must Bind To One Submitter Once Broadcast Begins

Before broadcast:

- if submitter A is unhealthy or out of gas, choose submitter B

After broadcast has potentially started:

- do **not** fan out the same request across multiple submitters
- do **not** retry ambiguously on a second submitter until recovery logic determines the first attempt did not land

If submission outcome is ambiguous:

- persist `submission_unknown`
- recover by tx-hash / mempool / chain-read logic
- only resubmit when the operation is provably not onchain

This is important because a multi-address pool increases throughput but also increases duplicate-submission risk if recovery discipline is weak.

### 4. API Readiness Rules

A submitter is eligible only if:

- its address is currently authorized in the onchain registry
- its signer backend is reachable
- it is not locally drained or disabled
- it has sufficient gas balance
- its nonce state is healthy

If no submitters are eligible:

- sponsored writes should fail loudly
- readiness endpoints should degrade
- alerts should page immediately

## Throughput Model

This proposal explicitly chooses throughput now over later simplification.

Throughput for hosted sponsored writes becomes approximately:

```text
sponsored_write_throughput
  ~= active_submitter_count
   x txs_per_block_per_submitter_lane
   x records_per_request
```

Benefits:

- multiple nonce lanes from day one
- submitter drain / maintenance without full service outage
- lower risk that one stuck nonce lane halts all sponsored traffic
- easier capacity growth as traffic increases

This is the strongest reason to prefer a registry-backed pool over a single stable submitter address.

## Security Model

### What This Does Not Weaken

This proposal does **not** mean any ETS-owned wallet can spend any channel's funds freely.

For a sponsored write to succeed, all of these still have to line up:

- channel opted into API via `apiEnabled`
- channel enabled sponsored mode
- channel accepted the requested attribution mode
- request was signed by a valid channel-authorized signer
- request passed `policyRevision` freshness and all common safety checks
- submitter is in ETS-hosted registry

Registry membership alone is insufficient to drain a channel.

### Main Risk Introduced

A global registry is a broader trust object than a per-channel submitter allowlist.

If registry administration is compromised, the attacker can attempt sponsored submissions across all API-enabled sponsored channels.

Mitigations:

- keep `authorizedSigners` channel-scoped and mandatory
- role-separate registry admin from deployer and processor roles
- KMS/HSM-backed submitter keys only in staging/prod
- immediate registry emergency disable
- immediate channel-level `apiEnabled=false` kill switch
- spend caps per window remain enforced
- operation ledger and observability must expose submitter identity for forensics

### Provenance Position

Sponsor field semantics do **not** change in this proposal.

For hosted sponsored writes:

- `feeSponsor` remains the channel
- `gasSponsor` remains the actual top-level transaction sender
- this design changes submitter authorization and channel consent, not sponsor indexing semantics

The actual submitting address still remains valuable data:

- it is the gas sponsor
- it is part of execution provenance
- it supports incident review

But it should not be mistaken for the credited tagger or the reason the tagging claim is valid.

That validity comes from:

- the signed request
- the accepted attribution mode
- the channel's policy state at that revision

## Submitter Pool Management

If channels stop managing submitter addresses, ETS must own the operational discipline clearly.

### 1. Key Custody

Required position:

- local dev may use raw private keys
- staging/prod submitters must use remote signers or equivalent KMS/HSM-backed custody
- submitters must hold no protocol admin roles

### 2. Lifecycle States

Recommended internal states per submitter:

- `active`
- `draining`
- `disabled`
- `unhealthy`
- `out_of_funds`

Only `active` lanes should receive new work.

`draining` means:

- still authorized onchain for in-flight recovery if needed
- removed from fresh selection

### 3. Rotation

Rotation should look like:

1. add new submitter to registry
2. fund it
3. confirm readiness
4. start taking fresh traffic
5. drain old submitter from fresh routing
6. remove old submitter from registry after in-flight work is clear

No channel approval step should be required during that lifecycle.

### 4. Funding

ETS needs explicit gas treasury operations for the hosted pool:

- per-submitter gas thresholds
- automated top-up or strict operator runbook
- chain-specific reserve targets
- alerting before balances become critical

Sponsored writes can fail even when channels are fully funded if the hosted submitter pool is starved for gas. That must be treated as a first-class service health problem.

### 5. Incident Response

Minimum operational levers:

- disable one submitter
- drain one submitter
- disable all sponsored submissions globally via app flag
- set `apiEnabled=false` per affected channel
- disable sponsored mode per affected channel

## Observability And Failure Handling

If ETS owns the hosted pool, observability has to become sharper, not looser.

Minimum required telemetry:

- submissions by submitter address
- pending queue depth by submitter
- nonce-stall duration by submitter
- gas balance by submitter
- success / revert / ambiguous submission counts by submitter
- registry membership change events
- channel-level sponsored rejection reasons

Recommended alerts:

- no eligible submitters on a chain
- submitter gas below warning threshold
- submitter gas below paging threshold
- nonce lane stalled above threshold
- ambiguous submission rate above threshold
- registry/event watcher drift between onchain registry and API cache

Recommended logging rule:

- every sponsored operation log line should include `channel`, `requestHash`, `submitterAddress`, `policyRevision`, and operation id

## What Changes In The Broader Channel API Plan If We Adopt This

At minimum, the broader plan would need these updates:

### Contract / Policy Model

- redefine `apiEnabled` hosted semantics clearly
- remove per-channel `sponsoredSubmitters` from `ChannelApiPolicyPlugin`
- add `ETSApiSubmitterRegistry` or equivalent global authorization surface
- update `validateAndConsume` pseudocode and comments

### API / Runtime

- rename singular `ETS_CHANNEL_API_KEY` language to submitter-pool language
- add submitter-pool selection and drain behavior
- add ambiguous-submission handling rules specific to multi-lane sponsored execution

### Tests

- policy tests for registry-backed sponsored authorization
- tests that `apiEnabled=false` still preserves `IMPLICIT_SELF`
- tests that unauthorized submitters fail even with valid request signatures
- tests that authorized submitters still cannot bypass signer checks
- integration tests showing multiple submitters can process sponsored writes in parallel
- recovery tests proving no duplicate submission across pool lanes after ambiguous send

### E2E / Load

- Sepolia flow with more than one hosted submitter configured
- load test with one stuck nonce lane and one healthy lane
- load test with submitter drain during traffic
- explicit log capture of submitter selection and recovery decisions

### Ops

- registry deployment and admin runbook
- submitter rotation runbook
- gas treasury runbook for the pool
- alerts and dashboards keyed by submitter address

### Product / Docs

- channel setup language should say "Enable ETS API for this channel"
- help text explains that ETS-hosted submitters execute sponsored writes under channel policy
- docs stop implying that channels manage hosted submitter wallet inventory directly

## Alternatives Considered

### 1. Single Stable Submitter Address

Pros:

- simplest trust model
- simplest approval surface

Cons:

- one nonce lane
- weak throughput ceiling
- bigger blast radius for one stuck nonce
- poorer maintenance flexibility

Conclusion:

Too restrictive if we expect sponsored throughput to matter soon.

### 2. Keep Per-Channel Submitter Allowlists

Pros:

- maximally explicit per-channel control
- no new global registry

Cons:

- wrong abstraction for hosted ETS API
- operational churn for rotation and scaling
- channel setup complexity stays too high

Conclusion:

Technically viable, product-wrong for the hosted path.

### 3. Approve One Operator Contract Above The Pool

Pros:

- one stable onchain principal
- many underlying workers possible

Cons:

- more contract complexity
- more moving parts than necessary right now
- not obviously needed if a registry check already solves the throughput problem

Conclusion:

Possible future refinement, but not required for this design change.

## Recommendation

Adopt the hosted submitter registry model.

Specifically:

- keep `apiEnabled` onchain and channel-scoped
- define it as hosted ETS API consent, not wallet-roster management
- move hosted sponsored submitter authorization to a global registry
- preserve channel-level signer checks and safety caps
- build the hosted API around a real submitter pool from day one

This is the cleanest way to support higher sponsored throughput without making channels manage ETS infrastructure details.

## Open Questions (from the original proposal — preserved for reasoning trail)

1. Should the registry be a dedicated `ETSApiSubmitterRegistry` contract or an extension of `ETSAccessControls`?
2. Do we want to preserve any path for channel-owned self-hosted sponsored submitters in v1, or defer that entirely?
3. Should the explorer surface raw submitter addresses only, or also derive a higher-level "ETS-hosted" label for product clarity?
4. Do we want `validUntil` in the registry for graceful expiry, or keep the registry binary and let drain state live offchain?
5. Should router authorization remain channel-scoped storage, or can it also be simplified later around a protocol singleton?

---

## Decision and Supersession (2026-04-29)

After working through the registry proposal in conversation, we landed on a simpler model that drops the contract-level submitter check entirely. The original registry proposal is preserved above as design history; the chosen model is below.

### Chosen model: signer signature is the sole trust object for sponsored execution

**Contract layer:**
- `apiEnabled[channel]` remains as a per-channel onchain kill switch.
- `isFundingModeEnabled[channel][mode]`, `isAttributionModeAccepted[channel][mode]`, `authorizedSigners[channel]` (with `validUntil`) all remain as channel-controlled policy.
- `routerSubmitters[channel]` remains for router mode (the singleton SettlementRouter address per chain — this is unchanged).
- **`sponsoredSubmitters[channel]` is removed.** No per-channel submitter allowlist for sponsored mode.
- **No global `ETSApiSubmitterRegistry`.** No contract-level check on sponsored-mode submitters at all.
- The contract validates: signer is registered on this channel, signer signature is valid, policy + safety bounds. Anyone can broadcast a valid envelope.

**API layer:**
- The HTTP Channel API operates a submitter pool of ETS-controlled EOAs (KMS/HSM-backed in staging/prod) for operational convenience.
- The API authenticates incoming POST requests offchain by verifying the EIP-712 signature in the envelope — if the signature recovers to a registered signer on the target channel, the API broadcasts.
- Submitter selection (round-robin, healthy-lane, etc.) is a runtime concern with no onchain coupling.

**Operator paths:**
- Channel operators (Maya, Tagcaster, t4ag, anyone) can either (a) POST a signed envelope to the HTTP API and let ETS broadcast, or (b) broadcast their own envelope directly via viem — paying their own gas. Both paths produce identical contract-level outcomes because the contract only checks the signature.

### Why we chose the simpler model

The defensive case (that we will need to make to Codex):

1. **The signer signature was always the load-bearing trust object.** The submitter check (whether per-channel or global registry) only added "and this needs to be broadcast from a specific address." For every realistic attack scenario we walked through (signer compromise, signature theft, replay, front-running), the submitter check did not reduce the damage — it only changed who paid the gas to broadcast a malicious envelope. The actual security boundaries are: signer key custody, spend caps per window, usedRequestHash for replay, policyRevision for freshness, and short signature deadlines.

2. **The Constitution's framing is permissionless.** *"ETS is a registry — simple, decentralized, crypto-powered… anyone can read; anyone can write (with sponsorship)."* The signer signature IS the sponsorship proof. Adding "and you must be in our submitter registry" layers a permissioned gate over sponsored execution that is not necessary for security and not in keeping with the protocol's stated identity. Sponsored mode in this simpler model means "any address can broadcast a sponsorship-signature-bearing envelope" — that is the most permissionless reading of "write with sponsorship."

3. **Operator sovereignty is preserved by default.** Tagcaster, t4ag, Maya, or any channel operator can run their own backend without ETS approval. The HTTP Channel API service is a convenience offered by ETS; it is not the only path to sponsored execution. Operators who prefer self-hosting just sign envelopes with their own registered signer and broadcast directly via viem. Operators who prefer hosted convenience POST to the API. No onchain governance object decides "who can run sponsored execution."

4. **The bead-epic and contract surface get materially smaller.** No new `ETSApiSubmitterRegistry` contract. No `sponsoredSubmitters[channel]` mapping or related setters/events. No mode-scoped emergency disable for the sponsored side. Phase 1 of `validateAndConsume` simplifies. Tests get fewer scenarios. Less to audit, less to operate, less to document.

5. **A registry can be added later additively, without operator coordination.** If real-world experience shows we need defense-in-depth or governance over sponsored execution, deploying `ETSApiSubmitterRegistry` and adding an optional check in `validateAndConsume` (gated by a per-channel flag like `requiresRegistrySubmitter`) is purely additive. Existing flows continue to work; channels that want the additional check opt in. This is much safer than the inverse (shipping the registry now and trying to remove it later, which would require channel-coordinated migration).

### What we acknowledge giving up

- **Onchain attribution of "ETS-hosted vs operator-hosted" execution** is invisible at the contract level. Both look like "some address that broadcast a valid envelope." Recoverable via subgraph (ETS-pool addresses are known and indexed); the API's `gasSponsor` field on operations records the actual broadcaster.
- **No bright governance line** for who can run sponsored execution. The protocol is permissionless on the broadcaster axis; ETS multisig has no specific role in sponsored execution beyond running its own API service.
- **One layer of defense-in-depth** against signer compromise. An attacker with a stolen signer signature can broadcast it themselves (paying their own gas) without needing also to compromise an ETS submitter address. This is mitigated by spend caps + short signature deadlines + `usedRequestHash`.

### What changes if Codex pushes back on this

The two most defensible counter-arguments to anticipate:

- **"You're losing meaningful defense-in-depth."** Counter: we walked through the realistic attack scenarios and the submitter check did not reduce damage in any of them. The signer key custody is the load-bearing security boundary; the per-channel submitter allowlist (or global registry) was a second-order protection that mostly added operational friction without commensurate security gain.

- **"You're losing onchain legibility of ETS-hosted execution."** Counter: `gasSponsor` (= actual broadcaster address) is recorded onchain via the existing sponsor handlers. The subgraph can derive "ETS-hosted vs operator-hosted" from the known ETS submitter pool address list. Surface this as a derived attribute in API responses + explorer rendering; don't make it a contract-level enforcement concern.

If after review, Codex maintains the registry is necessary, the registry is additive and can be retrofitted without changing the v1 contract surface beyond adding one optional check.

### What changes in v2.4 plan and the bead epic

Folded into `ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md` (v2.5+) and the `ets-1csp` epic:

- §1.6 framing: signer is the sole trust object for sponsored execution.
- §3.0 Phase 1 caller authorization: simplified — `routerSubmitters[channel]` checked for ROUTER mode; sponsored mode requires only a valid signature in Phase 2.
- §3.1 plugin storage: `sponsoredSubmitters[channel]` mapping removed; related setters and events removed.
- §3.2 entry point logic: simplified.
- §7 threat model: T3 (submitter compromise) reframed — the API submitter pool is no longer a contract-level trust object; compromise damage is bounded by spend caps + signature requirements.
- §11.5 rollback levers: 9 → 8 (mode-scoped emergency disable for sponsored is gone; the lever didn't exist anymore).
- Bead epic: ~17 beads updated, mostly deletions.

### Open questions resolved by this decision

The Open Questions from the original proposal are now answered as:

1. ~~Dedicated registry contract vs ETSAccessControls extension?~~ → Neither; no registry needed.
2. ~~Self-hosted submitter path?~~ → Always available; sponsored mode is permissionless on the broadcaster axis.
3. ~~Explorer surfaces raw submitter or "ETS-hosted" label?~~ → Both; raw address is canonical; "ETS-hosted" is a derived label from the known ETS pool.
4. ~~validUntil on registry entries?~~ → N/A; no registry.
5. ~~Router authorization simplification?~~ → Router stays per-channel allowlist (channels opt in to the singleton router address). Open question is whether to globalize router similarly later; for v1, per-channel router opt-in is fine because it's one well-known address per chain.
