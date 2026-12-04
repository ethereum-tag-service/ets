# ETS SDK — Implementation Plan

## Context

Every consumer in the ETS monorepo (CLI, explorer, processors) independently creates viem clients, resolves contract addresses, makes raw `readContract`/`writeContract` calls with inline ABIs, and implements its own error handling and transaction confirmation logic. This duplication makes onboarding new consumers expensive and introduces inconsistencies.

**Goal**: Create `@ethereum-tag-service/sdk` — a public TypeScript SDK that wraps ETS smart contract interactions into a typed, ergonomic API. The first consumer is `packages/ets-cli`, which validates the API surface against real usage.

**Scope**: Contract interactions only. Subgraph query module deferred to a future phase.

---

## Goals / Non-Goals

### Goals
- Typed wrappers for all 6 ETS contracts (AccessControls, Core, Token, Target, Channel, ChannelFactory)
- Client factory that primarily accepts caller-owned `viem` clients, plus an explicit helper for `network + rpcUrl` bootstrapping
- All ~40 read operations and ~10 write operations from the CLI, properly typed
- Transaction helpers: confirmation, fee calculation, and event parsing
- Stable v1 support for all channel relay methods: `applyTagsFor`, `applyTagsForMany`, and `applyTagsForManyBestEffort`
- Experimental waiters for eventual off-chain outcomes such as TAG coin deployment
- Explicit error hierarchy — no silent failures
- Public npm package (`@ethereum-tag-service/sdk`) with ESM + CJS, full TypeScript declarations
- Migrate `packages/ets-cli` to consume the SDK (validation)

### Non-Goals
- Subgraph / GraphQL queries (future phase)
- React hooks or frontend-specific code
- Server-side signing / API key auth service
- wagmi integration (consumers can pass wagmi clients as BYO)
- Clanker SDK integration (SDK wraps on-chain state only)
- Channel plugin management in the stable v1 entry point (defer to a later phase)
- Hidden retries, hidden RPC fallback, or hidden recovery logic for writes
- Opinionated caching of mutable chain state (tag existence, fee quotes)
- Backward-compatibility with the removed historical `sdk-core` API surface

---

## Architecture

### Components & Boundaries

```
@ethereum-tag-service/sdk
├── Client Factory ──────── Binds caller-owned viem PublicClient + WalletClient
├── Contract Modules ────── Domain-grouped typed wrappers (tags, channels, targets, tagging, access)
├── Transaction Helpers ─── Confirmation, fee computation, event parsing
├── Experimental Waiters ── Explicit opt-in eventual-consistency helpers
├── Types ───────────────── Domain types, error hierarchy, result types
└── Internal ────────────── Chain metadata, address lookup, capability detection

Dependencies:
  @ethereum-tag-service/contracts ── ABIs + deployment addresses (direct dependency, version-pinned by the SDK)
  viem ─────────────────────────── Blockchain client (peer dep)

Exports:
  @ethereum-tag-service/sdk
  @ethereum-tag-service/sdk/types
  @ethereum-tag-service/sdk/errors
  @ethereum-tag-service/sdk/experimental
```

### Data Flow

```
Consumer (CLI, bot, frontend)
  │
  ├─ createETSClient({ publicClient, walletClient })
  │     │
  │     ├─ Validates chain identity from caller-owned client
  │     ├─ Resolves contract addresses from @ethereum-tag-service/contracts/deployments
  │     └─ Detects feature capabilities from resolved addresses + ABI surface
  │
  ├─ client.tags.getOrCreate(["#defi", "#ethereum"], { channel: { name: "ETSChannel" } })
  │     │
  │     ├─ resolveChannelAddress({ name: "ETSChannel" }) → AccessControls.getChannelAddressFromName
  │     ├─ Build write plan for Channel.getOrCreateTagIds
  │     ├─ Optionally simulate
  │     ├─ Submit via wallet client
  │     ├─ Wait for receipt → tx/confirmation.ts
  │     └─ Return { hash, receipt, tagIds, newlyCreatedTagIds }
  │
  └─ client.tags.getById(42n)
        └─ Token.getTagById → return typed Tag struct
```

### Invariants

1. **Read-only by default**: `createETSClient()` without write capability returns `ETSReadClient` — write methods do not exist on the type.
2. **No silent failures**: Every contract call that fails throws a typed `ETSError` subclass with contract name, function name, and cause.
3. **Consistent consumer naming**: Reads use `getBy*`, `existsBy*`, and `getAddressBy*` patterns across domains. Methods that compose multiple contract reads into one SDK result are documented as derived helpers.
4. **Channel resolution via typed ref**: Methods accepting a channel take an `ETSChannelRef` — either `{ name: "ETSChannel" }` or `{ address: "0x..." }`. No guessing from raw strings.
5. **Dual write API**: Every write has a convenience method (`applyTags`) that auto-executes AND a plan method (`buildApplyTagsTx`) that returns an inspectable `ETSWritePlan`. Frontends use the plan; CLI uses convenience.
6. **No global state**: Each client instance is self-contained. No module-level caches, no singletons.
7. **No implicit environment access**: The SDK never reads `process.env` during construction or operation.
8. **No implicit transport fallback**: `network` resolves chain metadata and deployment aliases only. The SDK never chooses a public RPC endpoint for the caller unless the caller explicitly opts into an experimental unsafe mode.
9. **No implicit network or channel**: `chainId` or `network` must be explicit. No default channel unless the caller configured one.
10. **Unknown addresses are hard errors**: Zero-address returns and missing contract addresses throw — never return null.
11. **Stable surface is on-chain only**: Stable exports model contract state and receipt events only. Eventual off-chain outcomes such as TAG coin deployment waiters live under `@ethereum-tag-service/sdk/experimental`.

---

## Package Structure

```
packages/sdk/
├── package.json
├── tsconfig.json
├── tsup.config.ts
├── CLAUDE.md
├── SPEC.md
├── src/
│   ├── index.ts                  # Main entry: createETSClient, types re-exports
│   ├── types.ts                  # NetworkName, TagParams, Tag, Target, TransactionResult, etc.
│   ├── errors.ts                 # ETSError, ETSContractError, ETSChannelNotFoundError, etc.
│   ├── client.ts                 # createETSClient() and createETSClientFromNetwork()
│   ├── capabilities.ts           # Feature availability from resolved addresses + ABI surface
│   │
│   ├── contracts/                # One file per domain (not per contract)
│   │   ├── index.ts              # Re-exports
│   │   ├── tags.ts               # ETSToken reads + ETSChannel.getOrCreateTagIds write
│   │   ├── channels.ts           # ETSChannel r/w + ETSChannelFactory.addChannel + AccessControls lookups
│   │   ├── targets.ts            # ETSTarget reads + writes
│   │   ├── tagging.ts            # ETSCore queries + ETSChannel.applyTags/removeTags/replaceTags
│   │   └── access.ts             # ETSAccessControls reads (roles, platform addr, channel lookups)
│   │
│   ├── tx/                       # Stable transaction helpers
│   │   ├── index.ts
│   │   ├── confirmation.ts       # waitForTx wrapper with status check
│   │   ├── fees.ts               # computeTaggingFee wrapper
│   │   ├── events.ts             # Parse receipt logs for ETS events (TagCreated, TargetCreated, etc.)
│   ├── experimental/
│   │   └── waiters.ts            # Explicit opt-in waiters for eventual off-chain outcomes
│   │
│   ├── validation/               # Input validation (pre-RPC checks)
│   │   ├── tags.ts               # Tag format, # prefix, length bounds (from chain)
│   │   ├── targets.ts            # URI non-empty
│   │   └── channels.ts           # ETSChannelRef validation
│   │
│   └── internal/                 # Not exported — implementation details
│       ├── network.ts            # Network name → { chain, deploymentAlias }
│       ├── resolve.ts            # resolveChannelAddress(), resolveContractAddress()
│       └── cache.ts              # TTL cache for tag length bounds + deployment addresses
│
└── test/
    ├── unit/                     # Mock viem clients, test each module
    │   ├── tags.test.ts
    │   ├── channels.test.ts
    │   ├── targets.test.ts
    │   ├── tagging.test.ts
    │   ├── access.test.ts
    │   ├── client.test.ts
    │   └── errors.test.ts
    └── integration/              # Localhost-first integration with optional fork compatibility
        └── sdk.integration.test.ts
```

