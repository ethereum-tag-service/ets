# ETS Channel API — Codex Re-Review (v2)

## Executive Summary

`ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md` is materially better than the earlier draft. The atomic router-funded path, explicit channel scoping, durable operations, no-silent-fallback posture, and attribution model are all strong improvements.

The remaining gaps are mostly in four areas:

- provenance is still incomplete because the plan models tagger consent but not sponsor identity cleanly enough,
- the rollout is too destructive in places that currently carry ETS sovereignty semantics,
- the signed request and authorization surface is still harder to implement than it needs to be,
- several operational details are good in principle but need tighter production constraints.

The revisions below are the changes I would make before converting this plan into beads.

## 1. Add sponsor provenance as a first-class concern, not just attribution mode

**Analysis and rationale**

The plan correctly makes `attributionMode` first-class, but it still under-specifies a different core ETS fact: who paid.

That matters more in v2 than it did before:

- sponsored mode makes the channel the ETH fee sponsor,
- router mode introduces a distinct external payer,
- relayers can differ from both the credited tagger and the economic sponsor,
- the Constitution explicitly treats sponsor identity as part of provenance.

Right now the plan would let the system answer "did the tagger consent?" but not "who sponsored this write?" with enough fidelity. In router mode that becomes especially important because:

- the top-level transaction sender may be a relayer,
- the USDC payer is the economic sponsor,
- the channel contract is still the address that ultimately pays ETS Core after the top-up.

Those are different roles. If they are not modeled explicitly, the Explorer, subgraph, dashboards, and future analytics will drift into heuristics.

The cleanest v1-compatible fix is:

- keep `attributionMode` for tagger-consent provenance,
- add explicit sponsor fields at the operation/event level,
- avoid trying to collapse everything into one mutable "sponsor" field on the record itself.

Recommended fields:

- `gasSponsor`: top-level transaction sender,
- `settlementPayer`: the address economically funding the request (`payerIntent.payer` in router mode, channel owner/channel treasury path in sponsored mode, tagger on self paths),
- `feeSponsor`: the address whose balance directly funded the ETS Core fee,
- `effectiveSponsor`: a derived UI field, never a canonical storage field.

This should align with `docs/plans/SPONSOR-PARTICIPANT-IMPLEMENTATION-SPEC.md`, not cut across it.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-12. **Loud + noisy attribution surfacing.** Every API response, subgraph entity, explorer view, and dashboard renders attribution mode as a first-class fact. Channels accepting only `asserted` look visibly different from channels accepting consent-based modes. Neutral language; no shaming, no warnings — just fidelity to what the chain records.
+12. **Loud + noisy provenance surfacing.** Every API response, subgraph entity, explorer view, and dashboard renders both `attributionMode` and sponsor facts as first-class protocol data. Channels accepting only `asserted` still look visibly different, but ETS also preserves who paid: `gasSponsor`, `settlementPayer`, and `feeSponsor`, with `effectiveSponsor` derived only at the presentation layer.
@@
+| I13 | Sponsor provenance remains queryable even when credited tagger, tx sender, and economic payer differ. | Every API operation and channel-api request entity records `gasSponsor`, `settlementPayer`, `feeSponsor`, and `fundingMode`. UI may derive `effectiveSponsor`, but never replaces the canonical fields. |
@@
-| Subgraph changes | `apps/data-api/src/mappings/channel.ts` (policy events), `apps/data-api/src/mappings/ETS.ts` (attribution-mode on records, drops `handleTaggerSelfModified`), schema additions |
+| Subgraph changes | `apps/data-api/src/mappings/channel.ts` (policy events), `apps/data-api/src/mappings/ETS.ts` (attribution-mode on records), `apps/data-api/src/mappings/channel-api.ts` (channel-api request/sponsor provenance events), schema additions |
@@
-| `ChannelApiRequest { txHash, requestHash, channel, fundingMode, attributionMode, totalFeeWei }`.
+| `ChannelApiRequest { txHash, requestHash, channel, fundingMode, attributionMode, gasSponsor, settlementPayer, feeSponsor, totalFeeWei }`.
@@
 export interface TagResponse {
   requestId: string;
   operationId: string;
   status: "completed" | "submitted" | "confirmed" | "index_pending";
   txHash?: Hex;
   channelId: HexAddress;
   taggingRecordIds: string[];
   attribution: { mode: AttributionMode };       // first-class, every response
+  sponsor?: {
+    gasSponsor?: HexAddress;
+    settlementPayer?: HexAddress;
+    feeSponsor?: HexAddress;
+    effectiveSponsor?: HexAddress;
+  };
   quote: { protocolFee: string; pluginFees: string; totalWei: string; tagCount: number; maxTotalFeeWei: string };
   payment: { mode: FundingMode; settlementTxHash?: Hex };
   tagger: HexAddress;
   blockNumber?: number;
   index: { status: "indexed" | "pending" | "skipped" };
 }
