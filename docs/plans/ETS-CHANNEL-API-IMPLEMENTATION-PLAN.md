# ETS Channel API — Implementation Plan (v1)

**Source PRD:** `ets_channel_api_prd_v1.md` (not in this repository)
**Status:** Draft — ready for multi-agent execution
**Owner:** ETS Core
**Target start:** 2026-04-21
**Target v1 cut:** 2026-06-02 (6 weeks)

---

## 0. Meta

- **Project:** ETS Channel API
- **Target users:** Autonomous agents (x402 payers), channel operators running consumer apps (sponsored flows), internal services (observatory, tagcaster, explorer) that need a uniform tagging entrypoint.
- **Problem:** Today, tagging requires a direct onchain write through a specific channel contract. Agents and app backends cannot transact against ETS without custom per-channel plumbing. There is no uniform HTTP surface, no standard authorization model, and no pay-per-request path for agents who lack pre-existing trust with a channel.
- **Constraints:**
  - Must not weaken the onchain invariant: *channel funds are only spent when authorization is verifiable by the channel contract or an installed plugin.*
  - Must work with the existing `ETSChannel` beacon proxy and plugin architecture (no breaking ABI changes to `IETSChannel`). Additions only via new plugin(s) and optional new functions behind feature flags.
  - Must support localhost / Base Sepolia / Base mainnet in parity.
  - Keys are role-separated (`ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`, `ETS_PROCESSOR_KEY`). The API never holds user funds or private keys on behalf of end users.
  - Must co-exist with the existing relay path (`applyTagsFor*`) used by the processor today.
- **Environment:**
  - Language / runtime: **TypeScript**, Node.js **v20.19.4** (fnm default), workspace-scoped where needed.
  - Web framework: **Fastify 5** (lightweight, first-class schema validation, plays nicely with x402 middleware). *Not* Next.js — this is a pure API service.
  - Chain libs: **viem 2.x** (per project migration direction). Do **not** add new ethers usage.
  - Contracts: Solidity **0.8.12**, Hardhat 3, Ignition.
  - Payment protocol: **x402** (HTTP 402 + EIP-3009 USDC on Base). Use the `x402` reference middleware from Coinbase when available; otherwise implement the subset specified below.
  - Observability: OpenTelemetry (traces + metrics), structured pino logs, existing ETS Observatory for flow correlation.
  - Deployment: standalone app at `apps/channel-api/`. Hosted same way as `apps/data-api` (see infrastructure/CLAUDE.md).

---

## 1. Goals / Non-Goals

### Goals (v1)

1. **Uniform channel-scoped HTTP surface** (`POST /tag`, `POST /quote`, `GET /capabilities`) with channel-scoped variants (`POST /channels/{channelId}/*`).
2. **Agent-paid flow (x402)** working end-to-end against a real channel on Base Sepolia. Agent pays USDC per request via x402; request executes only if payment is verified and channel has `agentAccessEnabled`.
3. **Channel-sponsored flow** with a verifiable authorization model: the channel's backend signs a `RequestContext`, the API submits the tagging transaction via the channel's existing relay function (`applyTagsFor` / `applyTagsForMany`), and the signature is checked against an onchain-registered signer *before* the tx is submitted.
4. **Onchain enablement flags** (`apiEnabled`, `agentAccessEnabled`) stored in a new channel plugin so the protocol layer — not the API — is the source of truth for what a channel permits.
5. **Capabilities discovery** so the explorer and third parties can list which channels accept API traffic and on what terms.
6. **No silent fallbacks** — every rejection is an explicit, typed error with an actionable `reason`.
7. **Instrumentation**: every request traces cleanly across API → onchain preflight → payment → tx submit → subgraph indexing, with correlation IDs flowing through the ETS Observatory.

### Non-Goals (v1)

- **Tagger-funded balances / internal credit ledger.** Deferred per PRD §12.
- **Delegation / session keys / gasless for end users beyond channel-sponsored.**
- **Replacing the existing processor-driven `applyTagsForManyBestEffort` path.** The processor keeps its current job queue. The API does *not* replace it; it sits alongside as a synchronous, authorization-gated entrypoint.
- **Fiat on-ramps for x402.** We accept USDC on Base only.
- **SDK wrapper.** The API is REST-first. An SDK is a post-v1 concern; viem + typed schemas are sufficient (consistent with the existing "no SDK" decision — see `feedback_no_sdk_decision.md`).
- **Appending tags (`appendTags`)** and **`quote` simulation for plugin-fee plugins** in v1 are stubbed at the HTTP layer but execute against the existing `applyTags` path. Distinct `appendTags` semantics (vs. `applyTags` / `replaceTags`) remain as a clarification task — see §13 open questions.

---

## 2. Architecture

### 2.1 Components