---

## API Surface

### Client Creation

```typescript
import { createETSClient, createETSClientFromNetwork } from "@ethereum-tag-service/sdk";

// Preferred: caller-owned clients
const reader = createETSClient({ publicClient: myPublicClient });

// Explicit bootstrap helper when the caller wants network alias + rpcUrl
import { privateKeyToAccount } from "viem/accounts";
const client = createETSClientFromNetwork({
  network: "baseSepolia",
  rpcUrl: process.env.RPC_URL_BASE_SEPOLIA!,
  account: privateKeyToAccount("0x..."),
});

// With default channel (avoids passing channel on every call)
const client = createETSClient({
  publicClient: myPublicClient,
  walletClient: myWalletClient,
  defaultChannel: { name: "ETSChannel" },
});

// BYO viem clients (wagmi, custom transport, etc.)
const custom = createETSClient({
  publicClient: myPublicClient,
  walletClient: myWalletClient, // optional → read-only if omitted
  contracts: {                   // required when using BYO clients
    accessControls: "0x...",
    token: "0x...",
    target: "0x...",
    core: "0x...",
    channelFactory: "0x...",
  },
});

// With instrumentation (optional, no logging by default)
const instrumented = createETSClient({
  publicClient: myPublicClient,
  instrumentation: { emit: (event) => console.log(JSON.stringify(event)) },
});

// Capability detection
await instrumented.capabilities();
// → { channelFactory: true, relay: true, experimentalWaiters: true }
```

### Tags Module (wraps ETSToken + ETSChannel)

```typescript
// Reads
await client.tags.getById(42n);                    // → Tag { tagId, displayVersion, machineName, coinAddress, creator, channel, timestamp }
await client.tags.getByString("#ethereum");         // → Tag
await client.tags.getByCoinAddress("0x...");        // → Tag
await client.tags.existsById(42n);                  // → boolean
await client.tags.existsByString("#ethereum");      // → boolean
await client.tags.existsByCoinAddress("0x...");     // → boolean
await client.tags.getIdByString("#ethereum");       // → bigint
await client.tags.getCoinAddress(42n);              // → Address
await client.tags.totalCreated();                   // → bigint

// Writes (only on ETSClient, not ETSReadClient)
await client.tags.getOrCreate(["#defi", "#ethereum"], { channel: { name: "ETSChannel" } });
// → TagResolveResult { hash, receipt, tagIds, newlyCreatedTagIds }
```

### Channels Module (wraps ETSChannel + ETSChannelFactory + ETSAccessControls)

```typescript
// Reads
await client.channels.getByAddress("0x...");            // → ChannelInfo { address, name, owner, creator, paused }
await client.channels.getByName("ETSChannel");          // → ChannelInfo
await client.channels.getAddressByName("ETSChannel");   // → Address
await client.channels.getNameByAddress("0x...");        // → string
await client.channels.getAddressByOwner("0x...");       // → Address
await client.channels.existsByAddress("0x...");         // → boolean
await client.channels.existsByName("ETSChannel");       // → boolean
await client.channels.isPaused({ address: "0x..." });   // → boolean
await client.channels.isActive("0x...");                // → boolean

// Writes
await client.channels.create("MyChannel");              // → TransactionResult { hash, receipt }
await client.channels.pause({ address: "0x..." });      // → TransactionResult
await client.channels.unpause({ address: "0x..." });    // → TransactionResult
await client.channels.changeOwner({ address: "0x..." }, "0xNewOwner..."); // → TransactionResult
await client.channels.withdrawETH({ address: "0x..." }, "0xTreasury...", 1_000_000_000_000_000n);
// → TransactionResult

// Relay / sponsorship writes (stable v1, names stay close to the contracts)
await client.channels.applyTagsFor(
  [{ targetURI: "https://...", tagStrings: ["#eth"], recordType: "bookmark" }],
  "0xTagger...",
  { channel: { address: "0x..." } }
);                                                      // → TransactionResult

await client.channels.applyTagsForMany(
  [{ targetURI: "https://...", tagStrings: ["#eth"], recordType: "bookmark" }],
  ["0xTagger..."],
  { channel: { address: "0x..." } }
);                                                      // → TransactionResult

await client.channels.applyTagsForManyBestEffort(
  [{ targetURI: "https://...", tagStrings: ["#eth"], recordType: "bookmark" }],
  ["0xTagger..."],
  ["0xjobid..."],
  { channel: { address: "0x..." } }
);                                                      // → RelayJobResult with decoded JobSucceeded / JobFailed events

// Plugin management is intentionally deferred from stable v1.
```

### Tagging Module (wraps ETSCore + ETSChannel)

```typescript
// Reads
await client.tagging.quoteFee(tagParams, { channel: { name: "ETSChannel" } });
// → ETSFeeQuote { protocolFee, pluginFee, totalFee, quotedAtBlockNumber }

await client.tagging.computeIdByInput(tagParams, channelAddr, taggerAddr);      // → bigint
await client.tagging.computeIdByCompositeKey(targetId, "bookmark", channelAddr, taggerAddr);
// → bigint

await client.tagging.existsById(recordId);                                      // → boolean
await client.tagging.existsByInput(tagParams, channelAddr, taggerAddr);         // → boolean
await client.tagging.existsByCompositeKey(targetId, "bookmark", channelAddr, taggerAddr);
// → boolean

await client.tagging.getById(recordId);                                         // → TaggingRecord
await client.tagging.getByInput(tagParams, channelAddr, taggerAddr);            // → TaggingRecord
await client.tagging.getByCompositeKey(targetId, "bookmark", channelAddr, taggerAddr);
// → TaggingRecord

// Convenience writes (auto-execute, return receipt)
await client.tagging.applyTags(tagParams, { channel: { name: "ETSChannel" } });
// → TransactionResult { hash, receipt }  (fee auto-calculated and sent as value)

await client.tagging.removeTags(tagParams, { channel: { name: "ETSChannel" } });
await client.tagging.replaceTags(tagParams, { channel: { name: "ETSChannel" } });

// Plan writes (return inspectable request — caller submits via own wallet flow)
const plan = await client.tagging.buildApplyTagsTx(tagParams, { channel: { name: "ETSChannel" } });
// → ETSWritePlan { request: { address, abi, functionName, args, value }, feeQuote, derivedIds }
// Caller can inspect, then: walletClient.writeContract(plan.request)

// Tagger sovereignty escape hatch (bypasses channel, goes through ETSCore)
await client.tagging.modifyTags(recordId, tagIds, "append");
```

