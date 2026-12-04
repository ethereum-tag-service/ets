# ETS SDK Implementation Plan

Status: Proposed
Package: `@ethereum-tag-service/sdk`
Primary repository target: `packages/sdk`

## Goals

- Ship a TypeScript SDK that ETS apps, CLIs, bots, and other packages can import and bundle directly.
- Wrap ETS contracts through `viem` with typed, deterministic, low-abstraction helpers.
- Keep signing in the caller's wallet flow. The SDK may prepare, simulate, and optionally submit transactions, but it must never own keys or require a relay.
- Require no ETS API key, no ETS backend, and no hidden off-chain dependency for core read/write operations.
- Encode ETS protocol invariants in the client layer so consumers get early, explicit failures before they send invalid transactions.
- Make the SDK usable in both browser and Node runtimes without Node-only side effects.
- Reduce duplicated contract-call code across the monorepo, starting with `packages/ets-cli` and future frontend consumers.
- Preserve protocol values from the constitution:
  - primitive-first instead of app-specific workflow code
  - user sovereignty over signatures and submission
  - provenance-preserving inputs with no client-side rewriting that changes semantic intent
  - open access with no middleware requirement
  - simple, auditable behavior over clever automation

Assumed users for v1:

- Frontend teams building ETS-powered flows with Wagmi or raw `viem`
- CLI authors and internal tooling
- Bots or services that already manage their own wallet client
- Other ETS monorepo packages that need typed on-chain reads/writes

Assumed problem statement:

- ETS currently has scattered direct `viem` usage and historical SDK drift. Consumers need one canonical, typed, well-tested library for ETS contract interactions that does not introduce a middleman or hide protocol behavior.

Assumed constraints:

- Must be a bundleable TypeScript library
- Must use `viem`
- Must not depend on an ETS-hosted API
- Must not read private keys or `.env` by default
- Must not silently choose networks, channels, or RPC providers
- Must work on local, Base Sepolia, and Base mainnet deployments

Assumed environment:

- TypeScript, ESM-first monorepo package
- Browser and Node compatible
- `viem` as the transport and contract interaction layer
- `@ethereum-tag-service/contracts` as the source of ABIs and deployment addresses

## Non-goals

- No subgraph or GraphQL query abstraction in the core SDK. On-chain primitives only.
- No React hooks in v1. If needed later, build `@ethereum-tag-service/sdk-react` on top of this package.
- No relayer service, meta-transaction layer, gas sponsorship backend, or wallet management.
- No metadata scraping, target enrichment fetching, or other Layer 2 processor behavior. The SDK can request enrichment on-chain only.
- No hidden retries, hidden RPC fallback, or hidden recovery logic for writes.
- No opinionated caching of mutable chain state beyond explicitly safe contract constants.
- No attempt to list or search protocol-wide entities that require indexing. Those belong to the subgraph or another query package.
- No backward-compatibility promise with the removed historical `sdk-core` API surface. Migration aids may exist, but the new SDK is a clean contract-first design.

## Architecture

### Position in the ETS stack

`@ethereum-tag-service/sdk` lives at Layer 3 as a client library over Layer 1 contracts.

- It talks only to chain RPC endpoints.
- It depends on ETS contract ABIs and deployment metadata.
- It does not call the Temporal processor, subgraph, or any ETS-owned API.
- It prepares and optionally executes ETS transactions, but the user's wallet remains the signing authority.

### Package boundary

The SDK package owns:

- ETS-specific TypeScript types
- address resolution
- contract read helpers
- preflight validation
- fee quoting
- transaction request building
- optional transaction simulation and submission helpers
- receipt decoding
- instrumentation hooks
- error normalization

The SDK package does not own:

- RPC provider selection policy beyond explicit caller input
- chain indexers
- wallet connectors
- app state management
- UI components
- protocol governance logic

### Public API shape

The package should expose one root factory and a small number of focused modules.

```ts
import { createEtsSdk } from "@ethereum-tag-service/sdk";

const sdk = createEtsSdk({
  chainId: 84532,
  publicClient,
  walletClient,
  defaultChannel: { name: "ETSChannel" },
});

await sdk.tags.getByString("#Ethereum");
const plan = await sdk.records.buildApplyTagsTx({
  account,
  targetURI: "https://ethereum.org",
  tagStrings: ["#Ethereum", "#L2"],
  recordType: "bookmark",
  channel: { name: "ETSChannel" },
});
```

Root modules:

- `sdk.network`
- `sdk.channels`
- `sdk.tags`
- `sdk.targets`
- `sdk.records`
- `sdk.relay` for owner-only relay methods, initially behind an experimental export
- `sdk.events`
- `sdk.utils` for pure helpers only