```
┌───────────────────────────────┐        ┌────────────────────────────┐
│        Client / Agent         │        │  Channel Backend (signer)  │
│  (x402-capable HTTP client)   │        │                            │
└──────────────┬────────────────┘        └──────────────┬─────────────┘
               │ HTTP + x402 header                      │ EIP-712 signed
               │                                         │ RequestContext
               ▼                                         ▼
        ┌──────────────────────────────────────────────────────┐
        │               apps/channel-api (Fastify)             │
        │                                                      │
        │  ┌──────────────┐ ┌────────────────┐ ┌────────────┐  │
        │  │ x402         │ │ channel-signed │ │ intake +   │  │
        │  │ middleware   │ │ verifier       │ │ routing    │  │
        │  └──────┬───────┘ └────────┬───────┘ └─────┬──────┘  │
        │         │ payment proof    │ signature     │         │
        │         ▼                  ▼               ▼         │
        │  ┌────────────────────────────────────────────────┐  │
        │  │          Request Orchestrator                  │  │
        │  │  1. Resolve channel                            │  │
        │  │  2. Onchain preflight (capabilities, quote)    │  │
        │  │  3. Resolve payment mode                       │  │
        │  │  4. Verify authorization                       │  │
        │  │  5. Submit tx via viem (or reject)             │  │
        │  │  6. Emit telemetry + return response           │  │
        │  └───────────────┬────────────────────────────────┘  │
        └──────────────────┼────────────────────────────────────┘
                           │ viem writeContract
                           ▼
             ┌─────────────────────────────────────┐
             │            Base (L2)                │
             │                                     │
             │  ┌──────────────┐   ┌────────────┐  │
             │  │ ETSChannel   │──▶│   ETS      │  │
             │  │ (+ plugins)  │   │   Core     │  │
             │  └──────────────┘   └────────────┘  │
             │                                     │
             │  ┌────────────────────────────────┐ │
             │  │ AgentAccessPlugin (new, v1)    │ │
             │  │  - apiEnabled                  │ │
             │  │  - agentAccessEnabled          │ │
             │  │  - authorizedSigners[]         │ │
             │  │  - isActionEnabled(bytes32)    │ │
             │  │  - validateRequest(...)        │ │
             │  └────────────────────────────────┘ │
             └─────────────────────────────────────┘
                           │
                           ▼
             ┌─────────────────────────────┐
             │   Subgraph (data-api)       │
             │   + ETS Observatory flow    │
             └─────────────────────────────┘
```

### 2.2 Boundaries and invariants

| # | Invariant | Enforcement |
|---|-----------|-------------|
| I1 | A request only executes onchain if the **channel contract** considers it authorized. | `AgentAccessPlugin.validateRequest(...)` is called as a `staticcall` in preflight **and** the actual tx is a call into `applyTagsFor(...)` gated by channel ownership or plugin-checked signer. |
| I2 | The API never holds end-user funds. | x402 settlement is peer-to-peer (client → channel-designated recipient) via EIP-3009 authorization, verified by the API but settled in the same tx or before tx submit. |
| I3 | The API submitter wallet is **distinct** from `ETS_PLATFORM_KEY` / `ETS_PROCESSOR_KEY` / `ETS_DEPLOYER_KEY`. | New role: `ETS_CHANNEL_API_KEY`. Holds only enough gas to submit; never granted any ETS AccessControls role. |
| I4 | No silent fallback. | Every error path returns a typed error. No implicit demotion from sponsored → agent-paid or vice versa. |
| I5 | Channel funds cannot be spent without contract-verifiable authorization. | Sponsored flow uses `applyTagsFor` which is `onlyOwner` on the channel. The API submitter must either be the channel owner (bad: concentrates risk) **or** use a new `applyTagsForAuthorized(...)` path (see §3) that checks an EIP-712 signature from an authorized signer registered in `AgentAccessPlugin`. v1 ships **the latter**. |
| I6 | Per-channel opt-in is mandatory. | `apiEnabled = false` by default. A channel owner must explicitly toggle it. Capabilities endpoint reflects this. |

### 2.3 Data flow — three canonical paths

#### Path A — Agent-paid (x402) `applyTags`

1. Agent → `POST /channels/{id}/tag` (no auth header, just x402 payment header or 402 challenge flow).
2. API: resolve channel address from `{id}` (numeric channel id or address).
3. API: `staticcall` `AgentAccessPlugin.isActionEnabled(channel, keccak256("tagTarget"))` and `agentAccessEnabled(channel)`. If either is false → **402** or **403** with typed error.
4. API: compute quote via `ets.computeTaggingFeeFromRawInput(...)` + channel plugin fees.
5. x402 middleware: verify payment proof (EIP-3009 signed authorization) covers quote + API fee. If insufficient, respond `402` with challenge. On success, capture proof.
6. API: settle x402 (submit `transferWithAuthorization` OR include in the same multicall with the tagging tx — **v1 uses pre-settlement**: API submits the USDC authorization first, waits for receipt, then submits tagging tx).
7. API: submit `channel.applyTagsFor([rawInput], agentAddress)` from `ETS_CHANNEL_API_KEY`. (Channel must have installed `AgentAccessPlugin` which allows this submitter.)
8. API: wait for tx receipt → return `{ txHash, taggingRecordId, quote, paymentProof }`.

#### Path B — Channel-sponsored (channel-signed) `applyTags`

1. Channel backend builds `RequestContext`, signs it EIP-712 with a key registered in `AgentAccessPlugin.authorizedSigners[channel]`.
2. Client → `POST /channels/{id}/tag` with `X-ETS-Channel-Signature` header containing the signed payload.
3. API: verify signature recovers to a currently authorized signer (`validateRequest` staticcall).
4. API: `applyTagsForAuthorized(rawInput, tagger, signature, deadline, nonce)` — new method on `ETSChannel` that checks the signature onchain, increments the signer's nonce, and executes the tag. Channel pays the protocol fee from its balance.
5. Return receipt as in Path A.

#### Path C — Channel-asserted (limited)

Reserved for non-state-changing actions like `/quote`. No onchain write, no payment required, but rate-limited by `channelId + IP + asserted principal`. Useful for pre-flight UX.

### 2.4 Where the code lives