### Targets Module (wraps ETSTarget)

```typescript
// Reads
await client.targets.getById(targetId);          // → Target { targetId, targetURI, createdBy, exists }
await client.targets.getByURI("https://...");     // → Target
await client.targets.existsById(targetId);        // → boolean
await client.targets.existsByURI("https://...");  // → boolean
await client.targets.computeId("https://...");    // → bigint

// Writes
await client.targets.getOrCreate("https://...");  // → TransactionResult & { targetId }
await client.targets.create("https://...");       // → TransactionResult & { targetId }
await client.targets.requestEnrich(targetId);     // → TransactionResult
```

### Access Module (wraps ETSAccessControls)

```typescript
await client.access.getPlatformAddress();                    // → Address
await client.access.hasRole(roleHash, address);              // → boolean
await client.access.isAdmin(address);                        // → boolean
await client.access.isEventProcessor(address);               // → boolean
await client.access.isChannelFactory(address);               // → boolean
await client.access.isSmartContract(address);                // → boolean
await client.access.isRegisteredChannel("0x...");            // → boolean
await client.access.isRegisteredChannelByName("ETSChannel"); // → boolean
await client.access.isActiveChannel("0x...");                // → boolean
await client.access.getChannelAddressFromOwner(address);     // → Address
await client.access.getChannelAddressFromName("ETSChannel"); // → Address
await client.access.getChannelNameFromAddress("0x...");      // → string
await client.access.roles();                                 // → { CHANNEL_ADMIN, EVENT_PROCESSOR, SMART_CONTRACT, CHANNEL_FACTORY, DEFAULT_ADMIN }
```

---

## Data Model / Schemas

### Domain Types (src/types.ts)