@@
+- Sponsor provenance scenarios are tested end-to-end:
+  - router-funded request with relayer submission (`gasSponsor != settlementPayer != feeSponsor` possible),
+  - channel-sponsored request (`feeSponsor = channel`, `effectiveSponsor` derived as channel/operator policy),
+  - tagger direct path (`gasSponsor = settlementPayer = feeSponsor = tagger` when fee-bearing).
```

## 2. Make v1 additive first; do not remove sovereignty-critical direct paths in the same release

**Analysis and rationale**

The plan is too aggressive in removing existing write surfaces immediately.

Two removals are especially risky:

- removing the direct raw-input write path in the same release that introduces the API-auth surface,
- removing `taggerModifyTags(...)` and `TaggerSelfModified`.

The second one is the bigger protocol problem. Today `taggerModifyTags(...)` is an explicit sovereignty escape hatch in ETS Core. The Constitution leans toward participant sovereignty, and the sponsor/provenance work already depends on that event path. The current v2 plan replaces that with the Provenance Floor, but those are not substitutes:

- Provenance Floor prevents downgrade by a channel.
- `taggerModifyTags(...)` gives the tagger a direct self-help path outside channel policy.

Those are different guarantees.

My recommendation is:

- v1 should add the authorized API path first,
- preserve direct self-service and tagger-sovereignty paths through v1,
- remove legacy relay/best-effort paths only after migration and telemetry,
- do not remove `taggerModifyTags(...)` or `TaggerSelfModified` until a dedicated ADR replaces them with an equal-or-stronger sovereignty guarantee.

That gives the team a safer migration and avoids rewriting provenance/sponsor indexing twice.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-  - Must work with the existing `ETSChannel` beacon proxy and plugin architecture. The legacy quartet (`applyTagsFor`, `applyTagsForMany`, `applyTagsForManyBestEffort`, plus `replaceTagsFor*` / `removeTagsFor*`) is **removed** as part of this refactor — see §3.0. There is no mainnet binding to preserve.
+  - Must work with the existing `ETSChannel` beacon proxy and plugin architecture. v1 adds the authorized Channel API path first. Destructive removal of relay/direct legacy surfaces happens only after in-repo migration, telemetry, and a follow-on cutover ADR.
@@
-2. **Single unified onchain write path per action.** All API-driven writes go through three self-named functions on `ETSChannel`: `applyTags(request, authorization)`, `replaceTags(request, authorization)`, `removeTags(request, authorization)`. Each runs hooks. There is no separate relay path. The legacy quartet (`applyTagsFor*` / `replaceTagsFor*` / `removeTagsFor*` / `*BestEffort`) and the legacy direct-call signatures (`applyTags(rawInput[])`, etc.) are removed.
+2. **Single authorized API write path per action, additive in v1.** All Channel API-driven writes go through three self-named authorized functions on `ETSChannel`: `applyTagsAuthorized(...)`, `replaceTagsAuthorized(...)`, `removeTagsAuthorized(...)`. Existing direct self-service paths remain live through v1; relay/best-effort removals happen only after migration and cutover validation.
@@
-| I6 | Per-channel opt-in is mandatory. | `apiEnabled = false` by default. Each mode (`router`, `sponsored`) and each attribution mode (`asserted`, `self`, `delegated`, `implicit-self`) opts in independently. |
+| I6 | API opt-in must not reduce baseline tagger sovereignty. | `apiEnabled = false` gates third-party relay/submitter modes. Existing direct self-service channel writes and `taggerModifyTags(...)` remain available until a dedicated sovereignty-preserving replacement lands. |
@@
-**Removed from `ETS.sol` / `IETS.sol`:**
- `TaggerSelfModified` event and supporting state
- `tagger.modify(...)` (or whatever the underlying entry point is) — verify and remove
+**Deferred from v1 removal:**
+- `TaggerSelfModified` and `taggerModifyTags(...)` stay in place until a separate ADR defines an equivalent self-authorized modification path and the sponsor/provenance migration no longer depends on the current correction semantics.
@@
-### 11.2 Migration strategy (hard cutover)
+### 11.2 Migration strategy (additive first, destructive second)
@@
-1. **S0** (week 1–2): Contract refactor lands on a feature branch.
-   - Drop legacy quartet from `ETSChannel.sol`.
-   - Drop `TaggerSelfModified` from `ETS.sol`.
+1. **S0** (week 1–2): Additive contract path lands on a feature branch.
+   - Add authorized Channel API entry points alongside the current direct self-service surface.
+   - Preserve `taggerModifyTags(...)` and `TaggerSelfModified`.
+   - Mark relay/best-effort removals as gated by migration completion and telemetry.
```