| Concern | Location |
|---------|----------|
| New HTTP service | `apps/channel-api/` |
| Shared types (`RequestContext`, capabilities schema) | `packages/channel-api-types/` (new) |
| New onchain plugin | `packages/contracts/contracts/channels/plugins/AgentAccessPlugin.sol` |
| `applyTagsForAuthorized` | Additive function on `ETSChannel.sol` (or on a companion module called via plugin hook — **decision: add it directly to `ETSChannel` behind a storage-isolated init, to avoid a multi-hop call path**). |
| Ignition module for plugin deploy | `packages/contracts/ignition/modules/AgentAccessPlugin.ts` |
| Tests: contracts | `packages/contracts/test/AgentAccessPlugin.test.ts` |
| Tests: API integration | `apps/channel-api/test/integration/` |
| Tests: E2E | `scripts/e2e/channel-api-e2e.ts` |
| Subgraph changes | `apps/data-api/src/mappings/channel.ts` — index `RequestAuthorized` / `SignerRegistered` events |
| Observatory collectors | `apps/ets-observatory/src/collectors/channel-api.ts` |
| Docs | `docs/architecture/sequences/channel-api-*.mmd`, `apps/channel-api/README.md`, `apps/channel-api/SPEC.md` |

---

## 3. Onchain changes

### 3.1 `AgentAccessPlugin` (new)

Implements **both** `IAccessGatePlugin` (so it can block unauthorized tagging as a hook) **and** a new `IAgentAccessPlugin` view surface that the API reads offchain.

```solidity
// packages/contracts/contracts/channels/interfaces/IAgentAccessPlugin.sol
interface IAgentAccessPlugin {
    // Enablement
    function apiEnabled(address channel) external view returns (bool);
    function agentAccessEnabled(address channel) external view returns (bool);
    function isActionEnabled(address channel, bytes32 action) external view returns (bool);

    // Authorization
    function isAuthorizedSigner(address channel, address signer) external view returns (bool);
    function signerNonce(address channel, address signer) external view returns (uint256);

    // Rate / policy (optional v1)
    function maxTagsPerRequest(address channel) external view returns (uint32);

    // Authorization events (indexed by subgraph)
    event ApiEnabledChanged(address indexed channel, bool enabled);
    event AgentAccessChanged(address indexed channel, bool enabled);
    event ActionToggled(address indexed channel, bytes32 indexed action, bool enabled);
    event SignerAdded(address indexed channel, address indexed signer);
    event SignerRemoved(address indexed channel, address indexed signer);
    event RequestAuthorized(address indexed channel, address indexed signer, bytes32 indexed requestHash, uint256 nonce);
}
```

**Owner-only setters** (called by channel owner): `setApiEnabled`, `setAgentAccessEnabled`, `setAction`, `addSigner`, `removeSigner`, `setMaxTagsPerRequest`.