```typescript
export type NetworkName = "localhost" | "anvilFork" | "baseSepolia" | "staging" | "base";

export interface ContractAddresses {
  accessControls: Address;
  token: Address;
  target: Address;
  core: Address;
  channelFactory: Address;
  enrichTarget?: Address;
}

// Channel reference — discriminated union, not raw string guessing
export type ETSChannelRef =
  | { address: Address; name?: never }
  | { name: string; address?: never };

export interface TaggingRecordInput {
  targetURI: string;
  tagStrings: string[];
  recordType: string;
}
// Note: `enrich` is NOT part of the on-chain tagging tuple.
// Target enrichment is a separate operation via targets.requestEnrich().

export interface Tag {
  tagId: bigint;
  originalInput: string;
  displayVersion: string;
  machineName: string;
  coinAddress: Address;
  creator: Address;
  channel: Address;
  timestamp: bigint;
}

export interface Target {
  targetId: bigint;
  targetURI: string;
  createdBy: Address;
  exists: boolean;
}

export interface ChannelInfo {
  address: Address;
  name: string;
  owner: Address;
  creator: Address;
  paused: boolean;
}

export interface TaggingRecord {
  tagIds: bigint[];
  targetId: bigint;
  recordType: string;
  channel: Address;
  tagger: Address;
}

export interface TransactionResult {
  hash: `0x${string}`;
  receipt: TransactionReceipt;
  decodedEvents?: ETSDecodedEvent[];  // Parsed ETS-specific events from receipt
}

export interface TagResolveResult extends TransactionResult {
  tagIds: bigint[];
  newlyCreatedTagIds: bigint[];
}

// Fee quote with freshness metadata
export interface ETSFeeQuote {
  protocolFee: bigint;
  pluginFee: bigint;
  totalFee: bigint;
  quotedAtBlockNumber: bigint;
}

// Inspectable write plan — caller can submit via own wallet flow
export interface ETSWritePlan {
  kind: string;  // "applyTags" | "removeTags" | "replaceTags" | "createTags" | etc.
  request: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args: readonly unknown[];
    value?: bigint;
  };
  channelAddress?: Address;
  feeQuote?: ETSFeeQuote;
  derivedIds?: {
    targetId?: bigint;
    taggingRecordId?: bigint;
    tagIds?: bigint[];
  };
}

export interface ETSCapabilities {
  channelFactory: boolean;
  relay: boolean;
  experimentalWaiters: boolean;
}

export interface RelayJobResult extends TransactionResult {
  jobResults?: Array<
    | { jobId: `0x${string}`; status: "succeeded"; tagger: Address; fee: bigint; tagCount: bigint }
    | { jobId: `0x${string}`; status: "failed"; tagger: Address; reason?: string }
  >;
}

// Reader/Writer interfaces (one per domain, defines which methods exist)
export interface TagReader {
  getById(tagId: bigint): Promise<Tag>;
  getByString(tag: string): Promise<Tag>;
  getByCoinAddress(coinAddress: Address): Promise<Tag>;
  existsById(tagId: bigint): Promise<boolean>;
  existsByString(tag: string): Promise<boolean>;
  existsByCoinAddress(coinAddress: Address): Promise<boolean>;
  getIdByString(tag: string): Promise<bigint>;
  getCoinAddress(tagId: bigint): Promise<Address>;
  totalCreated(): Promise<bigint>;
}
export interface TagWriter {
  getOrCreate(tags: string[], opts: { channel?: ETSChannelRef }): Promise<TagResolveResult>;
  buildGetOrCreateTx(tags: string[], opts: { channel?: ETSChannelRef }): Promise<ETSWritePlan>;
}

export interface ChannelReader {
  getByAddress(channel: Address): Promise<ChannelInfo>;
  getByName(name: string): Promise<ChannelInfo>;
  getAddressByName(name: string): Promise<Address>;
  getNameByAddress(address: Address): Promise<string>;
  getAddressByOwner(owner: Address): Promise<Address>;
  existsByAddress(address: Address): Promise<boolean>;
  existsByName(name: string): Promise<boolean>;
  isPaused(channel: ETSChannelRef): Promise<boolean>;
  isActive(address: Address): Promise<boolean>;
}

export interface ChannelWriter {
  create(name: string, opts?: ETSExecuteOptions): Promise<TransactionResult>;
  pause(channel: ETSChannelRef, opts?: ETSExecuteOptions): Promise<TransactionResult>;
  unpause(channel: ETSChannelRef, opts?: ETSExecuteOptions): Promise<TransactionResult>;
  changeOwner(channel: ETSChannelRef, newOwner: Address, opts?: ETSExecuteOptions): Promise<TransactionResult>;
  withdrawETH(
    channel: ETSChannelRef,
    to: Address,
    amount: bigint,
    opts?: ETSExecuteOptions
  ): Promise<TransactionResult>;
  applyTagsFor(
    input: TaggingRecordInput[],
    tagger: Address,
    opts: { channel?: ETSChannelRef } & ETSExecuteOptions
  ): Promise<TransactionResult>;
  applyTagsForMany(
    input: TaggingRecordInput[],
    taggers: Address[],
    opts: { channel?: ETSChannelRef } & ETSExecuteOptions
  ): Promise<TransactionResult>;
  applyTagsForManyBestEffort(
    input: TaggingRecordInput[],
    taggers: Address[],
    jobIds: `0x${string}`[],
    opts: { channel?: ETSChannelRef } & ETSExecuteOptions
  ): Promise<RelayJobResult>;
}

export interface TargetReader {
  getById(targetId: bigint): Promise<Target>;
  getByURI(targetURI: string): Promise<Target>;
  existsById(targetId: bigint): Promise<boolean>;
  existsByURI(targetURI: string): Promise<boolean>;
  computeId(targetURI: string): Promise<bigint>;
}

export interface TargetWriter {
  getOrCreate(targetURI: string, opts?: ETSExecuteOptions): Promise<TransactionResult & { targetId: bigint }>;
  create(targetURI: string, opts?: ETSExecuteOptions): Promise<TransactionResult & { targetId: bigint }>;
  requestEnrich(targetId: bigint, opts?: ETSExecuteOptions): Promise<TransactionResult>;
}

export interface TaggingReader {
  quoteFee(input: TaggingRecordInput, opts: { channel: ETSChannelRef }): Promise<ETSFeeQuote>;
  computeIdByInput(input: TaggingRecordInput, channel: Address, tagger: Address): Promise<bigint>;
  computeIdByCompositeKey(targetId: bigint, recordType: string, channel: Address, tagger: Address): Promise<bigint>;
  existsById(recordId: bigint): Promise<boolean>;
  existsByInput(input: TaggingRecordInput, channel: Address, tagger: Address): Promise<boolean>;
  existsByCompositeKey(targetId: bigint, recordType: string, channel: Address, tagger: Address): Promise<boolean>;
  getById(recordId: bigint): Promise<TaggingRecord>;
  getByInput(input: TaggingRecordInput, channel: Address, tagger: Address): Promise<TaggingRecord>;
  getByCompositeKey(targetId: bigint, recordType: string, channel: Address, tagger: Address): Promise<TaggingRecord>;
}
export interface TaggingWriter {
  applyTags(input: TaggingRecordInput, opts: { channel?: ETSChannelRef }): Promise<TransactionResult>;
  removeTags(input: TaggingRecordInput, opts: { channel?: ETSChannelRef }): Promise<TransactionResult>;
  replaceTags(input: TaggingRecordInput, opts: { channel?: ETSChannelRef }): Promise<TransactionResult>;
  buildApplyTagsTx(input: TaggingRecordInput, opts: { channel?: ETSChannelRef }): Promise<ETSWritePlan>;
  buildRemoveTagsTx(input: TaggingRecordInput, opts: { channel?: ETSChannelRef }): Promise<ETSWritePlan>;
  buildReplaceTagsTx(input: TaggingRecordInput, opts: { channel?: ETSChannelRef }): Promise<ETSWritePlan>;
  modifyTags(
    recordId: bigint,
    tagIds: bigint[],
    action: "append" | "replace" | "remove",
    opts?: ETSExecuteOptions
  ): Promise<TransactionResult>;
}

export interface ETSExecuteOptions {
  simulate?: boolean;
  maxQuoteAgeBlocks?: bigint;
  signal?: AbortSignal;
}

export interface AccessReader {
  getPlatformAddress(): Promise<Address>;
  hasRole(roleHash: `0x${string}`, address: Address): Promise<boolean>;
  isAdmin(address: Address): Promise<boolean>;
  isEventProcessor(address: Address): Promise<boolean>;
  isChannelFactory(address: Address): Promise<boolean>;
  isSmartContract(address: Address): Promise<boolean>;
  isRegisteredChannel(address: Address): Promise<boolean>;
  isRegisteredChannelByName(name: string): Promise<boolean>;
  isActiveChannel(address: Address): Promise<boolean>;
  getChannelAddressFromOwner(owner: Address): Promise<Address>;
  getChannelAddressFromName(name: string): Promise<Address>;
  getChannelNameFromAddress(address: Address): Promise<string>;
  roles(): Promise<{
    CHANNEL_ADMIN: `0x${string}`;
    EVENT_PROCESSOR: `0x${string}`;
    SMART_CONTRACT: `0x${string}`;
    CHANNEL_FACTORY: `0x${string}`;
    DEFAULT_ADMIN: `0x${string}`;
  }>;
}

// All exported public interfaces must be fully enumerated here and in SPEC.md.
// Do not leave reader/writer interfaces implicit; coding agents need exact signatures before implementation starts.

// Client type discrimination
export interface ETSReadClient {
  tags: TagReader;
  channels: ChannelReader;
  targets: TargetReader;
  tagging: TaggingReader;
  access: AccessReader;
  capabilities(): Promise<ETSCapabilities>;
}

export interface ETSClient extends ETSReadClient {
  tags: TagReader & TagWriter;
  channels: ChannelReader & ChannelWriter;
  targets: TargetReader & TargetWriter;
  tagging: TaggingReader & TaggingWriter;
}

// Decoded ETS events from transaction receipts
export type ETSDecodedEvent =
  | { eventName: "TagCreated"; tagId: bigint; tag: string; creator: Address }
  | { eventName: "TargetCreated"; targetId: bigint; targetURI: string }
  | { eventName: "TaggingRecordCreated"; taggingRecordId: bigint }
  | { eventName: "TaggingRecordUpdated"; taggingRecordId: bigint }
  | { eventName: "EnrichTargetRequested"; targetId: bigint }
  | { eventName: "TaggerSelfModified"; taggingRecordId: bigint }
  | { eventName: string; args: Record<string, unknown> };  // Fallback for unknown events

export type ETSErrorCode =
  | "UNSUPPORTED_CHAIN"
  | "MISSING_CONTRACT_ADDRESS"
  | "CHAIN_MISMATCH"
  | "CHANNEL_NOT_FOUND"
  | "INVALID_CHANNEL_REF"
  | "INVALID_TAG"
  | "INVALID_TARGET_URI"
  | "SIMULATION_FAILED"
  | "RPC_READ_FAILED"
  | "RPC_WRITE_FAILED"
  | "RECEIPT_FAILED"
  | "CONTRACT_REVERT"
  | "TIMEOUT";

// Instrumentation interface — pluggable, no logging by default
export interface ETSInstrumentation {
  emit(event: ETSInstrumentationEvent): void;
}

export interface ETSInstrumentationEvent {
  type:
    | "operation.start"
    | "operation.success"
    | "operation.error"
    | "rpc.start"
    | "rpc.success"
    | "rpc.error"
    | "validation.error"
    | "simulation.success"
    | "simulation.error"
    | "internal.warning";
  operation: string;
  timestamp: string;
  chainId: number;
  durationMs?: number;
  rpcCount?: number;
  errorCode?: ETSErrorCode;
  retriable?: boolean;
  stage?: "validate" | "resolve" | "quote" | "simulate" | "write" | "waitReceipt";
  contract?: string;
  functionName?: string;
  metadata?: Record<string, unknown>;
}
```

---

## Error Handling — No Silent Fallbacks

### Error Hierarchy (src/errors.ts)