## 3. Split the signed intent from raw inputs and authorization evidence

**Analysis and rationale**

The current request shape is still too hard to implement safely.

Right now the plan mixes:

- the object that is signed,
- the raw inputs that are executed,
- delegation payloads,
- request signatures,
- submitter-side evidence,
- router payer intent.

That creates ambiguity in both Solidity and TypeScript. The biggest red flag is this combination:

- `AuthorizedTagRequest` includes `inputs`, `inputsHash`, `delegation`, and `delegationSignature`,
- the entrypoint still takes `bytes authorization`,
- the plan later says the request body may independently carry a signer signature for the authorized submitter path.

That is not one clean protocol object. It is three protocol objects being overloaded into one.

The cleaner shape is:

- `AuthorizedTagRequest`: the canonical EIP-712 signed intent,
- `TagExecutionPayload`: raw inputs and other unhashed execution payload,
- `AuthorizationBundle`: signatures and delegation evidence,
- `RouterFundingBundle`: payer intent and EIP-3009 authorization for router mode.

This also lets the signed request hash only `inputsHash`, not the entire dynamic `inputs[]` payload. That reduces gas, simplifies TS/Solidity parity, and makes external relayers much easier to build correctly.

I would also replace `bytes32` string-hash action/mode fields in the request with compact enums or `uint8` constants. They are cheaper and easier to validate.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-struct AuthorizedTagRequest {
-    uint16 requestVersion;              // 1
-    address channel;                    // must equal address(this)
-    bytes32 action;                     // keccak("applyTags" | "replaceTags" | "removeTags")
-    bytes32 attributionMode;            // keccak("asserted" | "delegated" | "self" | "implicit-self")
-    address payable tagger;
-    IETS.TaggingRecordRawInput[] inputs;
-    bytes32 inputsHash;                 // canonical hash; verified onchain
-    uint256 maxTotalFeeWei;
-    uint256 deadline;
-    uint256 chainId;
-    bytes32 clientRequestId;            // caller-controlled, mixed into requestHash for uniqueness
-    // Optional offchain delegation (only for attributionMode == delegated)
-    Delegation delegation;              // zero-value when not delegated
-    bytes delegationSignature;          // empty when not delegated
-}
+struct AuthorizedTagRequest {
+    uint16 requestVersion;              // 1
+    address channel;                    // must equal address(this)
+    uint8 action;                       // enum { APPLY, REPLACE, REMOVE }
+    uint8 attributionModeClaim;         // enum { ASSERTED, DELEGATED, SELF, IMPLICIT_SELF }
+    address payable tagger;
+    bytes32 inputsHash;                 // canonical hash of execution payload
+    uint256 maxTotalFeeWei;
+    uint256 deadline;
+    uint256 chainId;
+    bytes32 clientRequestId;
+    uint64 policyRevision;
+}
+
+struct TagExecutionPayload {
+    IETS.TaggingRecordRawInput[] inputs;
+}
+
+struct AuthorizationBundle {
+    address signer;                     // recovered offchain first, verified onchain
+    bytes requestSignature;             // signature over AuthorizedTagRequest
+    Delegation delegation;              // zero-value when not delegated
+    bytes delegationSignature;          // empty when not delegated
+}
@@
-function applyTags(
-    AuthorizedTagRequest calldata request,
-    bytes calldata authorization
-) external payable whenNotPaused nonReentrant;
+function applyTagsAuthorized(
+    AuthorizedTagRequest calldata request,
+    TagExecutionPayload calldata payload,
+    AuthorizationBundle calldata auth
+) external payable whenNotPaused nonReentrant;
@@
 export interface AuthorizedTagRequest {
   requestVersion: 1;
   channel: HexAddress;
-  action: Exclude<ChannelAction, "quote">;
-  attributionMode: AttributionMode;
+  action: "applyTags" | "replaceTags" | "removeTags";
+  attributionModeClaim: AttributionMode;
   tagger: HexAddress;
-  inputs: Array<{ targetURI: string; tagStrings: string[]; recordType: string }>;
   inputsHash: Hex32;
   maxTotalFeeWei: string;
   deadline: number;
   chainId: 8453 | 84532;
   clientRequestId: string;
-  // Optional, only when attributionMode === "delegated"
-  delegation?: Delegation;
-  delegationSignature?: Hex;
+  policyRevision: string;
 }
