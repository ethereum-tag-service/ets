<!-- last-verified: 2026-05-17 -->
# apps/channel-api — Public Interface Specification

Fastify service for channel-scoped quote, planning, and tagging on ETS.

## Stability

| Interface | Stability |
|-----------|-----------|
| HTTP routes under `/channels/{channelRef}/...` and `/operations/*` | **Frozen for v1** — downstream beads must implement exactly this surface |
| Request/response envelopes in this file | **Frozen for v1** |
| Operation ledger state machine and idempotency rules | **Frozen for v1** |
| Internal workers, signer adapters, and storage internals beyond documented fields | Internal |

## V1 Scope Freeze

- Every externally meaningful tagging route is explicit and channel-scoped. There is no default-channel `/tag`, `/quote`, or `/capabilities` route.
- `{channelRef}` accepts only a checksummed channel address or a registered channel name resolved via `ETSAccessControls.getChannelAddressFromName(...)`. Numeric channel ids are out of scope for v1.
- The only HTTP write route is `POST /channels/{channelRef}/tag`, and it always resolves through `ETSChannel.applyTags(request, payload, auth)`.
- `AuthorizedTagRequest.action` exists for contract parity, but HTTP v1 accepts only `APPLY (0)`. `REPLACE (1)` and `REMOVE (2)` are reserved for later releases.
- HTTP v1 does not expose `appendTags`, `replaceTags`, `removeTags`, or any alias that silently maps to them. Existing append-like behavior is the ordinary semantics of `applyTags`.
- Router-funded flow is prepare-then-broadcast: `POST /channels/{channelRef}/tx-plan` creates a durable `planned` operation, and the settlement router later submits one atomic onchain transaction. The API never pre-settles and then hopes a second tx succeeds.
- No silent fallback. Sponsored requests never demote to router-funded or self-funded, router-funded requests never demote to sponsored, and ambiguous submission becomes durable operation state.
- v1 makes no SDK commitment and offers no reimbursement path.
- Localhost, Base Sepolia, and Base mainnet must keep the same route shape, envelope shape, and state machine.

## Route Surface

| Method | Path | Purpose | Notes |
|--------|------|---------|-------|
| `GET` | `/healthz` | Liveness. | Returns `200` with process and chain metadata. |
| `GET` | `/readyz` | Readiness. | Checks RPC, durable store with `channel_api` schema version, and signer/KMS availability. |
| `GET` | `/openapi.json` | Machine-readable OpenAPI 3.1 specification. | Generated from the shared discovery registry with x402 payment metadata on payable routes. |
| `GET` | `/.well-known/x402` | Agent-discoverable x402 payment metadata. | Canonical AgentCash shape generated from the shared discovery registry. |
| `GET` | `/llms.txt` | LLM-friendly Markdown API summary. | Generated from the shared discovery registry with endpoint auth, pricing, and discovery links. |
| `GET` | `/channels` | Discover registered channels. | Bounded, paginated list of onchain registered channels with lightweight policy/funding summaries. |
| `GET` | `/channels/{channelRef}/capabilities` | Channel policy and limits. | Live onchain reads plus indexed channel-policy context. |
| `POST` | `/channels/{channelRef}/quote` | Preview only. | Stateless. No onchain write. |
| `POST` | `/channels/{channelRef}/tx-plan` | Prepare router-funded execution. | Creates durable `planned` operation and returns signing and funding templates. |
| `POST` | `/channels/{channelRef}/tag` | Execute sponsored or self-attributed tagging through the API. | Returns `200` once a receipt is confirmed, or `202` with an operation handle when recovery must continue asynchronously. |
| `POST` | `/operations/{operationId}/attest` | Verify an externally submitted router tx. | Idempotent. Verifies router address, payer binding, request hash, and receipt logs before linking. |
| `GET` | `/operations/{operationId}` | Recover durable request state. | The recovery and observability surface for ambiguous or long-running work. |

## Transport Rules

- `X-Request-Id` is recommended on every request. The server generates one if absent and echoes it in success and error responses.
- `X-Idempotency-Key` is mandatory for `POST /channels/{channelRef}/tx-plan`, `POST /channels/{channelRef}/tag`, and `POST /operations/{operationId}/attest`.
- Idempotency is scoped to `channelRef + body hash`. Replays return current operation state; the API never recomputes or silently resubmits a write.
- All endpoints return `application/json` and accept `application/json`.