```
ETSError (base, code: ETSErrorCode, retriable: boolean, context: Record<string, unknown>)
├── ETSContractError (contractName, functionName, cause)
│   ├── ETSChannelNotFoundError (channelName)
│   ├── ETSTagNotFoundError (tag)
│   ├── ETSTargetNotFoundError (targetIdOrURI)
│   ├── ETSRecordNotFoundError (recordId)
│   ├── ETSTransactionFailedError (hash, receipt)
│   └── ETSSimulationFailedError (contractName, functionName, revertReason)
├── ETSNetworkError (network)
│   └── ETSContractNotDeployedError (contractName, network)
├── ETSTimeoutError (operation, timeoutMs)
└── ETSValidationError (field, value)
    └── ETSInvalidTagError (tag, reason)  // e.g. missing # prefix, length bounds
```

### Principles
- **Every contract call is wrapped in try/catch** — viem errors are caught and re-thrown as `ETSContractError` with the contract name, function name, and original error as `cause`.
- **Zero-address returns are errors, not nulls**: If `getChannelAddressFromName` returns `0x000...0`, throw `ETSChannelNotFoundError`. The CLI currently checks this manually every time.
- **Transaction receipt status is checked**: If `receipt.status !== "success"`, throw `ETSTransactionFailedError` with the hash and receipt.
- **Validation before contract calls**: Tag format validation (`#` prefix), address format, network name — all checked before hitting the chain.
- **Single-tx contract semantics first**: `applyTags` and `replaceTags` must map directly to the channel contract raw-input entrypoints, which already resolve missing tags on-chain. The SDK must not split these into pre-create + mutate convenience transactions.
- **Simulation before execution**: Convenience write methods simulate by default unless the caller explicitly disables it for trusted internal flows.
- **Quote freshness is explicit**: Plan and execute paths accept `maxQuoteAgeBlocks`; stale quotes must be recomputed or re-simulated before submission.
- **Abortability is explicit**: Receipt waits and experimental waiters accept `AbortSignal`.
- **Instrumentation must not break the caller**: Exceptions thrown by the instrumentation sink are swallowed and re-emitted as `internal.warning` events when possible.

---

## Security & Privacy Model

### Threats & Mitigations
| Threat | Mitigation |
|--------|-----------|
| Private key leakage | SDK accepts `Account` objects (from `privateKeyToAccount`), never raw key strings. Key handling is the consumer's responsibility. |
| RPC endpoint injection | The SDK never chooses a transport implicitly. Callers provide `publicClient` directly or pass `rpcUrl` to an explicit bootstrap helper. |
| ABI mismatch after upgrade | ABIs come from `@ethereum-tag-service/contracts` — single source of truth, updated via `generate-ignition-exports.ts` post-deployment. |
| Fee manipulation | Convenience execute paths quote and simulate immediately before submission. Plan-based flows carry quote freshness metadata and must reject stale quotes or re-simulate before submission. |
| Malicious tag strings | SDK validates `#` prefix and tag length bounds (read from `ETSToken.tagMinStringLength`/`tagMaxStringLength` once per instance, cached). Contract enforces final validation. |
| Chain mismatch | When BYO clients provided, verify `publicClient.chain.id` matches expected chain. Fail on mismatch. |
| Input rewriting changes provenance | Strict mode (default): reject invalid input. Never silently normalize tag strings. |

### Secrets Handling
- SDK never reads `PRIVATE_KEY` from env. That's the CLI's job — it creates an `Account` and passes it in.
- SDK never reads `process.env` at all. The CLI or caller resolves env vars and passes `rpcUrl` or `viem` clients explicitly.
- SDK never exposes convenience helpers like `createWalletClientFromPrivateKey`.
- No API keys, no auth tokens, no secrets stored in the SDK.

---

## Performance Targets

| Metric | Target | How to Measure |
|--------|--------|---------------|
| Client creation | < 50ms | No RPC calls during creation; lazy address loading |
| Single read call overhead | < 5ms above raw viem | Benchmark SDK wrapper vs direct `readContract` |
| Write call overhead | < 10ms above raw viem | Benchmark SDK wrapper vs direct `writeContract` |
| Bundle size (ESM, minified) | < 15KB (excluding viem) | `tsup` output + `bundlephobia` check |
| Import time (Node.js) | < 100ms | Tree-shakeable entry points; ABIs loaded at first use per domain |

### Batching Strategy
- **Read batching**: When a method needs multiple homogeneous reads (e.g., checking existence of N tags), use `publicClient.multicall` with a cap of 50 items per batch. No unbounded sequential per-item RPC loops.
- **Write batching**: Not supported in v1 — each write is a single transaction. The contract's array-accepting functions (`applyTags([tagParams])`) already batch at the contract level.

### Instrumentation Plan
- No console logging by default. No external logging dependency.
- Optional `ETSInstrumentation` interface: callers provide an `emit(event)` sink at construction time.
- Every public method emits `operation.start` / `operation.success` / `operation.error`.
- RPC-backed methods also emit `rpc.start` / `rpc.success` / `rpc.error`.
- Simulation and validation emit dedicated events.
- Instrumentation sink failures must never change SDK success/failure semantics.
- Callers who want `console.debug` can pass `{ emit: (e) => console.debug(e) }`.
- Instrumentation payloads avoid raw `targetURI` by default — emit `tagCount`, `recordType`, and operation metadata only.

Recommended internal metrics for adopters:
- `ets_sdk_operation_duration_ms`
- `ets_sdk_operation_errors_total{operation,error_code}`
- `ets_sdk_rpc_calls_total{operation,contract,function}`
- `ets_sdk_simulation_failures_total`
- `ets_sdk_chain_mismatch_total`

### Caching Policy

Allowed caches (per SDK instance, not global):
- Deployment addresses: permanent (resolved once from contracts package)
- Tag length bounds (`tagMinStringLength`, `tagMaxStringLength`): 10-minute TTL, read from `ETSToken`
- Resolved channel name→address: optional, disabled by default in v1

Disallowed caches:
- Tag existence, target existence, tagging record existence
- Fee quotes (always re-read from chain)
- Any mutable chain state

---

## Test Plan

### Unit Tests (test/unit/)
Mock viem `publicClient.readContract` and `walletClient.writeContract` to test SDK logic in isolation.