+
+export interface TagExecutionPayload {
+  inputs: Array<{ targetURI: string; tagStrings: string[]; recordType: string }>;
+}
+
+export interface AuthorizationBundle {
+  signer: HexAddress;
+  requestSignature: Hex;
+  delegation?: Delegation;
+  delegationSignature?: Hex;
+}
```

## 4. Treat `ChannelApiPolicyPlugin` as a dedicated policy module, and scope submitters by funding mode

**Analysis and rationale**

`ChannelApiPolicyPlugin` is currently specified as both:

- an `IAccessGatePlugin`, and
- a stateful `validateAndConsume(...)` policy authority.

That is an awkward fit with the current plugin architecture:

- `IAccessGatePlugin.canTag(...)` is a view-only staticcall,
- it receives one raw input and one action at a time,
- it cannot naturally validate request hash consumption, spend windows, submitter identity, or multi-record request size.

Using the same contract as both a generic hook and the request policy engine risks duplicated logic and inconsistent enforcement. It also makes it easier to accidentally apply API gating to direct self paths that should remain permissionless or sovereignty-preserving.

The cleaner architecture is:

- existing ACCESS_GATE / BEFORE / FEE / AFTER plugins keep doing what they already do,
- `ChannelApiPolicyPlugin` is called explicitly by the authorized API entrypoints before hook dispatch,
- `validateAndConsume(...)` is the only stateful authorization source for API-specific policy,
- submitter allowlists are keyed by `fundingMode`, not just by channel.

That last point matters. A router submitter should not automatically become a valid sponsored submitter.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-### 3.1 `ChannelApiPolicyPlugin` (new)
-
-Implements **both** `IAccessGatePlugin` (block unauthorized tagging as a hook) **and** a new `IChannelApiPolicy` surface called by the channel entry points and read by the API offchain.
+### 3.1 `ChannelApiPolicyPlugin` (new)
+
+Implements a dedicated `IChannelApiPolicy` surface called explicitly by the authorized channel entry points and read by the API offchain. Existing hook plugins (`IAccessGatePlugin`, `IBeforeActionPlugin`, `IFeePlugin`, `IAfterActionPlugin`) continue to execute unchanged after policy validation succeeds.
@@
-    function isAuthorizedSubmitter(address channel, address submitter) external view returns (bool);
+    function isAuthorizedSubmitter(address channel, bytes32 fundingMode, address submitter) external view returns (bool);
@@
-    event SubmitterAdded(address indexed channel, address indexed submitter);
-    event SubmitterRemoved(address indexed channel, address indexed submitter);
+    event SubmitterAdded(address indexed channel, bytes32 indexed fundingMode, address indexed submitter);
+    event SubmitterRemoved(address indexed channel, bytes32 indexed fundingMode, address indexed submitter);
@@
-**Owner-only setters** (channel owner): `setApiEnabled`, `setMode`, `setAttributionMode`, `addSigner`, `removeSigner`, `addSubmitter`, `removeSubmitter`, `setRiskCaps`, `setRequestSizeLimits`, `disableSubmitterEmergency`.
+**Owner-only setters** (channel owner): `setApiEnabled`, `setMode`, `setAttributionMode`, `addSigner`, `removeSigner`, `addSubmitter(fundingMode, submitter, ...)`, `removeSubmitter(fundingMode, submitter)`, `setRiskCaps`, `setRequestSizeLimits`, `disableSubmitterEmergency`.
@@
-Channels opt in by adding the router to `ChannelApiPolicyPlugin.authorizedSubmitters[channel]`.
+Channels opt in by adding the router to `ChannelApiPolicyPlugin.authorizedSubmitters[channel][router]`. Sponsored submitters live in a separate allowlist.
@@
+- `ChannelApiPolicyPlugin` is not installed as a generic ACCESS_GATE hook. It is referenced explicitly by the authorized entrypoints so direct self-service semantics do not accidentally inherit API-only gating.
```

