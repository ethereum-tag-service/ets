# ETS Channel API — Codex Revision Plan

## Executive Summary

The original draft is strong on intent, but it has five structural problems that would make implementation brittle or misleading if followed as written:

1. The x402 path does not reconcile USDC reimbursement with the fact that ETS channel execution spends ETH from the channel contract.
2. The proposed x402 execution path cannot work against the current `ETSChannel` implementation because `applyTagsFor` is `onlyOwner` and relay paths bypass hooks.
3. The timeout and idempotency model is unsafe for chain writes because a `504` does not tell the client whether the transaction was actually submitted.
4. Channel resolution is specified against interfaces that do not exist today (`channelByNumericId`) and relies on an implicit default channel that conflicts with other ETS design guidance.
5. The plan scopes ambiguous actions (`appendTags`) into v1 even though the contract semantics are not yet crisp enough to make the HTTP surface trustworthy.

My recommendation is to keep the product goal, but revise the implementation plan around a single authorized write path, explicit channel references, durable operation state, post-success payment capture, and a narrower v1 action set.

## Proposed Changes

### 1. Replace `AgentAccessPlugin` with a policy plugin and unify the write path

**Analysis and rationale**

The current draft splits execution between `applyTagsFor(...)` for x402 and `applyTagsForAuthorized(...)` for sponsored requests. That split looks neat in markdown, but it breaks against the actual contracts:

- `applyTagsFor(...)` is `onlyOwner`, so `ETS_CHANNEL_API_KEY` cannot call it unless the API key is made the channel owner, which the draft itself rejects.
- Relay paths currently call `_applyTags(..., false)`, which bypasses hooks by design. That means an access-gate plugin cannot enforce x402 path authorization the way the draft claims.
- Two write paths also mean two codepaths for fee calculation, hook execution, observability, and revert mapping.

The safer and simpler architecture is one new additive channel method that all API-driven writes use. That method should:

- verify authorization before any value is spent,
- run existing hook dispatch with `_runHooks = true`,
- debit protocol and plugin fees from the channel balance,
- emit one canonical event for API-executed requests,
- support both `channel-signed` and `api-operator` authorization modes.

The plugin should be renamed from `AgentAccessPlugin` to `ChannelApiPolicyPlugin` because it is doing more than gating agents. It becomes the onchain policy registry for:

- `apiEnabled`,
- mode toggles,
- authorized signers,
- authorized API submitters,
- max fee per request,
- spend cap per window,
- request size limits.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-4. **Onchain enablement flags** (`apiEnabled`, `agentAccessEnabled`) stored in a new channel plugin so the protocol layer — not the API — is the source of truth for what a channel permits.
+4. **Onchain API policy** stored in a new channel plugin so the protocol layer — not the API — is the source of truth for what a channel permits, who may submit, and what spend/risk limits apply.
@@
-│  │ AgentAccessPlugin (new, v1)    │ │
-│  │  - apiEnabled                  │ │
-│  │  - agentAccessEnabled          │ │
-│  │  - authorizedSigners[]         │ │
-│  │  - isActionEnabled(bytes32)    │ │
-│  │  - validateRequest(...)        │ │
+│  │ ChannelApiPolicyPlugin (new)   │ │
+│  │  - apiEnabled                  │ │
+│  │  - modeEnabled[action,mode]    │ │
+│  │  - authorizedSigners[]         │ │
+│  │  - authorizedSubmitters[]      │ │
+│  │  - maxFeePerRequestWei         │ │
+│  │  - spendCapPerWindowWei        │ │
+│  │  - validateRequest(...)        │ │
@@
-| I1 | A request only executes onchain if the **channel contract** considers it authorized. | `AgentAccessPlugin.validateRequest(...)` is called as a `staticcall` in preflight **and** the actual tx is a call into `applyTagsFor(...)` gated by channel ownership or plugin-checked signer. |
+| I1 | A request only executes onchain if the **channel contract** considers it authorized. | A new additive `applyTagsAuthorized(...)` path validates signer or submitter policy onchain before executing and runs hooks with `_runHooks = true`. |
@@
-### 3.1 `AgentAccessPlugin` (new)
+### 3.1 `ChannelApiPolicyPlugin` (new)
@@
-### 3.2 `ETSChannel.applyTagsForAuthorized` (new)
+### 3.2 `ETSChannel.applyTagsAuthorized` (new unified API path)
@@
-function applyTagsForAuthorized(
-    IETS.TaggingRecordRawInput calldata rawInput,
-    address payable tagger,
-    bytes calldata signature,
-    uint256 deadline,
-    uint256 nonce
-) external whenNotPaused nonReentrant;
+function applyTagsAuthorized(
+    IETS.TaggingRecordRawInput[] calldata rawInputs,
+    address payable tagger,
+    AuthorizedTagRequest calldata request,
+    bytes calldata authorization
+) external whenNotPaused nonReentrant;
@@
-- This function is **not** `onlyOwner`. It's safe because authorization is plugin-verified and channel funds can only leave via `withdrawETH` / protocol fee / plugin fees.
+- This function is **not** `onlyOwner`. It is safe because it validates either an authorized signer or an authorized API submitter plus channel policy before spending channel funds.
+- This function executes with hooks enabled so existing access, rate-limit, filter, fee, and after-action plugins continue to apply.
```

### 2. Make x402 reimbursement explicit and capture payment only after successful execution

**Analysis and rationale**

The current draft says an agent pays in USDC via x402 and then the API submits a tagging transaction. That is not the same as funding the onchain write:

- ETS channel execution spends ETH from the channel balance.
- USDC paid to an offchain recipient does not replenish that ETH balance in the same transaction.
- Pre-settling x402 before chain execution can overcharge users when the tag tx later fails.

The revised plan should be honest about the model:

- the channel remains the onchain sponsor and must maintain a prefunded ETH balance,
- x402 is an offchain reimbursement path,
- the API validates the payment authorization before submit,
- the API captures payment only after the tag transaction succeeds,
- failed onchain requests are not charged,
- failed post-success payment capture becomes an operational loss event with alerting and compensating handling.

This is a much cleaner product contract with users and avoids charging for failed writes. It also forces the plan to include low-balance detection, spend caps, and capture retry jobs.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-2. **Agent-paid flow (x402)** working end-to-end against a real channel on Base Sepolia. Agent pays USDC per request via x402; request executes only if payment is verified and channel has `agentAccessEnabled`.
+2. **Agent-paid flow (x402 reimbursement)** working end-to-end against a real channel on Base Sepolia. The channel remains the onchain ETH sponsor; x402 is the offchain reimbursement mechanism the API verifies before submit and captures only after successful execution.
@@
-| I2 | The API never holds end-user funds. | x402 settlement is peer-to-peer (client → channel-designated recipient) via EIP-3009 authorization, verified by the API but settled in the same tx or before tx submit. |
+| I2 | The API never holds end-user funds. | The API validates x402 authorization offchain and captures reimbursement only after successful onchain execution. The API never custody-holds user balances. |
@@
-5. x402 middleware: verify payment proof (EIP-3009 signed authorization) covers quote + API fee. If insufficient, respond `402` with challenge. On success, capture proof.
-6. API: settle x402 (submit `transferWithAuthorization` OR include in the same multicall with the tagging tx — **v1 uses pre-settlement**: API submits the USDC authorization first, waits for receipt, then submits tagging tx).
-7. API: submit `channel.applyTagsFor([rawInput], agentAddress)` from `ETS_CHANNEL_API_KEY`. (Channel must have installed `AgentAccessPlugin` which allows this submitter.)
-8. API: wait for tx receipt → return `{ txHash, taggingRecordId, quote, paymentProof }`.
+5. API: verify x402 authorization covers the quote and designated payee, but do **not** capture yet.
+6. API: verify the channel's ETH balance can currently cover protocol + plugin fees and that policy spend caps permit this request.
+7. API: submit `channel.applyTagsAuthorized(...)` from an authorized API submitter.
+8. On successful receipt, enqueue payment capture and return `payment.status = "capturing"` or `"captured"` depending on completion within the response budget.
+9. If the tag tx fails, do not capture x402 payment.
@@
-| T5 | Malicious channel drains agent funds via inflated plugin fees. | Quote is returned *before* settlement. Client compares quote to their willingness-to-pay. Agent MUST verify `quote.totalWei <= max_willing`. API enforces a sanity ceiling (`MAX_QUOTE_WEI`) per request at the gateway level to block obviously abusive channels — configurable per env. |
+| T5 | Malicious or misconfigured channel overcharges agents. | Quote is returned before execution; the signed request and x402 authorization both bind a max fee ceiling. Requests are rejected if recomputed fees exceed that ceiling. |
+| T9 | Channel balance is depleted after quote but before submit. | Pre-submit balance check, typed `CHANNEL_BALANCE_LOW` error, low-balance alert, and no payment capture on failure. |
```