### Component model

| Component | Responsibility | Hard boundary |
| --- | --- | --- |
| `createEtsSdk` | Assemble config, clients, addresses, instrumentation, caches | No RPC on construction |
| Address resolver | Resolve ETS contract addresses from chain ID and optional overrides | No signing, no writes |
| Validation layer | Validate input shape and enforce client-side invariants | No network access unless explicitly reading chain constants |
| Read layer | Typed contract reads for tags, targets, records, channels | Read-only, no mutation |
| Quote layer | Compute fees and derive mutation metadata | Read-only, deterministic for a given block |
| Write planner | Build `viem` write requests with exact args and value | Does not sign by itself |
| Execution helper | Optional `walletClient.writeContract` and receipt waiting | Must be explicit and opt-in |
| Event decoder | Parse ETS events from receipts and logs | No hidden queries |
| Error mapper | Convert `viem` and revert failures into stable SDK errors | Must preserve raw cause |
| Instrumentation adapter | Emit structured lifecycle events | Never mutate business logic |

### Proposed package layout

```text
packages/sdk/
├── package.json
├── tsconfig.json
├── README.md
├── SPEC.md
├── src/
│   ├── index.ts
│   ├── client/
│   │   ├── createEtsSdk.ts
│   │   └── types.ts
│   ├── config/
│   │   ├── resolveAddresses.ts
│   │   ├── supportedChains.ts
│   │   └── defaults.ts
│   ├── errors/
│   │   ├── EtsSdkError.ts
│   │   ├── codes.ts
│   │   └── mapViemError.ts
│   ├── instrumentation/
│   │   ├── emit.ts
│   │   └── types.ts
│   ├── validation/
│   │   ├── assertAccount.ts
│   │   ├── assertChannelRef.ts
│   │   ├── assertRecordInput.ts
│   │   ├── assertTagStrings.ts
│   │   └── assertTargetUri.ts
│   ├── runtime/
│   │   ├── resolveChannel.ts
│   │   ├── chainConstantsCache.ts
│   │   └── requestContext.ts
│   ├── channels/
│   ├── tags/
│   ├── targets/
│   ├── records/
│   ├── relay/
│   ├── events/
│   └── utils/
└── tests/
    ├── unit/
    ├── integration/
    └── e2e/
```

File-size rule:

- Keep source files below 250 lines whenever possible to match repo guidance.
- Prefer one operation per file for mutations and one entity family per file for reads.

### Invariants

These are non-negotiable SDK rules.

- The SDK never reads `process.env` during normal runtime construction or operation.
- The SDK never creates a signer from a private key. If a signer is needed, the caller passes a `walletClient`.
- The SDK never chooses a network implicitly. `chainId` or resolvable chain metadata must be explicit.
- The SDK never falls back to public RPC endpoints on its own.
- The SDK never defaults to a channel unless the caller configured one explicitly.
- Unknown contract addresses and zero addresses are hard errors.
- All write builders return exact `address`, `abi`, `functionName`, `args`, and `value`. Nothing is hidden.
- All write helpers preserve caller-provided tag strings except trimming surrounding whitespace and removing empty entries when the caller explicitly opts into normalization. Default mode is strict, not lossy.
- The SDK does not accept unknown write fields. It rejects extra fields instead of silently ignoring them.
- On-chain failures must surface as typed SDK errors with raw revert context preserved.
- No mutable chain state is cached by default. Only safe static values may be cached:
  - resolved deployment addresses
  - token tag length bounds
  - chain metadata

### Contract mapping

The first SDK release should cover these stable on-chain touchpoints.

| Domain operation | Contract | Function |
| --- | --- | --- |
| Resolve channel by name | `ETSAccessControls` | `getChannelAddressFromName` |
| Inspect channel | `ETSChannel` | `getChannelName`, `getOwner`, `isPaused`, plugin views later |
| Read tag by string | `ETSToken` | `tagExistsByString`, `getTagIdByString`, `getTagById` |
| Read tag by ID | `ETSToken` | `tagExistsById`, `getTagById`, `getTagCoinAddress` |
| Create tags through channel | `ETSChannel` | `getOrCreateTagIds` |
| Read target by URI or ID | `ETSTarget` | `computeTargetId`, `targetExistsByURI`, `targetExistsById`, `getTargetByURI`, `getTargetById` |
| Create target | `ETSTarget` | `getOrCreateTargetId`, `createTarget` |
| Request enrichment | `ETSTarget` | `requestEnrichTarget` |
| Read tagging record | `ETSCore` | `computeTaggingRecordIdFromRawInput`, `getTaggingRecordFromId`, `getTaggingRecordFromRawInput`, `taggingRecordExists` |
| Quote fees | `ETSChannel` and `ETSCore` | `computeTaggingFee`, later advanced quote paths |
| Apply tags | `ETSChannel` | `applyTags` |
| Replace tags | `ETSChannel` | `replaceTags` |
| Remove tags | `ETSChannel` | `removeTags` |
| Tagger sovereignty escape hatch | `ETSCore` | `taggerModifyTags` |
| Relay paths, owner-only | `ETSChannel` | `applyTagsFor`, `applyTagsForMany`, `applyTagsForManyBestEffort` |