## 5. Add `policyRevision` and quote freshness so config changes fail early, not expensively

**Analysis and rationale**

`maxTotalFeeWei` protects against overcharging, but it does not protect against wasted gas or confusing stale plans.

Between `/quote` or `/tx-plan` and submit, an operator can change:

- signer allowlists,
- submitter allowlists,
- accepted attribution modes,
- spend caps,
- plugin fee config,
- enabled funding modes.

Today the plan mostly accepts that as a revert. That is technically safe but operationally rough. Agents will sign plans that are already stale, burn gas on failure, and then need to recover through the operation ledger.

The fix is cheap:

- add a monotonic `policyRevision` on the policy plugin,
- include it in the signed request and `tx-plan` response,
- reject requests if the current revision differs,
- add explicit `quoteExpiresAt` / `planExpiresAt`,
- invalidate capability caches on policy events rather than TTL-only.

This gives coding agents a crisp invalidation signal and reduces pointless chain attempts.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
+| I14 | Quotes and plans fail stale, not ambiguous. | `AuthorizedTagRequest` binds `policyRevision`; channel policy mutations bump a monotonic revision so stale signed requests fail deterministically before replay/confusion bugs accumulate. |
@@
 interface IChannelApiPolicy {
+    function policyRevision(address channel) external view returns (uint64);
@@
+    event PolicyRevisionBumped(address indexed channel, uint64 newRevision, bytes32 reasonCode);
 }
@@
 struct AuthorizedTagRequest {
@@
+    uint64 policyRevision;
 }