### 3. Add a durable operation ledger and asynchronous completion model

**Analysis and rationale**

Returning `504` for a timed-out chain write is not reliable enough. A write can be:

- not submitted,
- submitted but not yet mined,
- mined but not yet observed by the API instance,
- mined and then still pending payment capture or index wait.

Without durable operation state, retries can double-submit or mislead clients. The API should use a small operation ledger backed by durable storage:

- `received`,
- `authorized`,
- `submitted`,
- `confirmed`,
- `capture_pending`,
- `captured`,
- `index_pending`,
- `completed`,
- `failed`,
- `submission_unknown`.

`POST /tag` should return either:

- `200` with a completed result, or
- `202` with an `operationId` when confirmation or capture is still pending.

`GET /operations/{id}` becomes the recovery and observability surface. This also gives coding agents a crisp state machine instead of ad hoc retry logic.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-| `POST` | `/channels/{channelId}/tag` | Execute against specific channel. |
+| `POST` | `/channels/{channelRef}/tag` | Execute against a specific channel. Returns `200` on completion or `202` with an operation handle. |
+| `GET`  | `/operations/{operationId}` | Retrieve durable request state, tx hash, payment capture status, and indexing status. |
@@
-| submit | `writeContract` via viem. For x402: `channel.applyTagsFor(...)` from `ETS_CHANNEL_API_KEY`. For sponsored: `channel.applyTagsForAuthorized(...)` with the signature. | 502 `ONCHAIN_REVERT` (decoded revert reason), 504 on timeout. |
-| index | (Optional) await subgraph indexing of the new tagging record, up to 10s budget. Gate behind `?waitForIndex=true`. | 200 with `indexed=false` if deadline missed. |
-| respond | Assemble `TagResponse`. Emit structured log + OTel span end. | — |
+| submit | Create or resume an operation record, then submit `applyTagsAuthorized(...)`. | Typed failure or `submission_unknown` state on transport ambiguity. |
+| confirm | Poll receipt within a bounded budget. | `202` with operation state if confirmation exceeds budget. |
+| capture | For x402, capture payment after successful receipt via an idempotent worker. | `payment.status = capture_pending` if not finished inside the request budget. |
+| index | Optionally wait for subgraph indexing, but never block final operation state. | `index.status = pending` if lag exceeds budget. |
+| respond | Return `200` or `202` with `operationId`, `txHash?`, `payment.status`, and `index.status`. | — |
@@
-### 6.2 Idempotency
+### 6.2 Idempotency and operation state
@@
-Keyed by `X-Idempotency-Key` (client-supplied UUID) + channelId + body hash. Stored for 24h. Repeated requests return the cached response. Mandatory for `POST /tag`.
+Keyed by `X-Idempotency-Key` + `channelRef` + body hash. Stored in a durable operation ledger for at least 24h. Repeated requests return the current operation state, not a best-effort recomputation. Mandatory for `POST /tag`.
@@
-| RPC `writeContract` | **0 retries** by default. | A write is not idempotent unless the nonce is fixed. On timeout → return `504` and let the client retry via `X-Idempotency-Key`. |
+| RPC `writeContract` | **0 automatic resubmits**. | On ambiguous transport failure, persist `submission_unknown`, stop, and require clients to poll `GET /operations/{id}` rather than blind-retry a write. |
```

### 4. Remove implicit default-channel behavior and unsupported numeric lookup

**Analysis and rationale**

The draft currently assumes:

- default `/tag` and `/quote` routes resolve to an implicit ETS Reference Channel,
- `{channelId}` can be a numeric id resolved onchain.

Neither is a good fit for the current repo:

- there is no obvious onchain numeric channel lookup surface,
- ETS already has design guidance elsewhere to avoid implicit network/channel selection,
- explicit channel identity makes request signing, caching, and replay protection much simpler.

For v1, the API should require an explicit channel reference every time. Support only:

- checksummed address, or
- registered channel name resolved via `getChannelAddressFromName(...)`.

That also keeps SDK and REST semantics aligned.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-1. **Uniform channel-scoped HTTP surface** (`POST /tag`, `POST /quote`, `GET /capabilities`) with channel-scoped variants (`POST /channels/{channelId}/*`).
+1. **Uniform channel-scoped HTTP surface** with explicit channel references only (`POST /channels/{channelRef}/tag`, `POST /channels/{channelRef}/quote`, `GET /channels/{channelRef}/capabilities`).
@@
-| `GET`  | `/capabilities` | Default (ETS Reference Channel) capabilities. |
-| `GET`  | `/channels/{channelId}/capabilities` | Per-channel capabilities. |
-| `POST` | `/quote` | Dry-run quote against default channel. |
-| `POST` | `/channels/{channelId}/quote` | Per-channel quote. |
-| `POST` | `/tag` | Execute tagging against default channel (ETS Reference Channel). |
-| `POST` | `/channels/{channelId}/tag` | Execute against specific channel. |
+| `GET`  | `/channels/{channelRef}/capabilities` | Per-channel capabilities. |
+| `POST` | `/channels/{channelRef}/quote` | Per-channel quote. |
+| `POST` | `/channels/{channelRef}/tag` | Execute against a specific channel. |
@@
-`{channelId}` accepts either a numeric id (resolved via `ETSAccessControls.channelByNumericId`) **or** a checksummed address. Default `/tag` and `/quote` resolve to the ETS Reference Channel (constant address per chain).
+`{channelRef}` accepts either a checksummed address or a registered channel name resolved via `ETSAccessControls.getChannelAddressFromName(...)`. v1 has no implicit default channel route and no numeric channel lookup.
```

### 5. Narrow v1 to `applyTags` only and remove semantic stubs

**Analysis and rationale**

The current draft says `appendTags` is stubbed at the HTTP layer but will actually execute against the existing `applyTags` path. That is a semantic footgun:

- the onchain surface already distinguishes `applyTags`, `replaceTags`, and `removeTags`,
- the draft does not establish what `appendTags` means relative to existing ETS behavior,
- stubbing it anyway creates a misleading public API contract.

The v1 plan should explicitly support only one state-changing action: `applyTags`. If ETS later wants `replaceTags`, `removeTags`, or a separate `appendTags` abstraction, that should be a follow-up ADR with explicit mapping to contract behavior.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-- **Appending tags (`appendTags`)** and **`quote` simulation for plugin-fee plugins** in v1 are stubbed at the HTTP layer but execute against the existing `applyTags` path. Distinct `appendTags` semantics (vs. `applyTags` / `replaceTags`) remain as a clarification task — see §13 open questions.
+- **Only `applyTags` is in scope for v1.** `replaceTags`, `removeTags`, and any separate `appendTags` HTTP surface are deferred until ETS defines stable protocol-to-HTTP semantics.
@@
-export type ChannelAction = "tagTarget" | "appendTags" | "quote";
+export type ChannelAction = "applyTags" | "quote";
@@
-1. **`appendTags` semantics** — PRD distinguishes `tagTarget` from `appendTags`; onchain we have `applyTags` (adds) / `replaceTags` (replaces) / `removeTags`. Confirm mapping:
-   - `tagTarget` → `applyTags`
-   - `appendTags` → also `applyTags`? Or `replaceTags`? (likely `applyTags`, making them synonyms — candidate to collapse to one action in v1.1.)
+1. **Post-v1 action expansion** — `replaceTags`, `removeTags`, and any distinct `appendTags` HTTP surface require a follow-up ADR that maps each public action to exact onchain behavior and quote semantics.
```

### 6. Use a canonical request envelope with fee ceilings and correct types

**Analysis and rationale**

The current `RequestContext` is underspecified for a signed, replay-safe API:

- `signature` fields are typed as `HexAddress`, which is not correct,
- the signed payload does not bind a max fee ceiling,
- the plan does not define canonical URI/tag hashing rules,
- `requestId` only lives in headers even though signed flows need a body-level stable identifier,
- quote HMAC alone is not enough if fees drift between quote and submit.

The revised plan should define one canonical `AuthorizedTagRequest` envelope and hash algorithm. That envelope should bind:

- `requestVersion`,
- `channel`,
- `action`,
- `tagger`,
- `inputsHash`,
- `maxTotalFeeWei`,
- `deadline`,
- `nonce`,
- `chainId`,
- `clientRequestId`.

That gives agents, backend signers, and onchain validation a stable contract.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-export type HexAddress = `0x${string}`;
-export type Hex32 = `0x${string}`;
+export type HexAddress = `0x${string}`;
+export type Hex = `0x${string}`;
+export type Hex32 = `0x${string}`;
@@
-export interface RequestContext {
-  channelId: HexAddress;           // always resolved to address before hitting orchestrator
-  action: ChannelAction;
-  subject: HexAddress;             // the tagger (end user) the tags are attributed to
-  payer: HexAddress;               // who pays: agent (x402) or channel (sponsored)
-  authorizationMode: AuthorizationMode;
-  paymentMode: PaymentMode;
-  viaAgent: boolean;
-  // action-specific payload
-  rawInput: {
-    targetURI: string;
-    tagStrings: string[];
-    recordType: string;
-  };
+export interface AuthorizedTagRequest {
+  requestVersion: 1;
+  channel: HexAddress;
+  action: "applyTags";
+  tagger: HexAddress;
+  inputs: Array<{
+    targetURI: string;
+    tagStrings: string[];
+    recordType: string;
+  }>;
+  clientRequestId: string;
+  maxTotalFeeWei: string;
+  deadline: number;
+  nonce: string;
+  chainId: 8453 | 84532;
+}
@@
-  channelSignature?: {
-    signer: HexAddress;
-    signature: HexAddress;
-    deadline: number;
-    nonce: string;
-  };
+  channelSignature?: {
+    signer: HexAddress;
+    signature: Hex;
+  };
 }
@@
-| quote | `ets.computeTaggingFeeFromRawInput(...)` + channel plugin fees via `computePluginFees` view. Quote is valid for **60s** (signed with HMAC, returned to client). | 400 `QUOTE_INVALID` / 410 `QUOTE_EXPIRED`. |
+| quote | Canonicalize inputs, compute fees, and return `{ quoteId, requestHash, expiresAt, maxTotalFeeWei }`. The submit path rejects any request whose recomputed total exceeds `maxTotalFeeWei`. | 400 `QUOTE_INVALID` / 410 `QUOTE_EXPIRED`. |
```

### 7. Make onchain state the source of truth for enforcement; use the subgraph only for enrichment

**Analysis and rationale**

The original plan is close here, but it still leans too hard on subgraph-driven capabilities and indexing in the request lifecycle.

For safety-critical decisions, the write path should consult live onchain state only:

- paused,
- locked,
- API mode enabled,
- authorized signers,
- submitter allowlist,
- spend caps and request limits.

The subgraph is still useful, but only for:

- discovery-friendly metadata,
- analytics,
- explorer views,
- historical policy timelines.

That keeps eventual consistency out of the authorization path and makes outages easier to reason about.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-5. **Capabilities discovery** so the explorer and third parties can list which channels accept API traffic and on what terms.
+5. **Capabilities discovery** so the explorer and third parties can list which channels accept API traffic and on what terms, with live safety-critical fields read onchain and subgraph metadata layered on top.
@@
-### 3.3 Explorer / subgraph signals
+### 3.3 Explorer / subgraph signals
@@
-New subgraph entity: `ChannelApiConfig { channel, apiEnabled, agentAccessEnabled, actions[], signers[] }`. Surfaced in `/channels/{channelId}/capabilities`.
+New subgraph entities are optional and analytics-oriented. The API's capabilities endpoint must read live policy state from chain and may enrich the response with subgraph-backed metadata such as `channelName`, owner, creator, and historical counters.
@@
-| readyz | Readiness. Checks RPC reachability + subgraph cursor lag. |
+| readyz | Readiness. Checks RPC reachability, durable store reachability, and signer/key availability. Subgraph lag is reported as degraded metadata, not a hard-down condition for writes. |
```

### 8. Harden security and privacy around the submitter key, signer lifecycle, and logging

**Analysis and rationale**

The current threat model understates the blast radius of an API submitter compromise if that submitter can spend channel balances.

The revised plan should include:

- KMS/HSM-backed transaction signing in staging/prod,
- an onchain submitter allowlist per channel,
- per-request and per-window spend caps enforced onchain,
- signer expiry and rotation events,
- a separate emergency `disableSubmitter(...)` path,
- redaction of signatures and payment authorizations from logs at all levels.

Privacy is not mostly about PII here. It is about preventing replay material and payment authorizations from leaking into logs, traces, or artifacts.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-| T3 | Submitter key compromise (`ETS_CHANNEL_API_KEY`). | Key has zero AccessControls roles. Worst case: attacker burns gas paid from API treasury. Rotate via key manager; key never has the ability to toggle channel flags. |
+| T3 | Submitter key compromise (`ETS_CHANNEL_API_KEY`). | Submitters are channel-allowlisted onchain and bounded by per-request/per-window spend caps. In staging/prod, signing uses KMS/HSM rather than a raw env private key. Emergency removal of a submitter disables new writes without redeploying the API. |
@@
-- `ETS_CHANNEL_API_KEY` (new) — hex private key, stored in `.env.local` for dev, secrets manager in staging/prod. Never in `.env` or git.
+- `ETS_CHANNEL_API_KEY` (new) — local-dev only. In staging/prod use a remote signer or KMS key reference; raw private keys are not mounted into the app container.
@@
-- No request bodies in logs at `info` level — only hashes. Full bodies at `debug` level with PII scrubbing. Secrets never logged.
+- No request bodies in logs at any level. Persist only canonical request hashes, fee ceilings, channel refs, tx hashes, and operation IDs. Signatures, x402 authorizations, and raw headers are always redacted.
@@
-  message: string;                     // human string, no stack
+  message: string;                     // human string, no stack
   reason?: Record<string, unknown>;    // structured context
   requestId: string;                   // correlation id
+  operationId?: string;                // durable handle when recovery is required
 }
```

### 9. Add batching and shared-state production behavior for performance and scale

**Analysis and rationale**

The plan says the API is for autonomous agents and channel backends, but it only really describes a single-record write path. ETS already has batching concepts, and v1 will be easier to scale if the public contract supports multiple inputs in one authorized request.

At the same time, the current rate-limit section still relies on in-memory buckets. That is fine for local dev and wrong for multi-instance staging/prod.

I recommend:

- `inputs[]` as a first-class part of the request surface,
- per-request caps on record count and tag count,
- `applyTagsAuthorized(...)` accepting arrays,
- preflight and capabilities staticcalls batched through `multicall`,
- a shared durable backing store for rate limits and idempotency in staging/prod.

This aligns better with ETS's throughput orientation and keeps performance work from becoming a post-v1 retrofit.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-  limits: { maxTagsPerRequest: number };
+  limits: {
+    maxRecordsPerRequest: number;
+    maxTagsPerRecord: number;
+    maxTagsPerRequest: number;
+  };
@@
-- Per-channel (agent-paid): governed by the channel's plugin (`maxTagsPerRequest`). Default cap: `5 tags/request`, `30 requests/channel/minute`.
+- Per-channel: governed by live onchain policy (`maxRecordsPerRequest`, `maxTagsPerRecord`, `maxTagsPerRequest`) plus API-side shared quotas.
@@
-- All enforced via in-memory token bucket (redis-backed in prod). Exceeding → `429` with `Retry-After`.
+- Local dev may use in-memory buckets. Staging/prod must use a shared durable backing store for rate limits and idempotency so multiple instances enforce the same quotas. Exceeding → `429` with `Retry-After`.
@@
-Load target for v1: **200 rpm sustained**, **600 rpm burst** for 60s.
+Load target for v1: **200 rpm sustained**, **600 rpm burst** for 60s, with request bodies up to the configured batch limit and at least two API instances behind a load balancer.
```

### 10. Deepen testing, rollout safety, and coding-agent implementation guidance

**Analysis and rationale**

The current test plan is good, but it needs more failure-mode depth and more repo-specific implementation guidance:

- contracts in this repo currently require Node 22 for test/compile flows,
- the app runtime is still Node 20,
- the draft proposes a custom `silent-failure-hunter` lint rule even though the repo uses Biome and no existing custom lint infrastructure is described,
- the rollout plan needs canary, shadow mode, alerts, runbooks, and a crisp rollback matrix.

The revised plan should explicitly cover:

- contract fuzz and invariant tests,
- replay and canonicalization property tests,
- multi-instance idempotency tests,
- ambiguous submit and crash-recovery tests,
- reorg-sensitive receipt/index tests,
- x402 capture worker tests,
- canary rollout on one channel first,
- low-balance, stuck-operation, capture-failure, RPC-failover, and signer-rotation alerts,
- exact commands and runtime versions for coding agents.

```diff
--- a/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
+++ b/docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md
@@
-- Environment:
--  - Language / runtime: **TypeScript**, Node.js **v20.19.4** (fnm default), workspace-scoped where needed.
+- Environment:
+  - API app runtime: **TypeScript**, Node.js **v20.19.4**.
+  - Contracts toolchain: **Node 22** for Hardhat 3 compile/test/deploy flows in `packages/contracts/`.
@@
-Unit:
+Unit:
 - `AgentAccessPlugin`: default state is `apiEnabled=false`; only channel owner can toggle; `isActionEnabled` returns false by default; `addSigner` / `removeSigner` are gated; events fire.
-- `applyTagsForAuthorized`: rejects expired deadline, invalid signature, unauthorized signer, reused nonce; succeeds with valid signer; increments nonce; channel balance debited by protocol fee + plugin fees.
+- `ChannelApiPolicyPlugin`: default state is locked down; submitter allowlist, spend caps, signer expiry, and request-size limits are enforced.
+- `applyTagsAuthorized`: rejects expired deadline, invalid signature, unauthorized signer, unauthorized submitter, reused nonce/request hash, fee-ceiling breaches, and spend-cap breaches; succeeds with valid authorization and active hooks.
+- Fuzz/property tests cover canonical request hashing, tag ordering rules, quote ceilings, and replay protection.
@@
-### 10.3 API integration tests (Vitest, against Anvil fork)
+### 10.3 API integration tests (Vitest, against Anvil fork)
@@
-12. Subgraph lag: `waitForIndex=true` returns `indexed:false` after 10s.
+12. Subgraph lag: operation reaches `confirmed` while `index.status = pending`.
+13. API crash after submit but before response: repeated `X-Idempotency-Key` resumes the same operation.
+14. Two API instances receive the same idempotency key concurrently: only one onchain submission occurs.
+15. x402 capture fails after successful tag tx: operation is marked `capture_pending` / `capture_failed`, alert fires, and no duplicate capture occurs.
@@
-Lint rule: any `catch` that does not either (a) re-throw or (b) map to a typed `ChannelApiError` is a CI failure. A dedicated `silent-failure-hunter` pass runs on all PRs touching `apps/channel-api/`.
+CI rule: all public error paths must map to a typed `ChannelApiError`, enforced by unit tests, integration fixtures, and code review. Do not introduce a net-new custom linter unless the repo first adopts a supported lint extension path.
@@
-### 11.2 Migration strategy
+### 11.2 Migration strategy
@@
-2. **S1** (week 3): API service scaffold + schema types + capabilities endpoint wired to Base Sepolia. No `/tag`.
-3. **S2** (week 4): sponsored `/tag` path end-to-end on Base Sepolia. ETS Reference Channel opts in first.
-4. **S3** (week 5): x402 `/tag` path end-to-end. Mock facilitator in staging, Coinbase facilitator on Sepolia.
-5. **S4** (week 6): load test, observability dashboards, explorer "x402 Enabled" column, production deploy of staging. **Mainnet is still dark** (prod flag off) until ops sign-off.
+2. **S1**: onchain policy plugin + unified authorized channel method, full contract tests, no API writes yet.
+3. **S2**: API scaffold + durable operation store + capabilities + quote, plus shadow-mode request simulation against Base Sepolia.
+4. **S3**: sponsored path canary on a single channel, alerts and rollback runbook live before general enablement.
+5. **S4**: x402 reimbursement path with post-success capture worker, canary on Base Sepolia only.
+6. **S5**: multi-instance load test, observability dashboards, explorer capability surfacing, staged production rollout with `CHANNEL_API_ENABLED=false` by default.
@@
-8. Rollback procedure: turning `apiEnabled=false` onchain (channel owner) **and** flipping `CHANNEL_API_ENABLED=false` (ops) both independently disable the path for that channel / all channels respectively, without any residual side effects.
+8. Rollback procedure includes four independent levers: flip `CHANNEL_API_ENABLED=false`, disable a channel's `apiEnabled`, remove the active API submitter from onchain policy, and pause background payment capture. All four are covered by a tested runbook.
```

## Net Effect of the Revisions

If you apply the changes above, the plan becomes:

- more honest about the payment model,
- compatible with the current `ETSChannel` contract behavior,
- safer under ambiguous write failures,
- clearer for coding agents to implement in parallel,
- easier to operate and roll back,
- less likely to publish an API surface ETS will have to rename immediately after v1.

That is the version I would hand to an implementation team.