## Channel Discovery

`GET /channels` is the protocol-level discovery surface for agents that do not already know a channel name.

- Source of truth: `ETSAccessControls.ChannelAdded` events scanned from the configured channel API log floor.
- Freshness: registry events are cached for up to 60 seconds to avoid rescanning logs on every page. Policy summaries for the returned page are read from live chain state at `_meta.readBlockNumber`.
- Pagination: `limit` defaults to `25`, is capped at `50`, and `cursor` is a decimal offset returned as `_meta.nextCursor`. Ordering is deterministic by registration log order.
- Scope: all registered channels remain listed. Protocol-locked or channel-paused entries report effective `apiEnabled: false`. Channels without a configured Channel API policy plugin report `apiEnabled: false`, empty `fundingModes`, and empty `attribution`.
- Performance: the route must not do per-channel sequential RPC fanout. It may scan registry logs and then use bounded multicalls for only the requested page.

## x402 Discovery

`GET /openapi.json` exposes the machine-readable OpenAPI 3.1 contract used by agent discovery tooling.

- Shape: top-level `openapi`, `info`, `servers`, `components.securitySchemes`, `tags`, and `paths` match the AgentCash discovery contract.
- Source of truth: paths, operation ids, summaries, tags, request schemas, response schemas, and payable route metadata are generated from the shared Channel API discovery registry.
- Payment declarations: `POST /channels/{channelRef}/tag` and `POST /channels/{channelRef}/tx-plan` include `x-payment-info` with fixed USD price metadata, x402 exact protocol metadata, and `responses.402`.
- ETS router extensions: 402 responses put `accepts[].extensions["ets-router-flow"]` on the canonical x402 accept entry. The extension points agents to `/channels/{channelRef}/tx-plan` for the payer intent template, request-specific `swapPath`, `swapPathHash`, and USDC ceiling. A bare USDC transfer to `payTo` is not sufficient settlement.
- Gas: the payer or broadcaster still needs native ETH for the router transaction unless a future paymaster or relay is explicitly advertised.
- Config: `CHANNEL_API_DISCOVERY_PRICE_USD` controls the advertised fixed USD price. `CHANNEL_API_DISCOVERY_PAY_TO` or `CHANNEL_API_SETTLEMENT_ROUTER_ADDRESS` controls the x402 `payTo` address. `CHANNEL_API_PUBLIC_BASE_URL` and `CHANNEL_API_PUBLIC_BASE_PATH` control the advertised server URL when the service is behind a public proxy.
- Production guardrails: production-like Channel API startup fails closed for missing or unsafe public URLs, zero `payTo`, the default discovery price placeholder, and unsupported x402 chain ids.
- Performance: discovery documents are generated from in-process config and registry data only, use deterministic in-process caching, and make no live chain, database, subgraph, or wallet calls.
- v1 exclusions: no MPP or Tempo protocols are emitted.

`GET /.well-known/x402` exposes the canonical AgentCash discovery envelope for agents and payment routers.

- Shape: `{ version: 1, resources, description, ownershipProofs, instructions }`.
- Source of truth: resources are generated from the shared Channel API discovery registry, not hand-maintained in the route handler.
- Resources: `POST /channels/ETSChannel/tag`, `POST /channels/ETSChannel/tx-plan`, and `GET /channels` appear as absolute URLs in deterministic order.
- Base path: the service uses mounted Channel API paths by default. It must not add a Next.js `/api` prefix unless the discovery config explicitly supplies one.
- v1 exclusions: no MPP or Tempo resources are emitted.
- Local development: localhost discovery uses the Base Sepolia x402 network mapping while preserving the same route and envelope shape as Base mainnet.

`GET /llms.txt` exposes an LLM-friendly Markdown summary for agents that prefer concise text before loading OpenAPI.