### Operation data flow

#### Read flow

1. Caller invokes a typed read method.
2. Validation checks inputs synchronously.
3. Address resolver resolves target contract addresses.
4. SDK emits `operation.start`.
5. SDK performs one read or one bounded `multicall`.
6. SDK maps raw tuples/structs into SDK domain objects.
7. SDK emits `operation.success` with latency and RPC count.
8. Errors become typed SDK errors with code, retriable flag, and raw cause.

#### Quote/build write flow

1. Caller invokes `build*Tx` or `quote*`.
2. Validation checks local input invariants.
3. SDK resolves channel address and required contract addresses.
4. SDK fetches any required chain-derived constants not already cached.
5. SDK computes fees through the channel contract when applicable.
6. SDK optionally simulates the write when `simulate: true`.
7. SDK returns a plain data object:
   - write request
   - resolved addresses
   - fee breakdown
   - derived tagging record ID if applicable
   - block number used for the quote
   - decoded simulation result if available

#### Execute flow

1. Caller explicitly calls `execute*` or uses the returned request with its own wallet flow.
2. If the SDK executes directly, it requires a `walletClient`.
3. The SDK submits a single `writeContract` call.
4. The SDK optionally waits for a receipt if the caller requests it.
5. The SDK decodes ETS events from the receipt and returns a typed execution result.

No write helper may:

- resubmit a failed transaction automatically
- alter gas parameters without explicit caller input
- swap signers
- switch RPC providers

## Data model and schemas

The SDK should define explicit runtime types instead of loosely passing `viem` objects around everywhere.

### Core configuration

```ts
export interface EtsSdkConfig {
  chainId: number;
  publicClient: PublicClient;
  walletClient?: WalletClient;
  addresses?: Partial<EtsContractAddresses>;
  defaultChannel?: EtsChannelRef;
  strict?: boolean; // default true
  instrumentation?: EtsInstrumentation;
  cachePolicy?: EtsCachePolicy;
}

export interface EtsContractAddresses {
  accessControls: Address;
  core: Address;
  token: Address;
  target: Address;
  channelFactory?: Address;
}

export type EtsChannelRef =
  | { address: Address; name?: never }
  | { name: string; address?: never };
```

Rules:

- If `chainId` is known to `@ethereum-tag-service/contracts`, missing addresses may be resolved from deployments.
- If `chainId` is unknown, the caller must provide a complete address set.
- `walletClient` is optional at construction time.

### Input schemas

```ts
export interface TaggingRecordInput {
  targetURI: string;
  tagStrings: string[];
  recordType: string;
}

export interface BuildApplyTagsTxInput extends TaggingRecordInput {
  account: Address;
  channel?: EtsChannelRef;
  simulate?: boolean;
}

export interface BuildReplaceTagsTxInput extends TaggingRecordInput {
  account: Address;
  channel?: EtsChannelRef;
  simulate?: boolean;
}

export interface BuildRemoveTagsTxInput extends TaggingRecordInput {
  account: Address;
  channel?: EtsChannelRef;
  simulate?: boolean;
}

export interface BuildCreateTagsTxInput {
  account: Address;
  tagStrings: string[];
  channel?: EtsChannelRef;
  simulate?: boolean;
}
```

Validation rules for v1:

- `targetURI` must be non-empty after trimming
- `recordType` must be non-empty after trimming
- `tagStrings` must contain at least one value
- each tag must start with `#`
- each tag must not contain spaces
- each tag must not be numeric only
- each tag must satisfy token min/max length bounds

Important implementation detail:

- Do not hardcode tag length bounds. Read `tagMinStringLength` and `tagMaxStringLength` from `ETSToken` once per SDK instance and cache them.

### Domain output models

```ts
export interface EtsTag {
  tagId: bigint;
  originalInput: string;
  displayVersion: string;
  machineName: string;
  coinAddress: Address;
  creator: Address;
  channel: Address;
  timestamp: bigint;
  coinDeployed: boolean;
}

export interface EtsTarget {
  targetId: bigint;
  targetURI: string;
  createdBy: Address;
  exists: boolean;
}

export interface EtsTaggingRecord {
  taggingRecordId: bigint;
  targetId: bigint;
  recordType: string;
  tagger: Address;
  channel: Address;
  tagIds: bigint[];
  exists: boolean;
}

export interface EtsChannel {
  address: Address;
  name: string;
  owner: Address;
  paused: boolean;
}
```