@@
 export interface TxPlanResponse {
   requestId: string;
   operationId: string;
   status: "planned";
   request: AuthorizedTagRequest;
   requestHash: Hex32;
+  quoteExpiresAt: string;
+  planExpiresAt: string;
   quote: {
@@
 | resolve channel | Resolve `{channelRef}` to address. Cache (TTL 60s) the tuple `(address, name, pluginAddress)`. | 404 `CHANNEL_NOT_FOUND`. |
-| preflight | Batched multicall: `apiEnabled`, funding mode enabled, attribution mode accepted, `paused`, `isChannelLocked`, request-size limits, channel ETH balance (sponsored), router pause (router). | 403 family / 503 `CHANNEL_PAUSED` / 503 `ROUTER_PAUSED`. |
+| preflight | Batched multicall: `apiEnabled`, funding mode enabled, attribution mode accepted, `policyRevision`, `paused`, `isChannelLocked`, request-size limits, channel ETH balance (sponsored), router pause (router). Live reads are authoritative for writes; cached capabilities are invalidated on policy events. | 403 family / 409 `STALE_PLAN` / 503 `CHANNEL_PAUSED` / 503 `ROUTER_PAUSED`. |
@@
+- `ChannelApiPolicyPlugin` emits `PolicyRevisionBumped` on any mutating policy change affecting authorization, spend, or fee behavior.
+- `/tx-plan` and `/quote` responses expose explicit expiry timestamps; clients should not assume `deadline` alone is sufficient freshness.
```

## 6. Strengthen the recovery model for reorgs, ambiguous submits, and malicious attestation

**Analysis and rationale**

The operation ledger is good, but the terminal states are still a little too optimistic for a chain-facing service.

Three cases need explicit modeling:

- a receipt is observed and then disappears or is replaced,
- a client attests a tx hash that does not actually match the operation payload,
- a router/submitted tx is mined but not yet at the finality depth the team wants to operationally trust.

Base reorg risk is low, but not zero. The API should distinguish:

- `submitted`,
- `confirmed` (receipt seen),
- `finalized` (depth threshold reached),
- `reorged` / `orphaned`,
- `completed`.

`POST /operations/{id}/attest` should also be advisory only. The server should decode and verify the tx input and receipt logs before linking it to the operation.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
 export type OperationStatus =
   | "planned"
   | "received"
   | "authorized"
   | "submitted"
   | "submission_unknown"
   | "external_submitted"
   | "observed"
   | "confirmed"
+  | "finalized"
   | "completed"
+  | "reorged"
   | "failed"
   | "expired";
@@
 export interface OperationResponse {
@@
   txHash?: Hex;
   requestId?: string;
+  finality?: {
+    status: "pending" | "confirmed" | "finalized" | "reorged";
+    confirmationDepth: number;
+    observedBlockNumber?: number;
+  };
   quote?: {
@@
-| `POST` | `/operations/{operationId}/attest` | Attach an externally submitted router `txHash` to a planned operation. Idempotent. |
+| `POST` | `/operations/{operationId}/attest` | Advisory association of an externally submitted router `txHash`. The API decodes calldata, verifies router address, `requestHash`, channel, payer binding, and receipt logs before attaching it. Idempotent. |
@@
-| Router operation watcher | Poll every 5s; backfill 500 blocks on restart | Reconciles by `txHash` when attested, otherwise by `requestHash` / `RequestAuthorized` event. |
+| Router operation watcher | Poll every 5s; backfill 500 blocks on restart; re-verify block hash/finality for observed txs. | Reconciles by verified `txHash` when attested, otherwise by `requestHash` / `RequestAuthorized` event. Can move `confirmed -> reorged` if the receipt disappears or block ancestry changes. |
@@
+- `confirmed` means "receipt seen"; `finalized` means "confirmation depth satisfied".
+- Explorer/API defaults may still present `confirmed` as success for UX, but alerts/runbooks must treat `finalized` as the operationally trusted state.
```

## 7. Tighten security defaults and lifecycle controls for signers and submitters

**Analysis and rationale**

The current plan already introduces separate submitters and KMS/HSM, which is right. Two defaults should still be tightened:

- `asserted` should not silently default to enabled for API-relayed traffic,
- signers and submitters should have explicit expiry/rotation semantics.

`asserted` is the weakest provenance mode. Making it default-on for new channels undermines the "channel owner must opt in deliberately" story elsewhere in the plan.

Signer and submitter lifecycle also needs better shape. A real ops team needs to answer:

- which submitter is active for which mode,
- when does it expire,
- when was it rotated,
- how do we phase in a new signer without downtime,
- how do we freeze one mode without touching the other.

Recommended changes:

- keep `implicit-self` universally available,
- default all API-relayed attribution modes to disabled until set,
- add validity windows to signers and submitters,
- support overlapping active keys for zero-downtime rotation,
- expose lifecycle state in capabilities/ops endpoints.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-#### Channel-level opt-in
-
-The policy plugin exposes `setAttributionModes(channel, asserted, delegated, self)` — `implicit-self` is always allowed (it's just a direct user call). Default for new channels is **all enabled**, so existing patterns continue to work; operators can lock down by disabling `asserted`.
+#### Channel-level opt-in
+
+The policy plugin exposes `setAttributionModes(channel, asserted, delegated, self)` — `implicit-self` remains universally available for direct user calls. For API-relayed traffic, new channels start with all attribution modes disabled until explicitly enabled by the operator. `asserted` in particular requires explicit opt-in.
@@
-    event SignerAdded(address indexed channel, address indexed signer);
-    event SignerRemoved(address indexed channel, address indexed signer);
-    event SubmitterAdded(address indexed channel, bytes32 indexed fundingMode, address indexed submitter);
-    event SubmitterRemoved(address indexed channel, bytes32 indexed fundingMode, address indexed submitter);
+    event SignerAdded(address indexed channel, address indexed signer, uint64 validUntil);
+    event SignerRemoved(address indexed channel, address indexed signer);
+    event SubmitterAdded(address indexed channel, bytes32 indexed fundingMode, address indexed submitter, uint64 validUntil);
+    event SubmitterRemoved(address indexed channel, bytes32 indexed fundingMode, address indexed submitter);
@@
-**Owner-only setters** (channel owner): `setApiEnabled`, `setMode`, `setAttributionMode`, `addSigner`, `removeSigner`, `addSubmitter(fundingMode, submitter, ...)`, `removeSubmitter(fundingMode, submitter)`, `setRiskCaps`, `setRequestSizeLimits`, `disableSubmitterEmergency`.
+**Owner-only setters** (channel owner): `setApiEnabled`, `setMode`, `setAttributionMode`, `addSigner(signer, validUntil)`, `removeSigner`, `addSubmitter(fundingMode, submitter, validUntil)`, `removeSubmitter`, `setRiskCaps`, `setRequestSizeLimits`, `disableSubmitterEmergency`.
@@
   fundingModes: {
-    router: { enabled: boolean; routerAddress: HexAddress; usdc: HexAddress; chainId: 8453 | 84532 };
-    sponsored: { enabled: boolean; authorizedSignerCount: number; channelEthBalanceWei: string };
+    router: { enabled: boolean; routerAddress: HexAddress; activeSubmitterCount: number; usdc: HexAddress; chainId: 8453 | 84532 };
+    sponsored: { enabled: boolean; authorizedSignerCount: number; activeSubmitterCount: number; channelEthBalanceWei: string };
   };
```

## 8. Fix the metrics design before Prometheus cardinality becomes a problem

**Analysis and rationale**

Several proposed metrics use `channel` as a label on hot counters and histograms:

- `channel_api_requests_total{route,channel,...}`
- `channel_api_request_duration_seconds{route,stage}`
- `channel_api_onchain_revert_total{channel,error_selector}`

That is fine for a handful of channels and risky for a real multi-tenant service. If Channel API succeeds, channel count should grow. High-cardinality labels on request-rate and latency series will make the monitoring stack noisier and more expensive, and can directly harm query performance.

The fix is straightforward:

- keep hot-path metrics low-cardinality,
- use logs, traces, the operation ledger, and subgraph analytics for per-channel drill-down,
- reserve channel-labeled metrics for bounded gauges or explicitly sampled series.

This is a classic "make the data model production-safe before launch" change.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-  - `channel_api_requests_total{route,channel,attribution_mode,status}`
-  - `channel_api_request_duration_seconds{route,stage}`
-  - `channel_api_onchain_revert_total{channel,error_selector}`
+  - `channel_api_requests_total{route,funding_mode,attribution_mode,status}`
+  - `channel_api_request_duration_seconds{route,stage}`
+  - `channel_api_onchain_revert_total{error_selector,funding_mode}`
@@
-  - `channel_api_attribution_resolved_total{channel,mode}`
+  - `channel_api_attribution_resolved_total{mode}`
@@
-  - `channel_api_channel_balance_wei{channel}` (gauge)
+  - `channel_api_channel_balance_wei{channel_tier}` (bounded gauge family)
+  - per-channel drill-down comes from the operation ledger, structured logs, traces, and subgraph analytics rather than unbounded Prometheus labels
@@
-- `Channel API — Overview`: request rate, p95 latency, error breakdown, top channels, operation state distribution, **attribution mode distribution per channel**.
+- `Channel API — Overview`: request rate, p95 latency, error breakdown, operation state distribution, attribution mode distribution.
+- `Channel API — Top Channels` is built from the operation ledger/subgraph, not high-cardinality Prometheus labels.
```

## 9. Let `apps/channel-api` own its schema and migrations, even if it shares the Postgres service

**Analysis and rationale**

Using the existing `ets-core-postgresql` service is fine. Putting Channel API migrations under `apps/ets-core-processor/drizzle/` is not.

That creates avoidable ownership confusion:

- which service owns the schema contract,
- which deploy pipeline applies migrations,
- who reviews schema changes,
- how a rollback works when only Channel API changes.

The cleaner boundary is:

- shared Postgres service,
- dedicated `channel_api` schema,
- migrations live with `apps/channel-api`,
- readiness fails closed if the schema version is behind.

This is a planning/documentation change, but it has real implementation consequences.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
-  - Durable state: operation ledger stored in a dedicated `channel_api` schema inside the existing `ets-core-postgresql` database for v1.
+  - Durable state: operation ledger stored in a dedicated `channel_api` schema inside the existing shared Postgres service for v1. The schema is owned and migrated by `apps/channel-api/`, not by `apps/ets-core-processor/`.
@@
-| Operation ledger | `channel_api` schema in `ets-core-postgresql`, Drizzle migrations under `apps/ets-core-processor/drizzle/` |
+| Operation ledger | `channel_api` schema in the shared Postgres service, with Drizzle migrations under `apps/channel-api/drizzle/` and app-owned DB code under `apps/channel-api/src/db/` |
@@
-For v1, the API reuses the existing `ets-core-postgresql` service and adds a dedicated `channel_api` schema managed by Drizzle migrations under `apps/ets-core-processor/drizzle/`.
+For v1, the API reuses the existing shared Postgres service and adds a dedicated `channel_api` schema managed by Drizzle migrations under `apps/channel-api/drizzle/`.
@@
+- App startup fails closed if the minimum required `channel_api` schema version is not present.
+- Channel API runbooks own migration apply/rollback procedure; ETS Core Processor runbooks do not.
```

## 10. Expand testing and rollout drills around the new failure modes introduced by v2

**Analysis and rationale**

The current test plan is already serious, but the changed architecture adds a few classes of failure that deserve first-class coverage:

- sponsor provenance correctness,
- sovereignty-path preservation during additive rollout,
- stale-plan rejection after policy changes,
- attestation misuse,
- receipt reorg/finality transitions,
- mode-scoped signer/submitter expiry and rotation,
- rollback drills that exercise more than one lever.

If the team does not add those before implementation starts, the code will grow around whichever interpretation an individual coding agent finds easiest.

I would also add one rollout rule: do not schedule destructive ABI removals in the same milestone that introduces the new API path. Make the destructive cutover contingent on staging soak + telemetry + migration sign-off.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN-V2.md
@@
 Unit (new test files):
+- `SponsorProvenance.test.ts`: verifies `gasSponsor`, `settlementPayer`, `feeSponsor`, and derived `effectiveSponsor` across router-funded, channel-sponsored, and direct tagger flows.
+- `SovereigntyParity.test.ts`: verifies direct self-service and `taggerModifyTags(...)` remain functional when `apiEnabled=false`.
 - `ChannelApiPolicyPlugin.test.ts`: default locked-down; owner-only setters; signer/submitter/attribution-mode allowlists; `usedRequestHash` set semantics; spend-cap window; emergency disable; `taggerEpoch` + `bumpEpoch`; events fire with correct indexed args.
@@
 - `OffchainDelegation.test.ts`: sign delegation, present in tag request, verify accepted; expired delegation rejected; wrong-channel delegation rejected; epoch mismatch (post-`bumpEpoch`) rejected; signer/delegation domain separation (a delegation signature cannot be replayed as a request signature).
+- `PolicyRevision.test.ts`: plan/quote created at revision `N`, policy changes to `N+1`, stale request rejected deterministically without corrupting operation state.
@@
 Scenarios (minimum):
@@
 27. Submit transport ambiguity: operation persists `submission_unknown`; `GET /operations/{id}` resolves once chain catches up.
 28. Watcher restart backfills missed router events from the last 500 blocks.
+29. `POST /operations/{id}/attest` with unrelated `txHash` is rejected after calldata/log verification.
+30. Policy changes between `/tx-plan` and router submit yield typed stale-plan failure.
+31. Receipt observed then reorged/replaced moves operation to `reorged` and alerts.
+32. Signer/submitter expires between sign and submit.
@@
 ### 11.5 Rollback order
@@
 6. Affected taggers can `bumpEpoch()` to invalidate any leaked offchain delegations.
-7. Leave the additive DB schema in place; no schema rollback for incident mitigation.
+7. Freeze creation of new plans/operations while leaving reads and recovery endpoints live.
+8. Leave the additive DB schema in place; no schema rollback for incident mitigation.
+9. Run a synthetic rollback drill in staging before each release candidate.
@@
-The contract refactor is a hard cutover. The legacy quartet is removed in the same release that ships the new surface.
+The authorized API path ships first. Destructive relay/direct removals require a second explicit cutover checkpoint after staging soak, migration validation, and telemetry review.
```

## Recommended Priority Order

If you only take a subset of these revisions, I would do them in this order:

1. sponsor provenance modeling,
2. additive rollout plus sovereignty preservation,
3. request/auth shape cleanup,
4. dedicated policy module plus mode-scoped submitters,
5. `policyRevision` freshness controls,
6. finality/reorg and attestation hardening,
7. signer/submitter lifecycle defaults,
8. low-cardinality metrics,
9. app-owned DB migrations,
10. expanded tests and rollout drills.

## Bottom Line

The current v2 plan is directionally sound, but it still treats the hardest remaining problems as documentation details when they are really protocol and service-boundary decisions:

- provenance is not complete until sponsor identity is modeled cleanly,
- sovereignty is not preserved if the API rollout removes direct self-help paths too early,
- coding agents will struggle unless the signed request surface is simplified,
- the ops story needs explicit stale-plan, reorg, and metric-cardinality controls before implementation starts.

I would revise the source plan along the lines above before bead conversion.