- Shape: Markdown with the API title and description, discovery links, endpoint inventory, agent flow, and payment notes.
- Source of truth: endpoint method, path, purpose, auth, and x402 price metadata come from the shared Channel API discovery registry.
- Links: includes absolute links to `/openapi.json` and `/.well-known/x402` using the same public base URL and base path resolution as other discovery routes.
- Payment notes: documents ETS router-mediated settlement, request-specific `swapPath` / `swapPathHash` / USDC ceiling returned by `tx-plan`, native gas requirement, and v1 no-MPP/no-Tempo scope.
- Safety: output is generated from public discovery metadata only. It must not include request bodies, payment authorizations, signatures, private keys, or secret environment values.
- Validation: Path A smoke and Channel API CI run `npx @agentcash/discovery discover "$CHANNEL_API_URL"` against the service origin and `npx @agentcash/discovery check "$CHANNEL_API_URL/channels/{channelRef}/tag"` against the payable tag endpoint, then retain sanitized x402 JSON, OpenAPI JSON, `llms.txt`, validator output, and a compact discovery summary as evidence.

`POST /channels/{channelRef}/tag` returns HTTP `402` for cold payment probes that do not include sponsored request signatures or x402/router payment metadata.

- Shape: the response body is the canonical x402 v2 payment-required envelope and is byte-for-byte encoded into the `PAYMENT-REQUIRED` response header using standard base64 JSON encoding.
- Caching: 402 responses carry `Cache-Control: no-store` because the resource URL and channel reference are request-specific.
- Ordering: the 402 short-circuit runs before idempotency-key enforcement, so agents probing for payment metadata do not receive an ETS idempotency error.
- Sponsored path: signed sponsored tagging submissions are not forced through x402; they continue to require `X-Idempotency-Key` before any operation is persisted.

## x402 Conformance and Stability

ETS publishes a protocol-level x402 discovery surface against the canonical AgentCash contract. v1 is Base-only.

**Version**: emits `x402Version: 2` on every 402 response. The header `PAYMENT-REQUIRED` carries the same envelope as the body, base64 JSON-encoded.

**Discovery shape source**: shapes track `@agentcash/router` v1.9.2 (captured 2026-05-17 at `apps/channel-api/src/discovery/__fixtures__/x402-canonical-shapes.md`). The shared discovery registry at `apps/channel-api/src/discovery/registry.ts` is the single emitter — `/.well-known/x402`, `/openapi.json`, `/llms.txt`, and per-route 402 responses all read from it.

**Networks emitted in v1**: `base` (chain id 8453) and `base-sepolia` (chain id 84532). No Tempo, no Solana, no other CAIP-2 strings. Local development surfaces use the `base-sepolia` mapping. MPP/Tempo is deferred and tracked under `ets-opg2.8`; SPEC will be revised if a separate Tempo settlement path is reopened.

**Forward-compatibility**: any change to x402 scheme name, network string format (e.g., a CAIP-2 migration), `accepts[]` shape, or `ets-router-flow` extension shape is a SPEC change and rolls the discovery fixture under `__fixtures__/`. Treat advertised discovery shapes as a public protocol contract.

**ETS extension contract**: `accepts[].extensions["ets-router-flow"]` is the canonical hint that a route is router-mediated. Its v1 shape carries the SettlementRouter address, the `/tx-plan` endpoint to follow, opaque placeholders (`"returned-by-tx-plan"`) for the request-specific `payerIntentTemplate`, `swapPath`, `swapPathHash`, and USDC ceiling fields that `/tx-plan` resolves at request time, a `quoteCeiling` note, and a `gas` block stating the broadcaster still needs native ETH (no v1 paymaster). Concrete signing and funding templates remain on `/tx-plan` so they stay request-specific. A bare USDC transfer to `payTo` (the SettlementRouter address) is not sufficient settlement; agents that ignore `ets-router-flow` and broadcast a plain x402 payment cannot tag.

**x402scan**: mainnet registration is captured under `docs/deployment/X402-MAINNET-LAUNCH.md` and runs at Base mainnet deploy. Base Sepolia validation uses the same shapes but is not the registry target.

## Agent Onboarding Journey