### Fee quote and write plan

```ts
export interface EtsFeeQuote {
  protocolFee: bigint;
  pluginFee: bigint;
  totalFee: bigint;
  quotedAtBlockNumber: bigint;
}

export interface EtsWritePlan<TArgs extends readonly unknown[] = readonly unknown[]> {
  kind: string;
  chainId: number;
  request: {
    address: Address;
    abi: Abi;
    functionName: string;
    args: TArgs;
    value?: bigint;
    account?: Address;
  };
  resolvedAddresses: EtsContractAddresses;
  channelAddress?: Address;
  feeQuote?: EtsFeeQuote;
  derivedIds?: {
    targetId?: bigint;
    taggingRecordId?: bigint;
    tagIds?: bigint[];
  };
  simulation?: {
    ok: true;
    request: SimulateContractReturnType;
  };
}
```

`EtsWritePlan` must be serializable except for raw ABI references. Avoid closures in the plan object.

### Execution result

```ts
export interface EtsExecutionResult {
  hash: Hash;
  receipt?: TransactionReceipt;
  decodedEvents?: EtsDecodedEvent[];
}

export type EtsDecodedEvent =
  | { eventName: "TagCreated"; args: unknown }
  | { eventName: "TagCoinDeployed"; args: unknown }
  | { eventName: "TargetCreated"; args: unknown }
  | { eventName: "EnrichTargetRequested"; args: unknown }
  | { eventName: "TaggingRecordCreated"; args: unknown }
  | { eventName: "TaggingRecordUpdated"; args: unknown }
  | { eventName: "TaggerSelfModified"; args: unknown }
  | { eventName: "TagsRelayedFor"; args: unknown }
  | { eventName: "JobSucceeded"; args: unknown }
  | { eventName: "JobFailed"; args: unknown };
```

### Error schema

```ts
export type EtsErrorCode =
  | "UNSUPPORTED_CHAIN"
  | "MISSING_CONTRACT_ADDRESS"
  | "CHAIN_MISMATCH"
  | "CHANNEL_NOT_FOUND"
  | "INVALID_CHANNEL_REF"
  | "INVALID_TAG"
  | "INVALID_TARGET_URI"
  | "INVALID_RECORD_TYPE"
  | "ACCOUNT_REQUIRED"
  | "WALLET_CLIENT_REQUIRED"
  | "SIMULATION_FAILED"
  | "RPC_READ_FAILED"
  | "RPC_WRITE_FAILED"
  | "RECEIPT_FAILED"
  | "CONTRACT_REVERT"
  | "ZERO_ADDRESS"
  | "UNEXPECTED_RESPONSE";

export interface EtsSdkErrorOptions {
  code: EtsErrorCode;
  message: string;
  cause?: unknown;
  retriable?: boolean;
  context?: Record<string, unknown>;
}
```

## Security and privacy model

### Security objectives

- The SDK must never become a custody point.
- The SDK must make all transaction intent explicit before submission.
- The SDK must minimize the chance of users sending invalid or misdirected transactions.
- The SDK must not leak secrets or wallet state through hidden environment reads or logging.

### Threat model

| Threat | Risk | Mitigation |
| --- | --- | --- |
| Wrong chain selected | Writes go to the wrong deployment | Require explicit `chainId`; verify `publicClient.chain.id`; fail on mismatch |
| Wrong contract addresses | Funds or writes sent to invalid targets | Resolve from vetted deployments or explicit full overrides; reject zero or missing addresses |
| Malicious or stale RPC | Caller sees bad reads or simulation | Never hide provider choice; include block number in quotes; preserve raw RPC errors |
| Fee drift between quote and submit | Underpay or overpay | Return quote block number; optionally re-simulate before execution; never silently adjust value |
| Input rewriting changes semantics | Provenance corruption | Strict mode rejects invalid input instead of rewriting it |
| Secret leakage | Private keys or provider keys end up in logs | SDK never reads env by default; never logs secrets; redaction helpers for optional instrumentation |
| Over-broad instrumentation | Sensitive inputs emitted to observability sinks | Default instrumentation payload excludes raw target URIs and full tag arrays unless caller opts in |
| Hidden fallback RPC | Inconsistent behavior and hard-to-debug failures | SDK never constructs fallback transports itself |
| Browser bundling of Node APIs | Runtime breakage or accidental secret access | No Node-only runtime dependencies; browser-safe package tests required |
| Supply-chain drift | ABI/version mismatch | Pin workspace dependencies; semver-gated releases; integration tests against current contracts package |