| Suite | Tests |
|-------|-------|
| `client.test.ts` | Factory creates read-only vs read-write client; BYO client wiring; network resolution; missing account throws on write |
| `tags.test.ts` | `getById`, `getByString`, and `getByCoinAddress` return typed Tag; `existsById`/`existsByString`/`existsByCoinAddress` return booleans; `getOrCreate` calls `getOrCreateTagIds` via channel and returns `tagIds` plus `newlyCreatedTagIds` |
| `channels.test.ts` | `getByAddress` and `getByName` compose `name`, `owner`, `creator`, and `paused` into `ChannelInfo`; `getAddressByOwner` is explicit and replaces ambiguous ownership helpers; `create`, `pause`, `unpause`, `changeOwner`, and `withdrawETH` map correctly; relay methods map 1:1 to the correct channel entrypoints and validate array length constraints |
| `targets.test.ts` | `getById` and `getByURI` return typed Target; `existsById`/`existsByURI` return booleans; `getOrCreate` and `create` return `targetId` from receipt events |
| `tagging.test.ts` | `computeIdByInput` and `computeIdByCompositeKey` map to the correct core reads; `existsById`/`existsByInput`/`existsByCompositeKey` and `getById`/`getByInput`/`getByCompositeKey` map correctly; `applyTags` calculates fee and sends as value; `buildApplyTagsTx` returns correct plan with fee quote + block number; `replaceTags` stays single-tx even when tags do not yet exist; `modifyTags` maps one action per call |
| `access.test.ts` | `hasRole`, `isAdmin`, `isEventProcessor`, `isChannelFactory`, `isSmartContract`, `isRegisteredChannel`, and `isActiveChannel` delegate correctly; `roles()` returns all role hashes |
| `errors.test.ts` | Each error type has correct code, message, and cause chain; zero-address detection |
| `validation.test.ts` | Tag `#` prefix required; tag length bounds enforced (mock chain values); empty URI rejected; invalid `ETSChannelRef` shape rejected; valid inputs pass through unchanged (no normalization) |
| `instrumentation.test.ts` | Every public method emits `operation.start` then `operation.success`; errors emit `operation.error` with correct code; no events when no instrumentation provided; duration is positive number |
| `cache.test.ts` | Tag length bounds refresh after TTL expiry; deployment addresses permanent; no cache for fee quotes or existence checks |
| `plan.test.ts` | `buildApplyTagsTx` returns correct request shape; plan includes fee quote with block number; `buildRemoveTagsTx` has no `value`; plan is JSON-serializable (no closures); calling `build*` on `ETSReadClient` is a type error (and runtime guard for JS consumers) |
| `failure.test.ts` | stale quote rejection, aborted waits, chain mismatch, zero-address handling, instrumentation sink failure isolation |
| `types.test-d.ts` | `ETSReadClient` vs `ETSClient` discrimination, stable vs experimental exports, JS consumer runtime guards |

### Integration Tests (test/integration/)
Primary lane: deterministic localhost deployment.

Secondary lane: Anvil fork of Base Sepolia for deployment-compatibility coverage.

```bash
# Start deterministic localhost deployment
cd packages/contracts && pnpm deploy:localhost

# Run localhost integration tests
pnpm --filter @ethereum-tag-service/sdk test:integration:local

# Optional fork compatibility lane
cd packages/contracts && pnpm anvil:fork:baseSepolia
pnpm --filter @ethereum-tag-service/sdk test:integration:fork
```

| Localhost Test | Validates |
|------|-----------|
| Create client from "localhost" | deterministic network resolution, contract address loading, basic read |
| Read platform address | End-to-end AccessControls read |
| Read tag by ID / string / coin address | End-to-end Token lookups with typed return and existence checks |
| Read target by ID / URI | End-to-end Target lookups with typed return and existence checks |
| Create channel + verify | Full write flow: factory → receipt → verify via read |
| Create tags + verify | Write flow + tag existence check |
| Apply tags with fee | Fee calculation + payable write |
| Tagging lookups by input / composite key / record ID | End-to-end ETSCore read helpers return the same tagging record across lookup modes |
| Relay tagging flows | `applyTagsFor`, `applyTagsForMany`, and `applyTagsForManyBestEffort` succeed for channel owner and fail for unauthorized callers |
| Build apply tags plan | `buildApplyTagsTx` returns inspectable plan, submit externally |
| Tagger escape hatch | `modifyTags(..., action)` works for original tagger, fails for other |
| Error on invalid network | Throws ETSNetworkError |
| Error on non-existent channel | Throws ETSChannelNotFoundError |
| Tag validation from chain | Tags violating `tagMinStringLength`/`tagMaxStringLength` rejected before RPC |

Fork-only compatibility cases:
- verify deployment aliases for `baseSepolia` and `staging`
- verify stable reads against a live forked contract set

### Packaging and Consumer Smoke Tests
- Browser bundling smoke test
- Node ESM smoke test
- Node CommonJS smoke test
- Walletless plan/submit smoke test
- Plain JS consumer smoke test

### CLI Migration Smoke Test
After migrating `packages/ets-cli` to use the SDK:
```bash
cd packages/ets-cli
pnpm build
pnpm ets info --network anvilFork
pnpm ets tags info "#test" --network anvilFork
pnpm ets channel list --network anvilFork
```

---

## Rollout Plan

### Stage 0: Scaffold (this plan, first deliverable) — Tasks T1, T2, T3, T4, T4b
1. Package exists in workspace with types, errors, address resolver, client factory, validation
2. No consumers yet — validate build, typecheck, `publint`

### Stage 1: Alpha — reads only (0.1.x) — Tasks T5, T6, T7, T8 (reads), T10, T11, T12 (read tests)
3. Read modules for all 5 domains (tags, channels, targets, tagging, access)
4. Unit tests for all read paths + validation + instrumentation + cache
5. Migrate CLI read commands to SDK (behind `USE_ETS_SDK_READS` flag if needed)

### Stage 2: Beta — writes + plans (0.2.x) — Tasks T6-T9 (writes), T12 (write tests), T13, T13b, T13c, T15
6. Convenience write methods + `build*Tx` plan methods + simulation support
7. Deterministic localhost integration tests plus fork compatibility lane, including relay flows
8. Browser bundling E2E
9. Migrate CLI write commands to SDK
10. CLI becomes a thin Commander.js layer over SDK calls

### Stage 3: Stable v1 — Tasks T14
11. Public publish with semver guarantee on stable exports
12. Relay methods remain part of the stable entry point
13. Channel plugin management remains deferred until a later phase
14. Contract drift tests in CI

### Consumer Flags, Canary, and Rollback
- Internal adopters use:
  - `USE_ETS_SDK_READS`
  - `USE_ETS_SDK_WRITES`
  - `USE_ETS_SDK_EXPERIMENTAL`
- Add a scheduled canary that runs a read matrix and one safe write on `localhost` and `anvilFork`
- Rollback path:
  - pin the previous SDK package version
  - disable the adopter feature flag
  - fall back to the legacy contract-call code path until the fix ships
- Alert recommendations for internal adopters:
  - `ets_sdk_operation_errors_total / ets_sdk_operation_calls_total > 0.02 over 5m`
  - any `CHAIN_MISMATCH`
  - sustained `simulation.error` after rollout

### Phase 4: Subgraph Module (future)
14. Add `src/subgraph/` with queries extracted from `apps/explorer/lib/subgraph.ts`
15. Add `./subgraph` entry point to package.json exports
16. Migrate explorer to import from SDK

### Backwards Compatibility
- `@ethereum-tag-service/contracts` is unchanged — SDK is additive
- CLI command interface unchanged — only internal implementation swapped
- No breaking changes to any existing package

---

## Task Breakdown (Dependency Graph)

Tasks are numbered. Arrow (→) means "depends on". Tasks at the same level can run in parallel.

### Foundation (no dependencies)

**T1: Package scaffolding**
- Create `packages/sdk/package.json` (name, version, exports map, direct dependency on `@ethereum-tag-service/contracts`, peer dependency on `viem`)
- Create `tsup.config.ts` (ESM + CJS, dts, treeshake, external peers)
- Create `tsconfig.json` (extends monorepo base if exists, strict)
- Verify `pnpm install` resolves workspace deps
- Files: `packages/sdk/package.json`, `packages/sdk/tsup.config.ts`, `packages/sdk/tsconfig.json`