There are two journeys. They share channel discovery and differ in who funds the write. See [Launch Profiles](#launch-profiles) for which one is a launch dependency.

### Launch path: agent-signed, channel-sponsored

This is the `launch` profile: `SELF` attribution, channel-sponsored funding, and `apply`.

1. **Pick a channel** — parse `GET /channels`, or use a known channel name.
2. **Read capabilities** — `GET /channels/{channelRef}/capabilities`. Confirm `fundingModes.sponsored.enabled` and that `attribution.accepted` includes `self`, and take `policyRevision` from the response.
3. **Quote** — `POST /channels/{channelRef}/quote` with `{ request, payload }`. Stateless; no onchain write.
4. **Sign** — EIP-712 sign the `AuthorizedTagRequest` with the tagger's own key, claiming `self` attribution.
5. **Submit** — `POST /channels/{channelRef}/tag` with `{ request, payload, auth }`, where `auth.requestSignature` is that signature, and an `X-Idempotency-Key` header. A signed sponsored submission is not routed through x402. The API's submitter broadcasts the transaction and the channel's balance pays the ETS fee.
6. **Reconcile** — the response is `200` once a receipt is confirmed, or `202` with an operation handle. Recover state and confirm finality and indexing through `GET /operations/{operationId}`.

### Router-funded path (extended profile)

This path is supported by the protocol and is not a launch dependency. The x402 cold-discovery flow is three GETs or fewer, then a router-mediated execution:

1. **Discover** — `GET /.well-known/x402`, `GET /openapi.json`, or `GET /llms.txt`. All three reference the same shared discovery registry. Agents that only read `/llms.txt` still see every payable route, payment ceiling, and discovery link.
2. **Pick a channel** — either parse `GET /channels` for the resource list or use a known channel name resolved via `ETSAccessControls.getChannelAddressFromName(...)`.
3. **Probe payment** — `POST /channels/{channelRef}/tag` with no signed envelope returns HTTP `402` and the canonical x402 v2 payment-required body. The `accepts[]` entry carries `ets-router-flow` pointing to `/tx-plan`.
4. **Plan execution** — `POST /channels/{channelRef}/tx-plan` returns the full `TxPlanResponse`: `request`, `payload`, `requestHash`, `policyRevision`, `quoteExpiresAt`, `planExpiresAt`, the `quote` summary, `router.swapPath` (full bytes), `router.swapPathHash`, `payerIntentTemplate` (a signing-ready `RouterExecutionIntent` containing `maxUsdcIn` and the canonical `swapPathHash`), and `usdcAuthorizationTemplate` (EIP-3009 fields including the matching `value`). No top-level `maxUsdcIn` or `usdcMaxIn` alias — read it from `payerIntentTemplate.maxUsdcIn` or `usdcAuthorizationTemplate.value`.
5. **Sign** — EIP-712 sign the `AuthorizedTagRequest`, `RouterExecutionIntent`, and EIP-3009 USDC `TransferWithAuthorization`. Verify `swapPathHash` against the bytes you'll broadcast.
6. **Broadcast** — submit `SettlementRouter.executeWithUSDC(channel, request, payload, auth, usdcAuth, payerIntent, payerSignature, swapPath)` from any wallet that holds the planned `maxUsdcIn` USDC and native ETH for gas.
7. **Reconcile** — `POST /operations/{operationId}/attest` with the resulting txHash, or wait for the chain watcher to correlate. Recover state via `GET /operations/{operationId}` and confirm finality and indexing through the `finality` and `index` fields.

**Gas prerequisite**: the broadcaster pays ETH gas for the SettlementRouter call. v1 does not bundle a paymaster, EIP-2771 forwarder, or relay. Agents that hold only USDC require an external relay; this is documented as a future direction, not a v1 feature.

## Stability Matrix

v1 marks the following surfaces stable:

- Discovery routes — `/openapi.json`, `/.well-known/x402`, `/llms.txt`, `/channels`. Method, path, and top-level envelope are stable; new optional fields may be added.
- 402 envelope — `{ x402Version, error, resource, accepts[], extensions }` is stable; the `PAYMENT-REQUIRED` header encoding is stable.
- ETS extension namespace — `accepts[].extensions["ets-router-flow"]` is stable; new keys inside it may be added.
- `ChannelCapabilities.fundingModes.router.testFaucet` — shape is stable; the field stays optional and is omitted on mainnet.

Explicitly v1-deferred or out of scope (changes require a SPEC update, not a backward-compat shim):

- `GET /` root landing payload — not part of the v1 discovery contract. Agents must use the three discovery routes above.
- Per-channel `/.well-known/x402` — superseded by per-operation `x-payment-info` declarations in `/openapi.json`.
- Default-channel write/quote routes — V1 keeps every route channel-scoped.
- MPP / Tempo settlement — different chain, different settlement model. Tracked under `ets-opg2.8`.
- Bare USDC-to-merchant settlement — ETS routes through SettlementRouter; agents must consume `ets-router-flow`.

## Request Envelopes

The public write and preview routes are built around one canonical signed envelope. Canonical hashing and `inputsHash` must match Solidity and TypeScript fixtures byte-for-byte.

**`AuthorizedTagRequest`**
- `requestVersion: 1`
- `channel`: resolved channel address
- `action`: `0` only in HTTP v1
- `attributionModeClaim`: `asserted | delegated | self | implicit-self`
- `tagger`: address credited onchain
- `inputsHash`: canonical hash of `payload.inputs`
- `maxTotalFeeWei`: client fee ceiling
- `deadline`: unix timestamp
- `chainId`: active deployment chain (`84532`, `8453`, or local dev chain id)
- `clientRequestId`: client-scoped correlation id carried inside the signed envelope
- `policyRevision`: monotonic policy plugin revision that must still match at submit time

**`TagExecutionPayload`**
- `inputs[]`: `{ targetURI, tagStrings[], recordType, targetDataVersion, targetData }`
- Every input carries the target-data envelope (AUTONOMOUS-TARGET-DATA-SPEC.md §3.1). `targetDataVersion: 0` with `targetData: "0x"` is the one valid empty envelope — "this input makes no observation" — and is still signed into `inputsHash`. `targetDataVersion: 1` carries the producer's exact ETS Target Metadata v0 UTF-8 JSON bytes as a `0x`-prefixed hex string.
- Target data is bound before any signature or quote commitment. The API validates the envelope invariants and the consensus caps (≤ 2,048 bytes per input, ≤ 16,384 bytes and ≤ 10 inputs per transaction) in preflight and MAPS violations onto the exact contract revert (`InvalidTargetDataEnvelope` → `BAD_REQUEST`; `TargetDataSizeExceeded`, `TargetDataBatchSizeExceeded`, `TooManyTaggingInputs` → `REQUEST_SIZE_EXCEEDED`). It never repairs, resizes, re-encodes, or re-signs a failing payload, and there is no post-submit enrichment of any kind.
- `targetData` bytes are opaque to the API end to end: no reserialization, no key reordering, no Unicode normalization. A payload whose bytes differ from what was signed fails the `inputsHash` check as `SIGNATURE_INVALID`.
- Multi-record requests are allowed. All records share one request envelope, one `requestHash`, and one operation record.

**`AuthorizationBundle`**
- `requestSignature`: EIP-712 signature over `AuthorizedTagRequest`; empty only for `implicit-self`
- `delegation?`: `{ version, tagger, channel, validUntil, epoch, chainId }`
- `delegationSignature?`: EIP-712 signature over `delegation` when `attributionModeClaim = delegated`

**`TagRequestBody`**
- `{ request, payload, auth }`
- `POST /quote` and `POST /tx-plan` use the same canonical `request` and `payload` model even when the final signatures are not attached yet.

## Response Envelopes

**`ChannelListResponse`**
- `channels[]`
  - `channelId`, `channelName`
  - `apiEnabled`: effective API availability after policy enablement and channel pause/lock state
  - `fundingModes[]`: enabled lightweight modes, currently `router` and/or `sponsored`
  - `attribution[]`: accepted attribution modes, currently `asserted`, `delegated`, and/or `self`
  - `capabilities`: relative link to `GET /channels/{channelRef}/capabilities`
- `total`: total registered channels known to the registry scan
- `_meta`: `{ readBlockNumber, limit, nextCursor }`

**`ChannelCapabilities`**
- `channelId`, `channelName`, `apiEnabled`, `policyRevision`
- `fundingModes.router`: `{ enabled, routerAddress, activeSubmitterCount, usdc, chainId, testFaucet? }`
  - `testFaucet` is optional static public metadata for Base Sepolia router-mode channels. When configured, it is `{ type: "circle-testnet", url, note }` and points agents to testnet USDC. Mainnet responses omit it. Agents still need native ETH for gas separately from test USDC.
- `fundingModes.sponsored`: `{ enabled, authorizedSignerCount, channelEthBalanceWei }`
- `attribution`: `{ accepted[], provenanceTier }`
- `limits`: `{ maxRecordsPerRequest, maxTagsPerRecord, maxTagsPerRequest }`
- `risk`: `{ maxFeePerRequestWei, spendCapPerWindowWei, windowSec, spentInWindowWei }`
- `finality`: `{ confirmationDepth }`
- `onchain`: `{ policyPlugin, pluginVersion, readBlockNumber }`

**`QuoteResponse`**
- `requestId`, `channelId`, `requestHash`, `policyRevision`, `quoteExpiresAt`
- `quote`: `{ protocolFeeWei, pluginFeeWei, totalFeeWei, maxTotalFeeWei, tagCount, recordCount }`

**`TxPlanResponse`**
- `requestId`, `operationId`, `status: "planned"`
- `request`, `payload`, `requestHash`, `policyRevision`, `quoteExpiresAt`, `planExpiresAt`
- `quote`: same shape as `QuoteResponse`
- `router`: `{ address, usdc, weth, swapVenue: "uniswap-v3-exact-output", swapPath, swapPathHash }`
- Clients must verify `keccak256(router.swapPath) == router.swapPathHash` before signing or broadcasting the router transaction. `payerIntentTemplate.swapPathHash` remains the signed commitment.
- `payerIntentTemplate`, `usdcAuthorizationTemplate`, `requestSignatureTemplate`

**`TagResponse`**
- `requestId`, `operationId`
- `status`: `submitted | confirmed | finalized | completed | index_pending`
- `txHash?`, `channelId`, `taggingRecordIds[]`, `tagger`
- `attribution`: `{ mode }`
- `sponsor`: `{ gasSponsor, feeSponsor, settlementPayer?, effectiveSponsor? }`
- `quote`: `{ protocolFee, pluginFees, totalWei, tagCount, maxTotalFeeWei }`
- `payment`: `{ mode: "router" | "channel-sponsored" }`
- `blockNumber?`, `finality?`, `index`

**`OperationResponse`**
- `operationId`, `kind`, `fundingMode`, `attributionMode`, `channelId`, `requestHash`, `status`, `policyRevision`
- Optional: `requestId`, `txHash`, `sponsor`, `quote`, `error`, `finality`, `index`, `expiresAt`
- `GET /operations/{operationId}` is the authoritative recovery read for both `/tx-plan` and `/tag`

## Operation Ledger and Idempotency

- Durable storage lives in the shared Postgres service under schema `channel_api`. Migrations are owned by `apps/channel-api/`.
- Never persist raw request bodies, request signatures, delegation signatures, EIP-3009 authorizations, or payer-intent signatures.
- Persist only canonical hashes, counts, fee ceilings, addresses, tx hashes, sponsor fields, typed error codes, timestamps, and state transitions.
- State transitions must be multi-instance safe and use row-level locking.

**Operation statuses**
- `planned`
- `received`
- `authorized`
- `submitted`
- `submission_unknown`
- `external_submitted`
- `observed`
- `confirmed`
- `finalized`
- `completed`
- `externally_completed`
- `reorged`
- `failed`
- `expired`

**Path-specific expectations**
- Router path: `planned → (external_submitted | observed) → confirmed → finalized → completed`, with `reorged`, `failed`, or `expired` as exceptional exits.
- Direct `/tag` path: `received → authorized → submitted → confirmed → finalized → completed`, with `submission_unknown`, `externally_completed`, `reorged`, `failed`, or `expired` as explicit recovery states.
- `submission_unknown` means transport ambiguity after submit. The API does not auto-resubmit; clients recover through `GET /operations/{operationId}`.
- `externally_completed` means a third party broadcast the same valid envelope before the API submitter. It is a business outcome, not a finality shortcut; the operation still tracks `finality.status` until finalization.
- `/tag` may return `200` once the tx is `confirmed`. The operationally trusted terminal state is `finalized`, after which the ledger advances to `completed`.

## Error Taxonomy

Errors are always typed JSON objects with `code`, `message`, optional `reason`, `requestId`, and optional `operationId`.

| Family | Typical HTTP | Codes |
|--------|---------------|-------|
| Input and resolution | `400`, `404`, `413` | `BAD_REQUEST`, `CHANNEL_NOT_FOUND`, `QUOTE_INVALID`, `REQUEST_SIZE_EXCEEDED` |
| Policy and authorization | `401`, `403` | `API_DISABLED`, `FUNDING_MODE_DISABLED`, `ATTRIBUTION_MODE_DISABLED`, `ACTION_DISABLED`, `CHANNEL_PAUSED`, `SIGNATURE_INVALID`, `SIGNATURE_EXPIRED`, `SIGNATURE_REPLAYED`, `SIGNER_NOT_AUTHORIZED`, `SIGNER_EXPIRED`, `SUBMITTER_NOT_AUTHORIZED`, `SUBMITTER_EXPIRED`, `DELEGATION_INVALID`, `DELEGATION_EXPIRED`, `DELEGATION_EPOCH_MISMATCH`, `PROVENANCE_FLOOR_VIOLATED` |
| Freshness and recovery | `409`, `410` | `STALE_PLAN`, `ATTESTATION_MISMATCH`, `QUOTE_EXPIRED`, `SUBMISSION_UNKNOWN` |
| Economic and risk limits | `402`, `409` | `SPEND_CAP_EXCEEDED`, `FEE_CEILING_EXCEEDED`, `CHANNEL_BALANCE_LOW`, `SWAP_SLIPPAGE_EXCEEDED` |
| Availability and upstreams | `429`, `502`, `503`, `504` | `RATE_LIMITED`, `ROUTER_PAUSED`, `SUBMITTER_INSUFFICIENT_FUNDS`, `SUBMITTER_NONCE_CONFLICT`, `UPSTREAM_UNAVAILABLE`, `ONCHAIN_REVERT` |
| Catch-all | `500` | `INTERNAL` |

Selector-to-code mapping must stay within these families. Later implementation beads may add detail to `reason`, but they must not reintroduce silent fallback behavior.

### Retry contract

A subset of error codes is **transient and retry-friendly** — the client should retry with a NEW `X-Idempotency-Key` after a brief backoff. Retrying with the SAME idempotency key returns the existing operation record verbatim (idempotency contract); it does NOT re-execute the failed work.

| Code | Retry guidance | Backoff |
|------|----------------|---------|
| `SUBMITTER_NONCE_CONFLICT` | Retry with a new idempotency key. Concurrent submissions from a single client can occasionally collide on the submitter wallet's nonce despite the API's in-process nonce manager (e.g., transient chain reorg, RPC nonce-disagreement window). Exponential backoff starting at 100ms is sufficient. | 100ms → 500ms → 2s, max 3 attempts |
| `SUBMITTER_INSUFFICIENT_FUNDS` | Operationally recoverable after a top-up. The operation persists as `submission_unknown` for visibility; the API does NOT auto-resubmit. After the submitter wallet is funded, clients retry with a NEW idempotency key. Alternatively poll `GET /operations/{operationId}` if the original idempotency key was already accepted. | 30s |
| `UPSTREAM_UNAVAILABLE` | RPC, indexer, or signer reachability blip. Retry with backoff. | 1s → 5s, max 3 attempts |
| `RATE_LIMITED` | Honor the `Retry-After` header if present, otherwise standard exponential backoff. | per header |
| `SUBMISSION_UNKNOWN` | Ambiguous: the tx may or may not have landed onchain. DO NOT retry with a new idempotency key. Instead poll `GET /operations/{operationId}` until the ledger transitions to a terminal state (`completed`, `failed`, `externally_completed`, or `reorged`). | poll, do not resubmit |

Codes NOT in the retry-friendly set are deterministic protocol or policy failures — retrying without changing the request will reproduce the same error. Examples: `SIGNATURE_INVALID`, `STALE_PLAN`, `QUOTE_EXPIRED`, `CHANNEL_BALANCE_LOW`, `SPEND_CAP_EXCEEDED`.

**Concurrency expectations.** The Channel API's submitter signer maintains an in-process nonce manager so concurrent `/tag` submissions are coalesced onto a single chain fetch and assigned unique sequential nonces, eliminating the same-nonce-collision class that produced `SUBMITTER_NONCE_CONFLICT` under burst load. The error code is still possible in narrower scenarios: chain reorgs that invalidate previously-issued nonces, RPC nonce-disagreement windows during failover, or out-of-process collisions if a second submitter instance is ever active against the same wallet. Clients should still implement the `SUBMITTER_NONCE_CONFLICT` retry path per the row above.

A single submitter wallet remains the throughput bottleneck per process; clients with sustained high-burst patterns should prefer the multi-record envelope (one signed `AuthorizedTagRequest` with multiple `payload.inputs[]`) over many single-record calls.

## Launch Profiles

Protocol capability and launch exposure are separate. The release-blocking `launch` profile is exactly agent-signed `SELF` attribution, channel-sponsored funding, and `apply`. Scheduled Base Sepolia E2E, launch examples, and launch-readiness claims MUST use that profile unless they explicitly identify themselves as extended coverage. It requires only the API/channel/RPC configuration and the tagger key.

The manual, non-blocking `extended` profile adds sponsored `ASSERTED`, sponsored `DELEGATED`, and router-funded scenarios. Those capabilities remain supported by the protocol but are not launch dependencies. App adapters such as Tagcaster (github.com/ethereum-tag-service/tagcaster) are separate integrations and may use sponsored `ASSERTED` without expanding the generic agent-to-agent launch profile.

## Protocol Invariants

- Contract-verifiable authorization is mandatory for every onchain write. The API may fast-reject offchain, but the channel contract remains authoritative.
- Sponsored writes never use legacy `applyTagsFor*` owner relays. v1 HTTP writes go through unified `channel.applyTags(request, payload, auth)`.
- Router-funded settlement is atomic: payer intent, USDC pull, swap, channel top-up, and `channel.applyTags(...)` either all happen in one router transaction or all revert.
- `policyRevision` freshness is load-bearing. Stale plans or stale signed requests must fail deterministically rather than spend gas and hope for recovery.
- Attribution provenance and payment provenance are orthogonal axes. Success and operation responses surface both `attributionMode` and sponsor facts.
- Provenance Floor applies to record mutation in the contract layer, including apply: appending tags to an existing record with a weaker attribution mode than the record's stored mode reverts with `ProvenanceFloorViolated` and surfaces as `PROVENANCE_FLOOR_VIOLATED`. v1 HTTP does not expose replace/remove verbs, but later contract entry points must not allow weaker attribution to modify a stronger record.
- No write path may pretend success if the chain outcome is ambiguous. Ambiguity becomes durable ledger state.
- Safety-critical capability reads come from live chain state. Cached or indexed views may add context to responses, but they do not override onchain policy for writes.

## Sequence Diagrams

- [Router-funded write path](../../docs/architecture/sequences/channel-api-router.mmd) is the canonical router-mode flow. It makes `/quote` stateless, `/tx-plan` the durable entrypoint, and shows attestation, watcher correlation, finality, reorg, expiry, and rollback touchpoints.
- [Sponsored write path](../../docs/architecture/sequences/channel-api-sponsored.mmd) is the canonical `POST /tag` flow. It shows `received → authorized → submitted → confirmed → finalized → completed`, plus `submission_unknown`, `externally_completed`, `failed`, and `reorged`.

## Out Of Scope

- Default-channel convenience routes
- Numeric channel id routing
- HTTP `appendTags`, `replaceTags`, or `removeTags` verbs
- Automatic fallback between sponsored and router-funded modes
- API-managed reimbursement or make-good flows
- A frozen SDK surface beyond the JSON envelopes in this file

## Changed By

Update this spec when modifying:
- `apps/channel-api/src/routes/` — route additions, removals, or response shape changes
- `apps/channel-api/drizzle/` — operation ledger schema or state model changes
- `packages/channel-api-types/` — canonical request, quote, capability, operation, or error shapes
- `packages/contracts/contracts/channels/` — unified `applyTags(...)`, router quote, or policy plugin interfaces
- `docs/architecture/sequences/channel-api-*` — sequence behavior that changes public request or recovery semantics