### Secrets handling

- The SDK must not accept raw private keys as part of its public API.
- The SDK must not expose convenience helpers like `createWalletClientFromPrivateKey`.
- Any examples that use a private key belong in test or CLI fixtures, not SDK runtime exports.
- If instrumentation includes RPC URLs, only emit hostname labels, not full URLs with query params or embedded keys.

### Privacy posture

ETS data becomes public once submitted on-chain, but pre-submission privacy still matters.

- By default, instrumentation payloads should avoid raw `targetURI` and instead emit:
  - `targetUriHash`
  - `recordType`
  - `tagCount`
- Debug mode may include raw values, but only when the caller explicitly opts in.
- The SDK must not persist local caches to disk.

### Security decisions

- No automatic approvals, token allowances, or external contract calls outside ETS contracts in v1.
- No message signing helpers in v1.
- No metadata fetchers in v1, which removes SSRF and content parsing risk from the SDK.

## Performance targets

These targets are for SDK overhead and RPC behavior, not chain confirmation time.

### Runtime targets

| Metric | Target |
| --- | --- |
| SDK construction | 0 RPC calls and under 1 ms CPU on warm import |
| Address resolution from known deployments | under 2 ms CPU, 0 RPC calls |
| `getTagByString` | 1 to 2 RPC calls max, p95 SDK overhead under 3 ms |
| `getTargetByURI` | 1 to 2 RPC calls max, p95 SDK overhead under 3 ms |
| `buildCreateTagsTx` | 1 to 2 RPC calls max, p95 SDK overhead under 5 ms excluding network |
| `buildApplyTagsTx` with channel name | 2 RPC calls baseline, 3 max with uncached tag bounds |
| `buildReplaceTagsTx` with channel name | 2 RPC calls baseline, 3 max with uncached tag bounds |
| `buildRemoveTagsTx` with channel name | 1 to 2 RPC calls max |
| Batch read API | use `multicall` for 2+ homogeneous reads, cap 50 items per batch |
| Package incremental browser bundle cost | under 45 KB gzip for core non-experimental surface excluding `viem` peer |

### Concurrency targets

- No public SDK method may trigger unbounded sequential per-tag RPC loops.
- For batch reads, use `publicClient.multicall` or bounded `Promise.all` with a hard cap.
- For fee quoting and planning, prefer one channel read rather than per-tag existence checks unless the operation truly needs tag IDs.

### Caching targets

Allowed caches:

- deployment addresses: permanent per SDK instance
- tag length bounds: 10-minute TTL per token contract address
- resolved channel names: optional short-lived cache, disabled by default in v1 to avoid stale surprises

Disallowed caches by default:

- tag existence
- target existence
- tagging record existence
- fee quotes

## Instrumentation plan

The SDK must be observable without forcing any logging library.

### Instrumentation interface

```ts
export interface EtsInstrumentation {
  emit(event: EtsInstrumentationEvent): void | Promise<void>;
}

export interface EtsInstrumentationEvent {
  type:
    | "operation.start"
    | "operation.success"
    | "operation.error"
    | "rpc.start"
    | "rpc.success"
    | "rpc.error"
    | "validation.error"
    | "simulation.success"
    | "simulation.error";
  operation: string;
  timestamp: string;
  chainId: number;
  durationMs?: number;
  rpcCount?: number;
  errorCode?: EtsErrorCode;
  retriable?: boolean;
  contract?: string;
  functionName?: string;
  metadata?: Record<string, unknown>;
}
```

### Required emitted fields

Every event must include:

- `operation`
- `chainId`
- `timestamp`

`operation.success` must additionally include:

- `durationMs`
- `rpcCount`
- if applicable, `metadata.quotedAtBlockNumber`

`operation.error` must additionally include:

- `errorCode`
- `retriable`
- `metadata.stage` such as `validate`, `resolve-addresses`, `quote`, `simulate`, `write`, `wait-receipt`

### Logging behavior

- No console logging by default.
- The SDK only emits to the instrumentation sink if provided.
- Tests must verify that all public methods produce the expected lifecycle events.

### Monorepo observability integration

For ETS internal consumers:

- Node consumers can adapt instrumentation events into structured JSON logs compatible with current processor logging style.
- Internal services may translate instrumentation events into Prometheus counters and histograms.
- Browser consumers may route the same events into app telemetry or development diagnostics.

### Recommended metrics for internal dashboards

Node services that use the SDK should emit:

- `ets_sdk_operation_duration_ms` histogram
- `ets_sdk_operation_errors_total` counter with labels `{operation,error_code}`
- `ets_sdk_rpc_calls_total` counter with labels `{operation,contract,function}`
- `ets_sdk_simulation_failures_total` counter
- `ets_sdk_chain_mismatch_total` counter

## Error handling, retries, and no silent fallback

### Philosophy

- Fail early on deterministic client problems.
- Fail loudly on configuration problems.
- Preserve raw revert and RPC context.
- Retry only when the caller explicitly opted in and only for operations that are safe to retry.
- Never hide a degraded transport or substitute a different provider or channel.

### Error handling rules

1. Validation errors are synchronous and must throw before any RPC call.
2. Address-resolution errors must include the requested chain ID and missing contract key.
3. Contract reverts must map to `CONTRACT_REVERT` or a narrower code when known, preserving the original revert text or signature in `cause`.
4. Failed simulations must not degrade into blind writes.
5. Failed receipt polling must not assume transaction failure or success; return a typed `RECEIPT_FAILED` error with the transaction hash.
6. Batch APIs must not drop partial failures silently. They either:
   - fail the entire call, or
   - return a result array with per-item success/error objects in an explicitly partial API

### Retry policy

Default v1 policy:

- Read retries: off
- Write submission retries: off
- Receipt polling retries: on only within `waitForTransactionReceipt` semantics from `viem`, not at SDK level

Optional explicit retry policy for reads:

```ts
export interface EtsRetryPolicy {
  readMaxAttempts: number; // default 1
  retryableErrorCodes: Array<"RPC_READ_FAILED">;
}
```

Constraints:

- Retry support is opt-in.
- Retries may only apply to idempotent reads.
- Each retry attempt must emit instrumentation events.
- Retries may not switch providers unless the caller supplied a `viem` client that already encapsulates its own fallback transport.

### No silent fallback rules

The SDK must never do any of the following without an explicit caller opt-in:

- switch from one chain ID to another
- switch from one channel to another
- fall back from deployment metadata to guessed addresses
- fall back from one RPC URL to another
- replace invalid tags with normalized variants
- ignore extra input fields
- skip simulation after a simulation failure
- suppress decoded revert data

### Known strictness decision

The current CLI appears to pass an `enrich` field alongside `TaggingRecordRawInput`, while the stable interface definition does not include that field. The SDK must choose strictness here:

- v1 write builders must accept only fields present in the on-chain tuple shape.
- Target enrichment should be modeled as a separate explicit operation through `requestEnrichTarget`.
- If a consumer wants a combined UX flow, that orchestration belongs in app code, not the base SDK mutation schema.

## Test plan

The test strategy must prove three things:

- the package is correct as a pure library
- it works against real ETS contracts
- it survives real bundling and caller wallet flows

### Unit tests

Tooling:

- `vitest`
- 100 percent local, no chain required

Scope:

- config validation
- address resolution from deployments and overrides
- channel reference resolution rules
- tag validation against mocked token min/max bounds
- error mapping from `viem` errors to SDK errors
- write-plan generation correctness
- instrumentation event emission
- cache behavior for safe constants only

Required unit test cases:

- unsupported chain with no overrides fails
- unknown channel name returns `CHANNEL_NOT_FOUND`
- extra fields in write input are rejected
- `buildApplyTagsTx` includes exact `value` from fee quote
- `buildRemoveTagsTx` sets no `value`
- simulation failure prevents plan execution helper from submitting
- strict mode preserves case and content of valid tag strings
- tag length bounds refresh after TTL expiry

Unit test logging expectations:

- no console output
- assert instrumentation events in memory
- on failure, test helper prints structured diff including expected request args versus actual request args

### Integration tests

Tooling:

- `vitest` or `jest` inside `packages/sdk/tests/integration`
- local Hardhat or Anvil deployment from `packages/contracts`
- real `viem` clients

Scope:

- resolved deployments on `localhost`, `baseSepolia`, and `base`
- actual reads against deployed contracts
- fee quoting against a real channel
- create tags
- apply, replace, remove tags
- request target enrichment event emission
- escape hatch flows
- event decoding from receipts

Required integration scenarios:

1. `createTags` through the default ETS channel returns `TagCreated` events and sequential tag IDs.
2. `applyTags` returns an exact fee quote, submits with that `value`, and produces a tagging record.
3. `replaceTags` charges only for net new tags according to the contract.
4. `removeTags` sends no value and either preserves or deletes the record based on resulting tag count.
5. `getTaggingRecordFromRawInput` matches the ID derived during `buildApplyTagsTx`.
6. `requestEnrichTarget` emits `EnrichTargetRequested`.
7. `taggerModifyTags` works for the original tagger and fails for another account.
8. Strict SDK validation catches invalid tags before the RPC call.