**T2: Types & errors**
- Define all domain types in `src/types.ts` (Tag, Target, ChannelInfo, TaggingRecord, TagParams, TransactionResult, TagResolveResult, RelayJobResult, NetworkName, ContractAddresses, ETSCapabilities, ETSReadClient, ETSClient)
- Define error hierarchy in `src/errors.ts`
- Files: `src/types.ts`, `src/errors.ts`

### Core (→ T1, T2)

**T3: Internal network + address resolution**
- `src/internal/network.ts`: Map `NetworkName` → `{ chain, deploymentAlias }`
- `src/internal/resolve.ts`: `resolveChannelAddress()` (name-or-address → address), `resolveContractAddresses()` (network → ContractAddresses, delegates to `@ethereum-tag-service/contracts/deployments`)
- Files: `src/internal/network.ts`, `src/internal/resolve.ts`
- Reuse: `packages/ets-cli/src/utils/network.ts` (getNetworkConfigs pattern), `packages/contracts/src/deployments.ts` (getContractAddresses)

**T3b: Capability layer**
- `src/capabilities.ts`: derive feature availability from resolved addresses, ABI presence, and optional version checks
- expose `client.capabilities()` and gate experimental helpers behind it

**T4: Client factory**
- `src/client.ts`: `createETSClient()` with overloads for:
  - `{ publicClient, walletClient?, contracts }` → primary mode
  - `{ network, rpcUrl, account? }` → explicit bootstrap helper mode
- Returns `ETSReadClient` when no wallet, `ETSClient` when wallet present
- Delegates to T3 for network resolution
- Files: `src/client.ts`
- Reuse: `packages/ets-cli/src/utils/wallet.ts` (client creation pattern)

**T4b: Validation module** (→ T2)
- `src/validation/tags.ts`: `#` prefix check, tag length bounds validation (requires cached bounds from chain — lazy-loaded on first call)
- `src/validation/targets.ts`: URI non-empty after trim
- `src/validation/channels.ts`: `ETSChannelRef` shape validation
- All validators throw `ETSValidationError` subclasses synchronously (before any RPC)
- Files: `src/validation/tags.ts`, `src/validation/targets.ts`, `src/validation/channels.ts`

### Contract Modules (→ T3, T4)

**T5: Access module** (independent)
- `src/contracts/access.ts`: Read-only wrappers for ETSAccessControls
- Functions: `getPlatformAddress`, `hasRole`, `isAdmin`, `isEventProcessor`, `isChannelFactory`, `isSmartContract`, `isRegisteredChannel`, `isRegisteredChannelByName`, `isActiveChannel`, `getChannelAddressFromOwner`, `getChannelAddressFromName`, `getChannelNameFromAddress`, `roles`
- Reuse: `packages/ets-cli/src/commands/roles.ts` (all read patterns), `packages/ets-cli/src/commands/info.ts` (getPlatformAddress)

**T6: Tags module** (→ T5 for channel resolution)
- `src/contracts/tags.ts`: Reads from ETSToken, writes via ETSChannel
- Read functions: `getById`, `getByString`, `getByCoinAddress`, `existsById`, `existsByString`, `existsByCoinAddress`, `getIdByString`, `getCoinAddress`, `totalCreated`
- Write functions: `getOrCreate` (getOrCreateTagIds via resolved channel, returns tagIds and `newlyCreatedTagIds`)
- Reuse: `packages/ets-cli/src/commands/tags.ts:77-274` (create flow), `tags.ts:628-716` (info/read flow)

**T7: Channels module** (→ T5 for channel resolution)
- `src/contracts/channels.ts`: Reads from ETSChannel + AccessControls, writes via ETSChannelFactory + ETSChannel
- Read functions: `getByAddress`, `getByName`, `getAddressByName`, `getNameByAddress`, `getAddressByOwner`, `existsByAddress`, `existsByName`, `isPaused`, `isActive`
- Write functions: `create` (factory.addChannel), `pause`, `unpause`, `changeOwner`, `withdrawETH`, `applyTagsFor`, `applyTagsForMany`, `applyTagsForManyBestEffort`
- Plugin management methods are intentionally deferred and must not be included in the stable v1 entry point
- Reuse: `packages/ets-cli/src/commands/channel.ts` (all CRUD patterns)

**T8: Targets module** (independent of T5-T7)
- `src/contracts/targets.ts`: Reads/writes for ETSTarget
- Read functions: `getById`, `getByURI`, `existsById`, `existsByURI`, `computeId`
- Write functions: `getOrCreate`, `create` (with targetId extraction from receipt events), `requestEnrich`
- Reuse: `packages/ets-cli/src/commands/targets.ts` (all patterns)

**T9: Tagging module** (→ T5 for channel resolution)
- `src/contracts/tagging.ts`: ETSCore reads + ETSChannel writes
- Read functions: `quoteFee` (returns `ETSFeeQuote` with block number), `computeIdByInput`, `computeIdByCompositeKey`, `existsById`, `existsByInput`, `existsByCompositeKey`, `getById`, `getByInput`, `getByCompositeKey`
- Convenience write functions: `applyTags`, `removeTags`, `replaceTags` (auto-execute, return `TransactionResult`)
- Plan write functions: `buildApplyTagsTx`, `buildRemoveTagsTx`, `buildReplaceTagsTx` (return `ETSWritePlan` for inspection/external submission)
- Escape hatch: `modifyTags(recordId, tagIds, action)` (via ETSCore.taggerModifyTags — sovereignty bypass, no channel needed)
- Reuse: `packages/ets-cli/src/commands/tags.ts:276-372` (apply), `tags.ts:374-493` (remove), `tags.ts:495-626` (replace) for input/UX patterns only. Do not preserve the CLI's legacy two-step replace flow; the SDK must stay single-tx.

### Transaction Helpers (→ T2 for types, independent of T4)

**T10: Transaction utilities**
- `src/tx/confirmation.ts`: `waitForTx(publicClient, hash)` → throws `ETSTransactionFailedError` if receipt.status !== "success"
- `src/tx/fees.ts`: `computeTaggingFee(publicClient, channelAddr, tagParams)` → bigint
- `src/tx/events.ts`: Parse `TargetCreated(uint256)`, `TagCreated(...)` events from receipt logs
- `src/experimental/waiters.ts`: `waitForTagCoinDeployment(publicClient, tokenAddr, tagIds, opts)` → explicit opt-in helper for CLI and operational workflows. Supports `opts.timeoutMs`, `opts.intervalMs`, and `opts.signal`.
- Reuse: `packages/ets-cli/src/commands/tags.ts:184-264` (polling), `tags.ts:334-340` (fee calculation)

### Assembly (→ T5-T10)

**T11: Main entry point + contracts index**
- `src/contracts/index.ts`: Re-export all module factories
- `src/index.ts`: Export `createETSClient`, all types, all errors
- Wire client factory to instantiate all contract modules
- Files: `src/index.ts`, `src/contracts/index.ts`

### Testing (→ T11)