**Access-gate hook**: when installed as `ACCESS_GATE`, rejects tagging actions if `apiEnabled == false` *and* `msg.sender == ETS_CHANNEL_API_KEY submitter`. (For owner-initiated tags, it's a pass-through — it does not replace existing gates.)

Storage in plugin's own contract keyed by `channel` (consistent with singleton pattern in `PLUGINS.md`). No changes to `ETSChannelPluginStorage`.

### 3.2 `ETSChannel.applyTagsForAuthorized` (new)

```solidity
/// @notice Apply tags on behalf of an authenticated off-chain signer.
/// @dev Verifies an EIP-712 signature against AgentAccessPlugin's authorized signers.
///      Channel pays protocol fee from its own balance. Nonce prevents replay.
function applyTagsForAuthorized(
    IETS.TaggingRecordRawInput calldata rawInput,
    address payable tagger,
    bytes calldata signature,
    uint256 deadline,
    uint256 nonce
) external whenNotPaused nonReentrant;
```

- EIP-712 domain: `name = "ETSChannel"`, `version = "1"`, `chainId`, `verifyingContract = channel address`.
- Message: `TagRequest(address tagger, bytes32 rawInputHash, uint256 deadline, uint256 nonce)`.
- `rawInputHash = keccak256(abi.encode(rawInput.targetURI, keccak256(concatTags), rawInput.recordType))`.
- Calls `IAgentAccessPlugin.isAuthorizedSigner(address(this), recovered)`; reverts if false.
- Increments `signerNonce(channel, signer)` via plugin call.
- Emits `RequestAuthorized(channel, signer, keccak256(message), nonce)`.
- Delegates execution to internal `_applyTags(rawInput, tagger, ets.taggingFee(), true)` — **plugins still run** (Before, Fee, After all fire, so fee plugins still collect). Channel funds the protocol fee.
- This function is **not** `onlyOwner`. It's safe because authorization is plugin-verified and channel funds can only leave via `withdrawETH` / protocol fee / plugin fees.

### 3.3 Explorer / subgraph signals

New subgraph entity: `ChannelApiConfig { channel, apiEnabled, agentAccessEnabled, actions[], signers[] }`. Surfaced in `/channels/{channelId}/capabilities`.

---

## 4. Data model / schemas

### 4.1 `RequestContext` (HTTP / TypeScript)

```ts
// packages/channel-api-types/src/request-context.ts
export type HexAddress = `0x${string}`;
export type Hex32 = `0x${string}`;

export type ChannelAction = "tagTarget" | "appendTags" | "quote";
export type AuthorizationMode = "x402" | "channel-signed" | "channel-asserted";
export type PaymentMode = "x402" | "channel-sponsored";

export interface RequestContext {
  channelId: HexAddress;           // always resolved to address before hitting orchestrator
  action: ChannelAction;
  subject: HexAddress;             // the tagger (end user) the tags are attributed to
  payer: HexAddress;               // who pays: agent (x402) or channel (sponsored)
  authorizationMode: AuthorizationMode;
  paymentMode: PaymentMode;
  viaAgent: boolean;
  // action-specific payload
  rawInput: {
    targetURI: string;
    tagStrings: string[];
    recordType: string;            // e.g. "tagcaster-cast" / ""
  };
  // authorization material (only one of these is populated, per mode)
  x402Payment?: {
    scheme: "eip3009-usdc-base";
    authorization: Hex32;
    signature: HexAddress;
    validAfter: number;
    validBefore: number;
    amount: string;                // wei-string of USDC smallest unit
    to: HexAddress;                // payment recipient for this channel
  };
  channelSignature?: {
    signer: HexAddress;
    signature: HexAddress;
    deadline: number;
    nonce: string;
  };
}
```

### 4.2 Capabilities schema

```ts
export interface ChannelCapabilities {
  channelId: HexAddress;
  channelName: string;
  apiEnabled: boolean;
  agentAccessEnabled: boolean;
  actions: Record<ChannelAction, boolean>;
  payment: {
    x402: { enabled: boolean; token: "USDC"; chainId: 8453 | 84532; recipient: HexAddress; perTagFee: string; perRequestFee: string };
    sponsored: { enabled: boolean; authorizedSignerCount: number };
  };
  limits: { maxTagsPerRequest: number };
  onchain: { plugin: HexAddress; pluginVersion: string };
}
```

### 4.3 Error response schema

```ts
export interface ChannelApiError {
  code:
    | "CHANNEL_NOT_FOUND"
    | "API_DISABLED"
    | "AGENT_ACCESS_DISABLED"
    | "ACTION_DISABLED"
    | "X402_PAYMENT_REQUIRED"         // 402
    | "X402_PAYMENT_INVALID"
    | "X402_PAYMENT_INSUFFICIENT"
    | "SIGNATURE_INVALID"
    | "SIGNATURE_EXPIRED"
    | "SIGNATURE_REPLAYED"
    | "SIGNER_NOT_AUTHORIZED"
    | "QUOTE_EXPIRED"
    | "ONCHAIN_REVERT"
    | "RATE_LIMITED"
    | "UPSTREAM_UNAVAILABLE"
    | "INTERNAL";
  message: string;                     // human string, no stack
  reason?: Record<string, unknown>;    // structured context
  requestId: string;                   // correlation id
}
```

**Rule:** no 200 response ever contains `{ "success": false }`. A failure is a non-2xx with the above shape.

### 4.4 Success response schema

```ts
export interface TagResponse {
  requestId: string;
  txHash: HexAddress;
  channelId: HexAddress;
  taggingRecordIds: string[];
  quote: { protocolFee: string; pluginFees: string; totalWei: string; tagCount: number };
  payment: { mode: PaymentMode; settlementTxHash?: HexAddress; receiptRef?: string };
  tagger: HexAddress;
  blockNumber: number;
}
```

---

## 5. API surface

All endpoints return `application/json` and accept `application/json`. All requests must include `X-Request-Id` (server generates if absent) and `X-Idempotency-Key` for `POST /tag`.

| Method | Path | Purpose |
|--------|------|---------|
| `GET`  | `/healthz` | Liveness. Returns build sha + chainId. |
| `GET`  | `/readyz`  | Readiness. Checks RPC reachability + subgraph cursor lag. |
| `GET`  | `/capabilities` | Default (ETS Reference Channel) capabilities. |
| `GET`  | `/channels/{channelId}/capabilities` | Per-channel capabilities. |
| `POST` | `/quote` | Dry-run quote against default channel. |
| `POST` | `/channels/{channelId}/quote` | Per-channel quote. |
| `POST` | `/tag` | Execute tagging against default channel (ETS Reference Channel). |
| `POST` | `/channels/{channelId}/tag` | Execute against specific channel. |

`{channelId}` accepts either a numeric id (resolved via `ETSAccessControls.channelByNumericId`) **or** a checksummed address. Default `/tag` and `/quote` resolve to the ETS Reference Channel (constant address per chain).

### 5.1 Rate limits (v1)

- Per-IP global: `60 rpm`.
- Per-channel (agent-paid): governed by the channel's plugin (`maxTagsPerRequest`). Default cap: `5 tags/request`, `30 requests/channel/minute`.
- Per-signer (sponsored): `120 requests/minute`.

All enforced via in-memory token bucket (redis-backed in prod). Exceeding → `429` with `Retry-After`.

---

## 6. Execution flow (detailed)

### 6.1 Request lifecycle

```
intake → resolve channel → preflight → quote → authorize → submit → index → respond
```

Each stage has its own span in the trace.

| Stage | What happens | Failure mode |
|-------|--------------|--------------|
| intake | Validate body against JSON schema. Assign `requestId` + `idempotencyKey`. | 400 `BAD_REQUEST` with field-level reasons. |
| resolve channel | Resolve `{channelId}` to address. Cache (TTL 60s) the tuple `(address, numericId, pluginAddress)`. | 404 `CHANNEL_NOT_FOUND`. |
| preflight | Parallel staticcalls: `apiEnabled`, `agentAccessEnabled`, `isActionEnabled`, `etsChannel.paused()`, `etsAccessControls.isChannelLocked`. | 403 `API_DISABLED` / `AGENT_ACCESS_DISABLED` / `ACTION_DISABLED` / 503 `CHANNEL_PAUSED`. |
| quote | `ets.computeTaggingFeeFromRawInput(...)` + channel plugin fees via `computePluginFees` view. Quote is valid for **60s** (signed with HMAC, returned to client). | 400 `QUOTE_INVALID` / 410 `QUOTE_EXPIRED`. |
| authorize | Per-mode: x402 verify + (optional) settle; or EIP-712 recover + plugin check. | 402 / 401 / 403 family. |
| submit | `writeContract` via viem. For x402: `channel.applyTagsFor(...)` from `ETS_CHANNEL_API_KEY`. For sponsored: `channel.applyTagsForAuthorized(...)` with the signature. | 502 `ONCHAIN_REVERT` (decoded revert reason), 504 on timeout. |
| index | (Optional) await subgraph indexing of the new tagging record, up to 10s budget. Gate behind `?waitForIndex=true`. | 200 with `indexed=false` if deadline missed. |
| respond | Assemble `TagResponse`. Emit structured log + OTel span end. | — |

### 6.2 Idempotency

Keyed by `X-Idempotency-Key` (client-supplied UUID) + channelId + body hash. Stored for 24h. Repeated requests return the cached response. Mandatory for `POST /tag`.

---

## 7. Security & privacy

### 7.1 Threat model

| # | Threat | Mitigation |
|---|--------|-----------|
| T1 | Attacker spoofs sponsored request to drain channel balance. | Signature-gated onchain. Plugin stores `isAuthorizedSigner`. Nonce + deadline prevent replay. |
| T2 | Attacker replays x402 payment authorization across channels. | x402 `authorization` nonce is consumed on first use (EIP-3009 semantics). API also keys idempotency by authorization nonce. |
| T3 | Submitter key compromise (`ETS_CHANNEL_API_KEY`). | Key has zero AccessControls roles. Worst case: attacker burns gas paid from API treasury. Rotate via key manager; key never has the ability to toggle channel flags. |
| T4 | Channel owner toggles `apiEnabled=true` and then an attacker uses the API before the owner expects. | Owner gets an onchain event they can subscribe to; explorer shows status. Default is opt-in. |
| T5 | Malicious channel drains agent funds via inflated plugin fees. | Quote is returned *before* settlement. Client compares quote to their willingness-to-pay. Agent MUST verify `quote.totalWei <= max_willing`. API enforces a sanity ceiling (`MAX_QUOTE_WEI`) per request at the gateway level to block obviously abusive channels — configurable per env. |
| T6 | DoS via spam `/tag` requests (even with 402). | Rate limits (see §5.1). x402 settlement cost disincentivizes spam: each failed-settlement attempt still consumes the agent's authorization window. |
| T7 | Side-channel leakage of `RequestContext` (contains addresses). | TLS everywhere. No request bodies in logs at `info` level — only hashes. Full bodies at `debug` level with PII scrubbing. Secrets never logged. |
| T8 | Replay of captured HTTPS body with valid signature + nonce before onchain consumption. | Nonce is checked onchain at tx time. If a race happens, the second tx reverts — the API surfaces `SIGNATURE_REPLAYED`. |

### 7.2 Secrets handling

- `ETS_CHANNEL_API_KEY` (new) — hex private key, stored in `.env.local` for dev, secrets manager in staging/prod. Never in `.env` or git.
- `X402_FACILITATOR_API_KEY` (if we use Coinbase's facilitator) — same handling.
- HMAC key for signed quotes (`CHANNEL_API_QUOTE_HMAC_KEY`) — rotated monthly, overlap window 24h (old key still accepted).
- All secrets surfaced only via `config.ts` with a single load point; any module importing `process.env.*` directly fails lint.

### 7.3 Privacy

- No PII is collected. Tagger addresses are the only identity.
- Logs retain request bodies for **48h** at `debug` level; aggregated request counts retained for **90d**.
- Explorer only surfaces what's already onchain.

---

## 8. Performance targets

| Metric | Target (p50 / p95 / p99) |
|--------|--------------------------|
| `GET /capabilities` end-to-end | 40ms / 120ms / 250ms |
| `POST /quote` end-to-end | 80ms / 200ms / 400ms |
| `POST /tag` API time excluding onchain wait | 150ms / 400ms / 800ms |
| `POST /tag` including 1 tx receipt on Base Sepolia | 3s / 6s / 10s |
| Capabilities cache hit rate | ≥ 90% steady-state |
| Base Sepolia RPC failure rate | < 0.1% (else circuit-break to secondary RPC) |
| CPU / request | < 5ms userland (Node) |
| Memory per pod | < 512 MB RSS at 200 rpm |

Load target for v1: **200 rpm sustained**, **600 rpm burst** for 60s.

### 8.1 Instrumentation

- **Traces** (OpenTelemetry): `channel_api.request` root span, child spans per stage (§6.1). Trace context propagated onchain via `requestId` embedded in event logs where feasible (`RequestAuthorized.requestHash` = hash that includes `requestId`).
- **Metrics** (Prometheus via OTel exporter):
  - `channel_api_requests_total{route,channel,status}`
  - `channel_api_request_duration_seconds{route,stage}`
  - `channel_api_onchain_revert_total{channel,error_selector}`
  - `channel_api_x402_settlements_total{status}`
  - `channel_api_quote_expiry_total`
  - `channel_api_submitter_balance_wei{address}` (gauge)
- **Logs** (pino, JSON): every request logs `{requestId, channelId, action, mode, status, durationMs, txHash?, reason?}`. Stage transitions at `debug`.
- **Observatory integration**: every `POST /tag` emits a flow event via the existing collector pattern (`apps/ets-observatory/src/collectors/channel-api.ts`, new). The flow dashboard correlates API requestId ↔ onchain tx ↔ subgraph record.

### 8.2 Dashboards

- `Channel API — Overview`: request rate, p95 latency, error breakdown, top channels.
- `Channel API — Onchain`: revert rate by selector, gas spent, submitter balance.
- `Channel API — Payments`: x402 settlement success, amount distribution, failure reasons.

---

## 9. Error handling, retries, and the no-silent-fallback rule

### 9.1 Philosophy

Every failure is **loud**. The API does not "degrade gracefully" by swapping modes, swallowing exceptions, or returning partial data without signaling it.

### 9.2 Retry policy

| Layer | Retries | Notes |
|-------|---------|-------|
| RPC staticcalls | 3 retries, exponential 50ms → 200ms → 800ms | Idempotent. |
| RPC `writeContract` | **0 retries** by default. | A write is not idempotent unless the nonce is fixed. On timeout → return `504` and let the client retry via `X-Idempotency-Key`. |
| Subgraph fetches (indexing wait) | Poll every 500ms up to 10s budget. | Non-fatal if budget exceeded; response carries `indexed: false`. |
| x402 settlement | 1 retry only if failure was network-layer (not `InsufficientAuthorization` / `ExpiredAuthorization`). | |
| Idempotency store writes | Durable write (redis with AOF / postgres). No retries needed; on failure, fail closed. | |

### 9.3 Explicit errors, never fallbacks

- If x402 settlement fails → **402**, never "retry as sponsored".
- If sponsored signer is invalid → **401**, never "retry as x402".
- If subgraph is behind → response carries `indexed: false`, never "pretend indexed".
- If RPC is down → **503** with `UPSTREAM_UNAVAILABLE`, never cached stale onchain state.

Lint rule: any `catch` that does not either (a) re-throw or (b) map to a typed `ChannelApiError` is a CI failure. A dedicated `silent-failure-hunter` pass runs on all PRs touching `apps/channel-api/`.

---

## 10. Test plan

### 10.1 Contracts (Hardhat + Vitest)

Location: `packages/contracts/test/AgentAccessPlugin.test.ts` and additions to `ETSChannel.test.ts`.

Unit:
- `AgentAccessPlugin`: default state is `apiEnabled=false`; only channel owner can toggle; `isActionEnabled` returns false by default; `addSigner` / `removeSigner` are gated; events fire.
- `applyTagsForAuthorized`: rejects expired deadline, invalid signature, unauthorized signer, reused nonce; succeeds with valid signer; increments nonce; channel balance debited by protocol fee + plugin fees.
- Interaction with existing plugins: `ChannelFeePlugin`, `RateLimiterPlugin`, `TagFilterPlugin`, `TargetFilterPlugin`, `TaggerGatePlugin` all still fire on authorized path.

Integration:
- Full Ignition deploy including `AgentAccessPlugin`.
- Install plugin into a fresh channel; flip flags; register signer; produce signature; execute tag.
- Negative: channel paused, channel locked, plugin missing — all revert with expected selectors.

Logging expectations:
- Hardhat test output must include: event name, indexed args, gas used per variant, balance deltas. Use `ets-cli` formatter helpers already in repo.

### 10.2 API unit tests (Vitest)

Location: `apps/channel-api/test/unit/`.

Cover:
- Input validation for every endpoint (golden schemas + property tests on malformed bodies).
- `RequestContext` serialization / deserialization.
- EIP-712 signature verification (test vectors matching the onchain contract).
- x402 middleware: challenge generation, authorization parsing, proof verification (mocked facilitator).
- Error mapping: every known onchain revert selector maps to a typed `ChannelApiError`.
- Idempotency store semantics.

### 10.3 API integration tests (Vitest, against Anvil fork)

Location: `apps/channel-api/test/integration/`.

Harness:
- Boot Anvil fork of Base Sepolia (existing `pnpm anvil:fork:baseSepolia`).
- Deploy full ETS stack via Ignition.
- Start API pointed at local RPC.
- Hit real endpoints with real signatures.

Scenarios (minimum):
1. Capabilities for default channel.
2. Quote happy path.
3. x402 agent-paid happy path (mocked facilitator; real EIP-3009 verification).
4. x402 insufficient authorization.
5. x402 payment valid but channel `agentAccessEnabled=false`.
6. Sponsored happy path.
7. Sponsored with unauthorized signer.
8. Sponsored with expired deadline.
9. Sponsored with reused nonce.
10. Channel paused mid-flight.
11. Onchain revert (e.g. tag filter plugin rejects).
12. Subgraph lag: `waitForIndex=true` returns `indexed:false` after 10s.

Logging expectations:
- Every integration test asserts the structured log lines emitted for its request (shape + fields).
- OTel spans collected via in-memory exporter and asserted: correct parent/child, correct attributes (`channel.id`, `action`, `mode`).

### 10.4 E2E (against Base Sepolia)

Location: `scripts/e2e/channel-api-e2e.ts`.

- Full path against real Base Sepolia, real USDC, real x402 facilitator.
- Runs nightly via GitHub Actions workflow `channel-api-e2e.yml` with a protected test wallet.
- Fails the workflow on any unexpected response, logs full request+response envelope on failure.
- Publishes a run artifact: `e2e-report.json` with per-scenario timing and tx hashes.

### 10.5 Load test

- k6 script at `scripts/load/channel-api.k6.ts`.
- Targets: 200 rpm sustained 5m, 600 rpm burst 60s.
- Runs weekly against staging.
- Fails if p95 latency for `/tag` (API time only) exceeds 400ms.

---

## 11. Rollout plan

### 11.1 Flags

| Flag | Scope | Default | Purpose |
|------|-------|---------|---------|
| `CHANNEL_API_ENABLED` | env | `false` in prod until GA | Master switch for the API service. |
| `CHANNEL_API_X402_ENABLED` | env | `true` | Turn off agent-paid path without taking down sponsored. |
| `CHANNEL_API_SPONSORED_ENABLED` | env | `true` | Inverse. |
| `CHANNEL_API_WAIT_FOR_INDEX_DEFAULT` | env | `false` | Default for the `waitForIndex` query param. |
| Channel-level `apiEnabled` | onchain | `false` | Per-channel opt-in; no env flag can override. |

### 11.2 Migration strategy

The API is additive. No existing path is modified. Rollout stages:

1. **S0** (week 1–2): contracts + plugin + Ignition on localhost + fork, full contract tests green.
2. **S1** (week 3): API service scaffold + schema types + capabilities endpoint wired to Base Sepolia. No `/tag`.
3. **S2** (week 4): sponsored `/tag` path end-to-end on Base Sepolia. ETS Reference Channel opts in first.
4. **S3** (week 5): x402 `/tag` path end-to-end. Mock facilitator in staging, Coinbase facilitator on Sepolia.
5. **S4** (week 6): load test, observability dashboards, explorer "x402 Enabled" column, production deploy of staging. **Mainnet is still dark** (prod flag off) until ops sign-off.

### 11.3 Backwards compatibility

- `IETSChannel` gains `applyTagsForAuthorized` but retains every existing function unchanged. Subgraph schema adds new entities; no existing entity fields are renamed.
- Subgraph version bump: v0.0.23 → v0.0.24. Redeploy per existing stack-manager workflow.
- No migration needed for existing channels; `apiEnabled=false` is the default and installing `AgentAccessPlugin` is opt-in.

### 11.4 Deprecation

None in v1.

---

## 12. Task breakdown (dependency graph)

Each task is a node. Edges are `depends_on`. Multiple agents can pick up any task whose deps are merged. Tasks are sized to ≤ 1 day for a focused agent.

**Legend:** `[C]` = contracts, `[A]` = API, `[I]` = infra / observability, `[D]` = docs.

### Stage 0 — Foundations (can run in parallel where no deps shown)

| ID | Task | Deps |
|----|------|------|
| T0.1 `[D]` | Create `docs/architecture/sequences/channel-api-agent-paid.mmd` and `channel-api-sponsored.mmd` (Mermaid sequences). | — |
| T0.2 `[D]` | Create `apps/channel-api/SPEC.md` skeleton with endpoint table and error codes from §4–§5. | — |
| T0.3 `[A]` | Scaffold `packages/channel-api-types/` with `RequestContext`, `ChannelCapabilities`, error + response shapes, no logic. Publish into workspace. | — |
| T0.4 `[I]` | Define `ETS_CHANNEL_API_KEY` in `.env.template`, update `infrastructure/CLAUDE.md` secrets section. | — |

### Stage 1 — Onchain plugin

| ID | Task | Deps |
|----|------|------|
| T1.1 `[C]` | Write `IAgentAccessPlugin.sol` interface. | — |
| T1.2 `[C]` | Implement `AgentAccessPlugin.sol`, `IAccessGatePlugin` + `IAgentAccessPlugin`, per-channel config. | T1.1 |
| T1.3 `[C]` | Unit tests: setters, events, default state, gating behavior. | T1.2 |
| T1.4 `[C]` | Add `applyTagsForAuthorized` to `ETSChannel.sol` with EIP-712 domain and nonce path. | T1.2 |
| T1.5 `[C]` | Tests: `applyTagsForAuthorized` happy / replay / expired / wrong signer / plugin paused. | T1.4 |
| T1.6 `[C]` | Ignition module `ignition/modules/AgentAccessPlugin.ts` + params files for localhost / baseSepolia. | T1.2 |
| T1.7 `[C]` | Update `scripts/deployment/configure-ets.ts` to optionally install the plugin into ETS Reference Channel. | T1.6 |
| T1.8 `[C]` | Update `scripts/deployment/emit-release-addresses.ts` for new plugin address. | T1.6 |
| T1.9 `[C]` | Integration test: full Ignition deploy → toggle flags → sign → tag succeeds. | T1.5, T1.6 |

### Stage 2 — Subgraph + observability surface

| ID | Task | Deps |
|----|------|------|
| T2.1 `[I]` | Extend subgraph schema with `ChannelApiConfig`, index new events. | T1.2 |
| T2.2 `[I]` | Deploy subgraph to staging; verify event capture with a scripted toggle. | T2.1, T1.9 |
| T2.3 `[I]` | Add explorer `x402 Enabled` column + capabilities panel on channel page. | T2.2 |

### Stage 3 — API scaffold

| ID | Task | Deps |
|----|------|------|
| T3.1 `[A]` | Create `apps/channel-api/` Fastify app with health/ready endpoints, config module, logging, OTel bootstrap. | T0.3 |
| T3.2 `[A]` | Implement channel resolver (id → address, with cache). | T3.1 |
| T3.3 `[A]` | Implement `GET /capabilities` and `GET /channels/{id}/capabilities` via viem staticcalls. | T3.2, T1.2 |
| T3.4 `[A]` | Implement `POST /quote` and `POST /channels/{id}/quote` (no writes). Signed quote HMAC. | T3.3 |
| T3.5 `[A]` | Idempotency store (redis in prod, in-memory for dev) + middleware. | T3.1 |
| T3.6 `[A]` | Rate limit middleware (token bucket). | T3.1 |
| T3.7 `[A]` | OTel trace wiring for all stages; Prometheus metrics exposition at `/metrics`. | T3.1 |

### Stage 4 — Sponsored flow

| ID | Task | Deps |
|----|------|------|
| T4.1 `[A]` | EIP-712 signature verifier (matches onchain domain). Unit tests with fixtures. | T0.3 |
| T4.2 `[A]` | `POST /tag` (sponsored) orchestrator: preflight → quote → signature verify → `applyTagsForAuthorized` via viem. | T4.1, T3.4, T1.4 |
| T4.3 `[A]` | Error-selector → `ChannelApiError` mapping module. | T3.3 |
| T4.4 `[A]` | Integration tests against Anvil fork — scenarios 1, 2, 6–9 from §10.3. | T4.2, T4.3, T1.9 |

### Stage 5 — x402 agent-paid flow

| ID | Task | Deps |
|----|------|------|
| T5.1 `[A]` | x402 middleware: 402 challenge, `X-Payment` header parsing, EIP-3009 verification. | T3.3 |
| T5.2 `[A]` | Mock x402 facilitator for local/CI (EIP-3009 verify + replay store). | T5.1 |
| T5.3 `[A]` | Integrate real Coinbase facilitator client behind a provider interface. | T5.1 |
| T5.4 `[A]` | `POST /tag` (x402) orchestrator: preflight → quote → x402 settle → `applyTagsFor` relay. | T5.1, T4.2 |
| T5.5 `[A]` | Integration tests — scenarios 3–5, 11 from §10.3. | T5.4, T5.2, T1.9 |

### Stage 6 — E2E, load, ops

| ID | Task | Deps |
|----|------|------|
| T6.1 `[A]` | `scripts/e2e/channel-api-e2e.ts` against Base Sepolia + GitHub Actions workflow. | T4.4, T5.5 |
| T6.2 `[A]` | k6 load test script + staging run. | T5.4 |
| T6.3 `[I]` | Grafana dashboards from §8.2. | T3.7 |
| T6.4 `[I]` | Observatory collector for channel-api flows. | T3.7, T2.2 |
| T6.5 `[D]` | `apps/channel-api/README.md` (install, run, curl examples). | T5.4 |
| T6.6 `[D]` | Update `SPECS.md` index + `CLAUDE.md` nav table to include channel-api. | T6.5 |
| T6.7 `[I]` | Deploy app to staging infra; enable only sponsored path behind channel opt-in; Ops sign-off checklist. | T6.1, T6.3, T6.4 |

### Critical path

```
T1.1 → T1.2 → T1.4 → T1.5 → T1.9
                │
                └─→ T2.1 → T2.2 → T2.3

T0.3 → T3.1 → T3.2 → T3.3 → T3.4 → T4.2 → T4.4 → T6.1 → T6.7
                         │                     │
                         └─→ T5.1 → T5.4 ──────┘
```

Parallelism: any two `[C]` tasks in Stage 1 after T1.2 can run in parallel. All `[A]` tasks in Stages 3–5 can parallelize on independent files.

---

## 13. Open questions (to resolve before merging the plan)

1. **`appendTags` semantics** — PRD distinguishes `tagTarget` from `appendTags`; onchain we have `applyTags` (adds) / `replaceTags` (replaces) / `removeTags`. Confirm mapping:
   - `tagTarget` → `applyTags`
   - `appendTags` → also `applyTags`? Or `replaceTags`? (likely `applyTags`, making them synonyms — candidate to collapse to one action in v1.1.)
2. **x402 facilitator** — Coinbase hosted vs. self-hosted on Base Sepolia. Cost and latency implications.
3. **Submitter gas funding** — how is `ETS_CHANNEL_API_KEY` funded on mainnet? Platform treasury top-up job, or per-request deduction from x402 amount?
4. **Per-request API fee** (channel-side monetization). PRD does not specify. Proposal: configurable per channel, surfaced in capabilities, subtracted from x402 amount before channel recipient receives. Defer to v1.1.
5. **Quote stability window** — 60s chosen; revisit after load testing.

---

## 14. Acceptance criteria for v1

1. All Stage 1 contract tests pass on localhost + fork:baseSepolia.
2. ETS Reference Channel on Base Sepolia has `AgentAccessPlugin` installed and `apiEnabled=true`.
3. An agent can, using nothing but an HTTP client and a USDC-funded wallet on Base Sepolia, `POST /channels/{etsCore}/tag` with an x402 proof and receive a 200 response with a real tx hash.
4. A channel operator can, using a registered EIP-712 signer, `POST /channels/{ownChannel}/tag` without an x402 proof and the channel pays the protocol fee.
5. Every scenario in §10.3 is green in CI.
6. Grafana dashboards in §8.2 are live against staging.
7. Explorer lists channel API status.
8. Rollback procedure: turning `apiEnabled=false` onchain (channel owner) **and** flipping `CHANNEL_API_ENABLED=false` (ops) both independently disable the path for that channel / all channels respectively, without any residual side effects.

---

## 15. Out of scope references

- Tagger-funded internal balances (PRD §2, §12) — plan this after v1 ships.
- Delegation system — requires design in `docs/architecture/` before any implementation.
- Agent tooling / SDK — defer until external agent authors request it.

---

*End of plan.*