Integration logging expectations:

- every test case captures JSON records for:
  - chain ID
  - resolved contract addresses
  - operation name
  - fee quote
  - transaction hash
  - receipt block number
  - decoded ETS events
- failures must print:
  - raw revert or RPC cause
  - last built request
  - actual receipt status if available

Artifact location:

- `packages/sdk/test-artifacts/integration/*.jsonl` and gitignore it

### End-to-end tests

E2E must validate consumption patterns, not just core correctness.

Required E2E lanes:

1. Browser bundling lane
   - Vite example imports stable SDK entrypoint
   - builds successfully
   - executes a read-only smoke test in a browser-like runtime

2. Next-compatible lane
   - a tiny fixture imports the SDK in client-safe code
   - verifies tree-shaking and no Node built-in leakage

3. Node wallet lane
   - CLI-style consumer uses a passed `walletClient`
   - executes create/apply/remove flows end-to-end on localhost

4. Walletless planning lane
   - app-style consumer builds a write plan without a `walletClient`
   - submits through an external `writeContract` call
   - decodes receipt with SDK helpers

E2E logging expectations:

- write a JSON artifact per lane with:
  - package version
  - bundler name
  - import path used
  - operation timings
  - errors with stack and raw causes
- for bundler failures, capture the exact build stderr

### Contract drift tests

Add one test suite whose only purpose is to detect ABI or interface drift.

- Verify the tuple shapes used by the SDK still match the compiled ABIs.
- Verify required contract functions exist in exported ABIs.
- Fail CI if an ABI change breaks the SDK contract map.

### CI gates

Minimum required gates before internal adoption:

- unit tests green
- integration tests green on localhost
- browser bundling E2E green
- `pnpm build` green for the package
- `publint` green
- typecheck green with `strict` settings

## Rollout plan

### Release stages

Stage 0: internal scaffold only

- package exists in workspace
- no consumers yet
- stable core types and address resolver in place

Stage 1: internal alpha

- use the SDK for read-only operations in `packages/ets-cli`
- publish under `0.x`
- stable entrypoint includes reads and fee quoting only

Stage 2: internal beta

- migrate CLI create/apply/replace/remove flows
- add browser and Node examples
- start using the SDK in one frontend or example app path

Stage 3: stable v1

- public publish with semver docs
- stable surface for reads, write planning, and direct execution helpers
- experimental relay/batch owner operations still separated if not fully battle-tested

### Feature flags and stability controls

Because this is a library, feature flags should be package-level and consumer-level, not server-side.

Package-level controls:

- stable exports from `@ethereum-tag-service/sdk`
- experimental exports from `@ethereum-tag-service/sdk/experimental`

Consumer-level rollout flags for internal adopters:

- `USE_ETS_SDK_READS`
- `USE_ETS_SDK_WRITES`
- `USE_ETS_SDK_EXPERIMENTAL_RELAY`

Rules:

- first migrate read paths behind flags
- then migrate write paths behind flags
- keep old and new implementations side-by-side until parity tests pass
- remove old code only after one full release cycle of successful internal usage

### Migrations

On-chain migrations:

- none required

Repository migrations:

- add `packages/sdk`
- add `packages/sdk/SPEC.md`
- update root `SPECS.md`
- add examples
- add test jobs
- migrate `packages/ets-cli` call sites

Historical `sdk-core` migration:

- publish a migration guide mapping old concepts to new ones
- explicitly document that the new SDK is direct-contract and `viem`-native
- if there are active internal consumers of legacy naming, optionally add a short-lived `compat` subpath with thin aliases only after the core surface is stable

### Backwards compatibility policy

Before `1.0.0`:

- changes are allowed but must be documented in `CHANGELOG.md`
- no breaking changes without migration notes

After `1.0.0`:

- stable root exports are semver-protected
- experimental subpath may change faster

## Implementation plan and dependency graph

The task breakdown below is intended for parallel coding agents.

### Workstreams