**T12: Unit tests**
- One test file per contract module + client + errors
- Mock viem clients using vitest mocks
- Cover: happy paths, error cases (zero address, tx failure, invalid network), type discrimination (read-only vs read-write)
- Files: `test/unit/*.test.ts`

**T13: Integration tests**
- Against deterministic localhost deployments first, plus fork compatibility coverage
- Test real reads against deployed contracts
- Test real writes (create channel, create tags, apply tags)
- Test real relay writes (`applyTagsFor`, `applyTagsForMany`, `applyTagsForManyBestEffort`) with channel-owner authorization checks
- Test `buildApplyTagsTx` returns correct plan, then submit externally
- Test `modifyTags` escape hatch
- Files: `test/integration/sdk.integration.test.ts`

**T13b: Contract drift tests**
- Verify SDK's expected function signatures still exist in exported ABIs
- Verify tuple shapes match compiled ABIs
- Fail CI if an ABI change breaks the SDK contract map
- Files: `test/unit/drift.test.ts`

**T13c: Browser bundling smoke test**
- Vite fixture imports `@ethereum-tag-service/sdk` stable entry point
- Build succeeds with no Node built-in leakage
- Execute a read-only smoke test
- Files: `test/e2e/browser-bundle.test.ts`

**T13d: Type tests + JS/CJS consumer smoke**
- Verify `ETSReadClient` vs `ETSClient`
- Verify `require()` and plain JS consumer behavior
- Files: `test/types/*.test-d.ts`, `test/e2e/node-cjs.test.ts`, `test/e2e/js-consumer.test.ts`

### Documentation (→ T11)

**T14: CLAUDE.md + SPEC.md**
- `CLAUDE.md`: Package context for Claude Code (commands, architecture, related docs)
- `SPEC.md`: Public interface specification (exports, types, stability guarantees)
- Files: `packages/sdk/CLAUDE.md`, `packages/sdk/SPEC.md`

### Consumer Migration (→ T11, T12)

**T15: CLI migration**
- Migrate CLI to explicit SDK bootstrap or BYO-client creation while keeping env/rpc resolution in CLI land
- Replace all `readContract`/`writeContract` calls in `commands/*.ts` with SDK methods
- Keep CLI-specific code (chalk, ora, commander, process.exit) — only swap the contract interaction layer
- Verify: all 18 CLI commands produce identical output
- Files: `packages/ets-cli/src/commands/*.ts`, `packages/ets-cli/src/utils/*.ts`, `packages/ets-cli/package.json`

**T16: Canary + rollback wiring**
- Add adopter feature flags, rollback doc, and canary commands
- Add alert recommendations for internal node consumers
- Files: `docs/plans/rollout-sdk-canary.md`, adopter config files, CI canary job

### Dependency Graph (visual)

```
T1 (scaffold) ─┬─ T3 (network/resolve) ─┬─ T5 (access) ──┬─ T6 (tags) ───┐
                │                         │                 ├─ T7 (channels) ├─ T9 (tagging) ─┐
T2 (types) ────┘                         ├─ T3b (capabilities)             │                 │
                                          ├─ T4 (client) ──┘               T8 (targets) ────┘
                                          └─ T10 (tx helpers / experimental waiters) ────────┘
                                                                                              │
                                                                              T11 (assembly) ─┤
                                                                              T14 (docs) ─────┤
                                                                              T12 (unit) ─────┤
                                                                              T13 (integ) ────┤
                                                                              T15 (CLI) ──────┤
                                                                              T16 (canary) ───┘
```

Parallelizable groups:
- **Group A** (no deps): T1 + T2
- **Group B** (→ A): T3 + T3b + T4 + T4b + T10 (T4b needs only T2; T10 needs only T2)
- **Group C** (→ B): T5 + T8 (independent of each other)
- **Group D** (→ C): T6 + T7 (depend on T5 for channel resolution)
- **Group E** (→ D): T9
- **Group F** (→ E): T11 + T14
- **Group G** (→ F): T12 + T13 + T13b + T13c + T13d
- **Group H** (→ G): T15 + T16

---

## Verification

### Build
```bash
cd packages/sdk
pnpm build
# Verify: dist/ contains index.js, index.cjs, index.d.ts
# Verify: no type errors
# Verify: publint passes (valid package exports)
# Verify: bundle < 15KB (excluding viem peer)
```

### Unit Tests
```bash
pnpm --filter @ethereum-tag-service/sdk test
# Verify: all suites pass, >80% coverage
```

### Type Tests
```bash
pnpm --filter @ethereum-tag-service/sdk test:types
```

### Packaging Smoke
```bash
pnpm --filter @ethereum-tag-service/sdk test:e2e
```

### Integration Tests
```bash
# Terminal 1: Start deterministic localhost deployment
cd packages/contracts && pnpm deploy:localhost

# Terminal 2: Run localhost integration tests
pnpm --filter @ethereum-tag-service/sdk test:integration:local

# Terminal 3: Optional fork compatibility lane
cd packages/contracts && pnpm anvil:fork:baseSepolia
pnpm --filter @ethereum-tag-service/sdk test:integration:fork
```

### CLI Smoke Test (after T15)
```bash
cd packages/ets-cli && pnpm build

# Read operations
pnpm ets info --network anvilFork
pnpm ets account --network anvilFork
pnpm ets roles check --network anvilFork
pnpm ets channel list --network anvilFork
pnpm ets tags info "#test" --network anvilFork
pnpm ets targets list --network anvilFork

# Write operations (requires funded wallet)
pnpm ets channel add "TestSDK" --network anvilFork
pnpm ets tags create "#sdktest" --channel "TestSDK" --network anvilFork
pnpm ets tags apply "https://example.com" "#sdktest" --channel "TestSDK" --network anvilFork
```

### Canary
```bash
# Read matrix + one safe write on localhost and anvilFork
pnpm --filter @ethereum-tag-service/sdk run canary
```

---

## Critical Files Reference

| File | Role | Reuse in SDK |
|------|------|-------------|
| `packages/contracts/src/abis.ts` | 6 ABI exports | Imported by all contract modules |
| `packages/contracts/src/deployments.ts` | Address resolution | Used by `internal/resolve.ts` |
| `packages/ets-cli/src/utils/wallet.ts` | Client creation pattern | Replicated in `client.ts` |
| `packages/ets-cli/src/utils/network.ts` | Network config + deployment mapping | Replicated in `internal/network.ts` |
| `packages/ets-cli/src/commands/tags.ts` | Complex write patterns (create, apply, remove, replace) | Core logic extracted into `contracts/tags.ts` + `contracts/tagging.ts` |
| `packages/ets-cli/src/commands/channel.ts` | Channel CRUD patterns | Extracted into `contracts/channels.ts` |
| `packages/ets-cli/src/commands/targets.ts` | Target CRUD + event parsing | Extracted into `contracts/targets.ts` + `tx/events.ts` |
| `packages/ets-cli/src/commands/roles.ts` | Role checking patterns | Extracted into `contracts/access.ts` |
| `packages/ets-cli/src/commands/info.ts` | Platform info reads | Extracted into `contracts/access.ts` |
| `packages/config/src/contracts.ts` | Contract config wrapper | Reference pattern, not directly reused (SDK is simpler) |