| ID | Task | Output | Depends on |
| --- | --- | --- | --- |
| SDK-00 | Confirm scope and write package spec | `packages/sdk/SPEC.md`, acceptance list | none |
| SDK-01 | Scaffold package | `package.json`, `tsconfig.json`, `src/index.ts`, build config | SDK-00 |
| SDK-02 | Define core types and errors | config types, domain models, error codes, error classes | SDK-01 |
| SDK-03 | Implement address resolver | deployments integration, overrides, chain checks | SDK-02 |
| SDK-04 | Implement validation layer | tag, target, record, channel validators | SDK-02 |
| SDK-05 | Implement instrumentation adapter | event types, emitter wrapper, test sink | SDK-02 |
| SDK-06 | Implement read modules | tags, targets, records, channels reads | SDK-03, SDK-04, SDK-05 |
| SDK-07 | Implement fee quote and write planner core | generic plan shape, simulation wrapper | SDK-03, SDK-04, SDK-05 |
| SDK-08 | Implement tag mutations | create tags builder and executor | SDK-07 |
| SDK-09 | Implement record mutations | apply, replace, remove, escape hatch | SDK-07 |
| SDK-10 | Implement target mutations | create target, request enrichment | SDK-07 |
| SDK-11 | Implement event decoding | receipt parsers and decoded event models | SDK-06, SDK-07 |
| SDK-12 | Implement experimental relay module | owner-only relay and batch methods | SDK-07, SDK-11 |
| SDK-13 | Unit tests | full unit suite and helpers | SDK-02 through SDK-12 incrementally |
| SDK-14 | Integration harness | local chain tests and artifacts | SDK-06 through SDK-12 |
| SDK-15 | E2E examples | browser, Next-compatible, Node, walletless fixtures | SDK-06 through SDK-12 |
| SDK-16 | Internal consumer migration | migrate `packages/ets-cli` reads first, then writes | SDK-06, SDK-08, SDK-09, SDK-10, SDK-11 |
| SDK-17 | Docs and release wiring | README, root specs, changesets, CI jobs | SDK-13, SDK-14, SDK-15 |

### Suggested agent allocation

Agent lane A: foundation

- SDK-00
- SDK-01
- SDK-02
- SDK-03
- SDK-05

Agent lane B: validation and reads

- SDK-04
- SDK-06
- SDK-13 unit tests for read and validation paths

Agent lane C: write planner and mutations

- SDK-07
- SDK-08
- SDK-09
- SDK-10
- SDK-11

Agent lane D: advanced owner operations and hardening

- SDK-12
- contract drift tests
- performance benchmark harness

Agent lane E: adoption and verification

- SDK-14
- SDK-15
- SDK-16
- SDK-17

### File reservation guidance for parallel agents

- Foundation lane reserves `packages/sdk/package.json`, `packages/sdk/tsconfig.json`, `packages/sdk/src/client/**`, `packages/sdk/src/config/**`, `packages/sdk/src/errors/**`, `packages/sdk/src/instrumentation/**`
- Read lane reserves `packages/sdk/src/tags/**`, `packages/sdk/src/targets/**`, `packages/sdk/src/records/get*`, `packages/sdk/src/channels/get*`
- Write lane reserves `packages/sdk/src/records/build*`, `packages/sdk/src/tags/build*`, `packages/sdk/src/targets/build*`, `packages/sdk/src/events/**`
- Adoption lane reserves `packages/ets-cli/**`, `examples/**`, `packages/sdk/tests/**`, and docs files as needed

### Detailed delivery order

1. Create the package scaffold and spec.
2. Lock down error codes, config types, and plan/result schemas before operation code starts.
3. Land address resolution and validation first so all later modules share the same primitives.
4. Land read-only APIs and tests.
5. Land write planning with no direct execution first.
6. Add optional execution helpers after plan objects are stable.
7. Add receipt decoding.
8. Migrate one internal consumer to reads.
9. Migrate one internal consumer to writes.
10. Only then expose experimental relay methods.

## Acceptance criteria

The SDK is ready for internal adoption when all of the following are true.

- `packages/sdk` builds cleanly and exports a documented stable root API.
- Reads cover tags, targets, channels, and tagging records.
- Write planning covers create tags, apply, replace, remove, create target, request enrichment, and tagger escape hatch.
- The SDK never requires ETS infrastructure beyond chain RPC.
- No runtime path reads env vars or private keys implicitly.
- All write builders are strict and reject unknown fields.
- Integration tests prove behavior against real ETS contracts on localhost.
- E2E tests prove browser and Node consumption.
- `packages/ets-cli` uses the SDK for at least one read path and one write path behind feature flags.
- Root docs and package spec are updated.

## Deferred items

These may be implemented after v1 core if they increase scope too much.

- plugin management helpers for channel owners
- richer batch read APIs
- Graph/subgraph companion query package
- React hooks package
- legacy `sdk-core` compatibility subpath
- persistent caching or offline support

## Final recommendation

Build the SDK as a strict, contract-first planning and execution library, not as an opinionated application facade.

The best v1 is:

- small
- explicit
- browser-safe
- signer-agnostic
- fully instrumented
- strict about failures

That gives ETS one canonical client surface without undermining protocol simplicity or user sovereignty.
