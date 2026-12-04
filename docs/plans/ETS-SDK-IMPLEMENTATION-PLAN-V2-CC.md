# ETS SDK V2 - Architecture and Implementation Plan

Status: Proposed
Package: `@ethereum-tag-service/sdk`
Primary repository target: `packages/sdk`
Related V1 plans:
- `docs/plans/ETS-SDK-IMPLEMENTATION-PLAN-CC.md`
- `docs/plans/ETS-SDK-IMPLEMENTATION-PLAN.md`

## Executive Summary

This V2 plan resets the SDK architecture from first principles.

The V1 direction improved on ad hoc contract usage, but it still carried too much of the current implementation shape into the SDK surface. It remained too contract-shaped, too broad at the public API layer, and too expensive to reason about.

This revised V2 plan takes an even harder simplification pass.

The public SDK is now designed around:

- one root client
- four stable protocol modules: `tags`, `targets`, `channels`, `records`
- client metadata exposed as client properties, not a `system` module
- locator-based reads
- prepared writes as the only mutation model
- chain-ID-first deployment resolution with explicit overrides only when needed
- optional `withChannel(...)` client narrowing as a convenience, not as a separate abstraction
- privileged/operator workflows separated into `@ethereum-tag-service/sdk/admin`
- plain module functions composed from shared helpers, not an internal descriptor/interpreter framework

The intended result is an SDK that is:

- easier to initialize
- easier to teach
- easier to debug
- easier to migrate the CLI onto
- easier to keep coherent as the protocol evolves

The stable public mental model should be small enough to hold in your head:

1. `Client`
2. `Locator`
3. `PreparedWrite`

Everything else is implementation detail.

---

## Why V2 Exists

ETS needs an SDK, but not just "a package that wraps every current contract call."

The SDK should become the canonical reasoning layer for ETS interactions. If it is too large, too repetitive, or too close to contract packaging, consumers will keep bypassing it and rebuilding bespoke viem calls in every app and command.

The main V1 risks were:

- it mirrored contracts too directly instead of modeling ETS concepts
- it duplicated writes as both "execute" and "build transaction" APIs
- it introduced more named concepts than users actually need
- it over-modeled deployment identity for the common case
- it kept CLI adoption concerns too close to the SDK core
- it put normal user workflows and privileged/operator workflows too close together

This revised V2 plan addresses those issues directly instead of incrementally patching them.

---

## Product Goals

The V2 SDK must:

- be easy to initialize in browser and Node contexts
- be understandable from examples without reading internal architecture first
- make protocol behavior explicit rather than clever
- keep reads, preparation, execution, and decoding easy to reason about
- preserve caller sovereignty over signing and submission
- remove duplicated contract-call logic from the CLI and future consumers
- keep the stable public surface small enough to document and test rigorously
- remain additive to `@ethereum-tag-service/contracts`
- support local development, Base Sepolia, staging, and Base mainnet usage

The V2 SDK should feel like:

- "the cleanest way to interact with ETS on-chain"

It should not feel like:

- "a typed dump of current contract methods"
- "a framework you must learn before you can use one operation"

---

## Non-Goals

The V2 SDK does not aim to provide:

- subgraph or GraphQL querying in the core package
- React hooks in the core package
- UI state management
- wallet connector integration
- hidden retries, hidden fallback RPCs, or hidden recovery workflows
- server-side key management
- protocol-wide search/listing features that require indexing
- off-chain enrichment orchestration beyond explicit on-chain request calls
- a large unstable utility surface in the initial stable package
- a stable low-level write surface for every possible tag/target primitive in the first core release

Future packages may exist on top of this SDK:

- `@ethereum-tag-service/sdk-react`
- `@ethereum-tag-service/sdk-subgraph`
- `@ethereum-tag-service/sdk-admin`

But V2 should not pre-bake those abstractions into the core package.

---

## First-Principles Design Directives

This V2 plan explicitly adopts the following architectural directives.

### 1. Keep the Public Mental Model to Three Concepts

Users should only need to learn:

- `Client`
- `Locator`
- `PreparedWrite`

Do not ask users to learn "runtime," "scope," "operation descriptor," or other internal terms as part of ordinary SDK usage.

### 2. One Root Client, One Root Package

The stable root package exports one main constructor:

- `createETSClient(...)`

It also exports one convenience bootstrap helper:

- `createETSNodeClient(...)`

This helper must remain explicit and side-effect free:

- no env loading
- no hidden RPC selection
- no CLI alias handling

### 3. Use Chain ID as the Default Deployment Selector

The common case should be:

- read `publicClient.chain.id`
- resolve ETS addresses and feature metadata from a static chain-ID-keyed registry

Custom same-chain deployments are still supported, but only through explicit overrides such as:

- address overrides
- feature metadata overrides

This keeps the common path simple without pretending same-chain custom deployments can never exist.

### 4. Model Protocol Concepts, Not Contract Packaging

The stable SDK should be centered around:

- `tags`
- `targets`
- `channels`
- `records`

Not around:

- access-control internals
- contract grouping boundaries
- deployment tooling concerns

### 5. Put Client Metadata on the Client

Metadata about the configured SDK instance should live on the client itself.

Examples:

- `client.chainId`
- `client.addresses`
- `client.features`
- `client.canWrite`

Do not create a `system` module for metadata that is already about the client.

### 6. Prefer Locator Objects Over Method Proliferation

Reads should use locator objects rather than multiplying method names.

Examples:

```ts
client.tags.get({ id: 42n });
client.tags.get({ value: "#ethereum" });

client.channels.get({ name: "ETSChannel" });
client.channels.get({ address });

client.records.get({ id: recordId });
client.records.get({
  compositeKey: { targetId, recordType, channel, tagger },
});
```

### 7. Prepared Writes Are the Only Mutation Model

Do not expose one method to execute and a second method to "build" the same transaction.

Every mutation returns a `PreparedWrite` that can be:

- inspected
- simulated
- submitted through SDK execution when a wallet is available
- submitted externally using the generated request

### 8. Explicit Channel Narrowing Is Allowed, But It Is Just Another Client

Avoid hidden global defaults such as a root `defaultChannel`.

`withChannel(...)` is acceptable as a convenience, but it should:

- return another `Client`
- not introduce a separate "Scope" concept
- only narrow a channel default
- never hide network, addresses, or write capability

All record methods must still support explicit `channel` input.

### 9. Center the Stable Surface on Record Workflows

Records are the protocol primitive that ties ETS together.

The stable surface should prioritize:

- reading records
- quoting record fees
- preparing record mutations
- executing record mutations

Tags, targets, and channels remain important, but they should support the record-centric model.

### 10. Keep the Initial Stable Surface Smaller Than the Full Protocol

Not every possible on-chain primitive needs to be in the initial stable root surface.

In particular, direct low-level writes like:

- `tags.ensure(...)`
- `targets.create(...)`
- `targets.ensure(...)`
- `targets.requestEnrich(...)`

should not be part of the first stable root milestone unless a concrete consumer need justifies them.

This is a deliberate simplification choice, not a feature deletion. Those capabilities can be added later as an advanced surface once the core record-centric SDK is proven.

### 11. Separate Privileged and Operator Features

The normal stable path should focus on user-facing protocol flows.

Privileged and operator features should be intentionally separated behind:

- `@ethereum-tag-service/sdk/admin`

This keeps the root client small and unsurprising while preserving full protocol capability where needed.

### 12. Use Shared Helpers, Not an Internal Operation Framework

Cross-cutting concerns should be centralized, but the SDK should not become a mini execution engine that requires operation descriptor objects and interpreters.

Instead:

- domain modules should be plain functions
- shared helpers should own repeated mechanics
- each operation should read top-to-bottom in one file

Contributors should be able to open `records.ts` and understand a record operation without first learning an internal framework.

### 13. Split Pure Validation From Preflight

The SDK should distinguish between:

- pure validation that is synchronous and local
- preflight work that may read immutable or near-immutable on-chain data

This keeps call cost and side effects understandable.

### 14. Minimize Instrumentation Semantics

Instrumentation should be deliberately small.

The stable hook model should be start/end only, with enough metadata for logging and metrics but not so much that it becomes a tracing framework.

### 15. Decode Events Per Operation

The public API should not revolve around one monolithic "decode every ETS event" abstraction.

Each write should decode only the events relevant to its own result model. Shared low-level decode helpers may exist internally.

### 16. Keep the SDK Consumer-Agnostic

The CLI is the first adopter, but the SDK must not know about CLI aliases, env loading, spinners, or user-facing output policy.

Any CLI adapter layer belongs in `packages/ets-cli`, not inside `packages/sdk`.

### 17. Keep the Package Structure Flat

The SDK should not start life with deep directory nesting.

The initial implementation should favor a mostly flat `src/` layout so the architecture is visible in the file list itself.

Split files only when needed for file-size discipline, not because of speculative abstraction.

### 18. Freeze Architecture Before Generating Implementation Beads

The architecture must be explicitly locked before implementation work begins.

The design freeze must cover:

- mental model
- initialization story
- chain-ID-first deployment model
- client metadata surface
- locator model
- prepared write model
- `withChannel(...)` semantics
- root vs admin boundary
- deferred low-level primitive policy

---

## Success Criteria

The V2 SDK is successful if:

- a new engineer can understand the stable mental model in under 15 minutes
- a frontend can initialize a read-only client and prepare writes without confusion
- the CLI can migrate to a single shared adapter with minimal command-specific blockchain logic
- most features can be implemented by composing a small set of helpers instead of inventing one-off execution flows
- the stable surface remains intentionally small, documented, and testable

The V2 SDK has failed if:

- users must understand internal architecture terms before they can use it
- domain modules each reinvent resolution, quoting, simulation, and error mapping
- initialization requires consumers to understand internal deployment naming schemes
- privileged/operator surfaces clutter the main user-facing API
- the initial stable milestone expands to include low-level primitives that do not materially improve the main record workflow

---

## Core Mental Model

The V2 SDK should be understood through three public objects.

### `Client`

The client is the user entrypoint.

It:

- exposes the protocol modules
- holds chain/deployment metadata
- knows whether SDK-managed execution is available
- may return a narrower client through `withChannel(...)`

### `Locator`

A locator identifies an entity without multiplying method names.

Examples:

- tag by ID, string, or coin address
- channel by name, address, or owner
- target by ID or URI
- record by ID or composite input

### `PreparedWrite`

A prepared write is a first-class value representing a mutation that has already had its:

- input validated
- defaults resolved
- chain-specific preflight performed
- concrete transaction request built

It can then be:

- inspected
- simulated
- executed through the SDK when write capability exists
- submitted externally through the generated request

### What Is Not a Public Concept

The following may exist internally, but they are not part of the user mental model:

- runtime
- scope
- operation descriptors
- deployment profiles

---

## Reasoning Model for Any SDK Feature

Every SDK feature should be explainable by answering these questions:

1. What input or locator does it accept?
2. What pure validation runs before any RPC?
3. What defaults must be resolved?
4. What on-chain preflight reads happen, if any?
5. What read result or prepared request is produced?
6. What operation-local events are decoded, if any?
7. What errors can be thrown?

If a feature cannot be explained in that sequence, the design is too complicated.

---

## Public API Proposal

### Entry Points

Initial proposed entry points:

- `@ethereum-tag-service/sdk`
- `@ethereum-tag-service/sdk/admin`

Meaning:

- root package: stable normal protocol surface plus explicit Node bootstrap helper export
- `/admin`: privileged/operator features kept separate from the common path

There is intentionally no `/node` or `/experimental` entrypoint in the initial V2 plan.

### Root Client Example

```ts
import { createETSClient } from "@ethereum-tag-service/sdk";

const client = createETSClient({
  publicClient,
  walletClient,
});

const channelClient = client.withChannel({ name: "ETSChannel" });

const tag = await client.tags.get({ value: "#ethereum" });

const record = await channelClient.records.get({ id: 42n });

const prepared = await channelClient.records.applyTags({
  targetURI: "https://ethereum.org",
  tagStrings: ["#ethereum", "#protocol"],
  recordType: "bookmark",
});

await prepared.simulate();
const result = await prepared.execute();
```

### Read-Only Example

```ts
const client = createETSClient({ publicClient });

const prepared = await client.records.applyTags({
  channel: { name: "ETSChannel" },
  targetURI: "https://ethereum.org",
  tagStrings: ["#ethereum"],
  recordType: "bookmark",
});

prepared.request;
await prepared.simulate();
```

### Initialization API

Stable root initialization should support:

- caller-owned `publicClient`
- optional caller-owned `walletClient`
- optional address overrides
- optional feature overrides for custom same-chain deployments
- optional instrumentation hook

Proposed shape:

```ts
type CreateETSClientInput = {
  publicClient: PublicClient;
  walletClient?: WalletClient;
  addresses?: Partial<ETSContractAddresses>;
  features?: Partial<ETSFeatureMetadata>;
  onCall?: ETSOnCall;
};
```

Rules:

- `publicClient` is the only required field
- chain ID selects built-in ETS deployment metadata by default
- `addresses` and `features` are explicit advanced overrides
- initialization must not require deployment profile names in the common case

### Node Bootstrap Helper

The root package exports a convenience helper for explicit Node-style bootstrapping:

```ts
import { createETSNodeClient } from "@ethereum-tag-service/sdk";

const client = createETSNodeClient({
  chain: baseSepolia,
  rpcUrl: process.env.STAGING_RPC_URL!,
  privateKey: process.env.PRIVATE_KEY!,
});
```

Rules:

- helper must not read env vars implicitly
- helper must not know about CLI alias names such as `anvilFork`
- helper must compose into the same `createETSClient(...)` path as all other clients

### Client Metadata Surface

Metadata about the configured SDK instance belongs on the client:

```ts
client.chainId;
client.addresses;
client.features;
client.canWrite;
```

Notes:

- `features` should be synchronous static metadata where possible
- async capability probing should be avoided unless no static alternative exists

### Channel Narrowing

`withChannel(...)` is supported as a convenience:

```ts
const base = createETSClient({ publicClient, walletClient });

const channelClient = base.withChannel({ name: "ETSChannel" });

await channelClient.records.quote({
  targetURI,
  tagStrings,
  recordType,
});

await base.records.quote({
  channel: { name: "ETSChannel" },
  targetURI,
  tagStrings,
  recordType,
});
```

Rules:

- `withChannel(...)` returns the same `Client` type
- no `withAccount(...)` helper in initial V2
- record operations must still accept explicit `channel` input

### Read API Shape

#### `tags`

```ts
await client.tags.get({ id: 42n });
await client.tags.get({ value: "#ethereum" });
await client.tags.get({ coinAddress });
await client.tags.exists({ value: "#ethereum" });
await client.tags.idOf("#ethereum");
await client.tags.totalCreated();
```

#### `targets`

```ts
await client.targets.get({ id: targetId });
await client.targets.get({ uri: "https://example.com" });
await client.targets.exists({ uri: "https://example.com" });
await client.targets.idOf("https://example.com");
```

#### `channels`

```ts
await client.channels.get({ name: "ETSChannel" });
await client.channels.get({ address });
await client.channels.get({ owner });
await client.channels.exists({ name: "ETSChannel" });
```

#### `records`

```ts
await client.records.get({ id: recordId });
await client.records.get({
  compositeKey: { targetId, recordType, channel, tagger },
});
await client.records.get({
  input: { targetURI, tagStrings, recordType, channel, tagger },
});

await client.records.exists({ id: recordId });
await client.records.idOf({
  input: { targetURI, tagStrings, recordType, channel, tagger },
});

await client.records.quote({
  channel,
  targetURI,
  tagStrings,
  recordType,
});
```

### Stable Write API Shape

Every mutation returns a prepared write.

```ts
const prepared = await client.records.applyTags({
  channel: { name: "ETSChannel" },
  targetURI,
  tagStrings,
  recordType,
});

prepared.kind;
prepared.request;
prepared.quote;
prepared.derived;

await prepared.simulate();
await prepared.execute();
```

The initial stable mutation surface should be:

- `channels.create(...)`
- `records.applyTags(...)`
- `records.removeTags(...)`
- `records.replaceTags(...)`
- `records.modify(...)`

### Read-Only vs Writable Semantics

V2 should change the V1 assumption here.

Proposed rule:

- any client with a `publicClient` can read and prepare writes
- SDK-managed execution requires a `walletClient`
- externally managed execution remains possible through `prepared.request`

This is materially better for browser, review, and walletless planning flows than forbidding write preparation on read-only clients.

---

## Low-Level Architecture

### Internal Shape: Client Context + Shared Helpers

Internally, the SDK should centralize cross-cutting concerns, but it should not expose or over-formalize that centralization as a public "runtime" concept.

Suggested internal shape:

```ts
type ETSClientContext = {
  publicClient: PublicClient;
  walletClient?: WalletClient;
  chainId: number;
  addresses: ETSContractAddresses;
  features: ETSFeatureMetadata;
  defaults: {
    channel?: ETSChannelLocator;
  };
  onCall?: ETSOnCall;
};
```

Shared helpers should own:

- chain-ID-first deployment resolution
- locator resolution
- pure validation
- preflight reads
- prepared write creation
- prepared write simulation
- prepared write execution
- error mapping
- operation-local receipt decoding

Domain modules should then compose those helpers directly.

### No Operation Descriptor / Interpreter Pattern

Do not build an internal framework that requires operations to be declared as descriptor objects and interpreted by a central engine.

Preferred style:

```ts
async function applyTags(
  ctx: ETSClientContext,
  input: ApplyTagsInput,
): Promise<PreparedWrite<ApplyTagsResult>> {
  validateApplyTagsInput(input);

  const resolvedChannel = await resolveChannel(ctx, input.channel ?? ctx.defaults.channel);
  const resolvedTarget = normalizeTargetURI(input.targetURI);
  const quote = await quoteApplyTags(ctx, resolvedChannel, input);

  return prepareWrite(ctx, {
    kind: "records.applyTags",
    address: resolvedChannel.address,
    abi: ETSChannelABI,
    functionName: "applyTags",
    args: [input.tagStrings, resolvedTarget, input.recordType],
    value: quote.fee,
    quote,
    decode: decodeApplyTagsReceipt,
  });
}
```

This is the intended architectural style:

- linear
- local
- readable
- shared where repetition is real

### Deployment Resolution

The default deployment model should be:

1. read `publicClient.chain.id`
2. load built-in ETS addresses and features for that chain ID
3. merge explicit overrides from `addresses` and `features`

This covers the common case with almost no configuration.

Custom same-chain deployments remain possible through explicit overrides, which is the right place for that complexity to live.

The SDK should not expose CLI operational aliases such as:

- `anvilFork`
- `staging`

Those names belong to consumers such as the CLI.

### Channel Defaults

Channel defaults are the only initial client-level narrowing supported by V2.

Rules:

- `withChannel(locator)` returns a new client over the same underlying context
- the narrowed client only changes `defaults.channel`
- explicit per-call `channel` always wins
- the narrowed client must not change `chainId`, `addresses`, or write capability

### Prepared Write Model

Prepared writes should encapsulate:

- operation kind
- exact write request
- resolved metadata needed for caller understanding
- optional quote information
- operation-local decode behavior

Suggested public shape:

```ts
type PreparedWrite<Result> = {
  kind: string;
  request: {
    address: Address;
    abi: readonly unknown[];
    functionName: string;
    args: readonly unknown[];
    value?: bigint;
  };
  quote?: ETSFeeQuote;
  derived?: Record<string, unknown>;
  simulate(): Promise<ETSSimulationResult>;
  execute(): Promise<Result>;
};
```

If a prepared write was created from a read-only client, `execute()` should fail with a clear configuration error rather than silently doing something surprising. The request remains available for external submission regardless.

### Validation Model

Validation is split into two layers.

#### Pure Validation

Always synchronous. No RPC.

Examples:

- invalid locator shape
- missing `#` prefix
- empty URI
- invalid record mutation input

#### Preflight Validation

May read safe immutable or near-immutable protocol data.

Examples:

- tag-length bounds
- fee quote checks
- channel existence when required

This split makes cost and side effects much easier to reason about.

### Error Model

Errors should map to operation phases, not to every contract detail.

Suggested error families:

- config errors
- validation errors
- resolution errors
- quote errors
- simulation errors
- execution errors
- decode errors

Error context should include:

- operation
- phase
- contract and function when relevant
- chain ID
- cause

### Instrumentation Model

Keep the stable event model intentionally small.

Suggested payload:

```ts
type ETSCallEvent =
  | {
      type: "start";
      operation: string;
      mode: "read" | "prepare" | "simulate" | "execute";
      chainId: number;
      contract?: string;
      functionName?: string;
    }
  | {
      type: "end";
      operation: string;
      mode: "read" | "prepare" | "simulate" | "execute";
      chainId: number;
      durationMs: number;
      ok: boolean;
      contract?: string;
      functionName?: string;
      errorCode?: string;
    };
```

Instrumentation must never:

- emit raw target URIs by default
- change SDK success/failure semantics
- become required for normal use

### Caching Model

V2 should minimize mutable caches.

Allowed by default:

- built-in deployment metadata
- immutable feature metadata
- immutable or near-immutable chain constants used in preflight

Avoid by default:

- mutable entity caches
- fee quote caches
- existence caches
- speculative name resolution caches

If channel-name resolution caching is later introduced, it should be:

- opt-in
- invalidatable
- documented as a performance tradeoff

### Event Decoding

Event decoding should be operation-local.

Examples:

- `records.applyTags(...)` decodes tagging-record creation/update events
- `records.removeTags(...)` decodes removal-related record events
- `channels.create(...)` decodes channel creation events
- admin relay methods decode relay-specific outcomes

Keep low-level shared decode helpers internally, but do not make the public API revolve around a monolithic global event union.

---

## Module Boundaries

### Client Metadata

Metadata about the configured SDK instance should be exposed directly on the client:

- `chainId`
- `addresses`
- `features`
- `canWrite`

### `tags`

Purpose:

- read tag entities
- resolve tag IDs

Likely methods:

- `get(locator)`
- `exists(locator)`
- `idOf(tagString)`
- `totalCreated()`

### `targets`

Purpose:

- read target entities
- resolve target IDs

Likely methods:

- `get(locator)`
- `exists(locator)`
- `idOf(uri)`

### `channels`

Purpose:

- read channel entities
- create channels
- provide channel-locator convenience through the client

Likely methods:

- `get(locator)`
- `exists(locator)`
- `create({ name })`

### `records`

Purpose:

- the protocol-centered core
- read record entities
- quote fees
- prepare and execute record mutations

Likely methods:

- `get(locator)`
- `exists(locator)`
- `idOf(locatorInput)`
- `quote(input)`
- `applyTags(input)`
- `removeTags(input)`
- `replaceTags(input)`
- `modify(input)`

### `admin`

Purpose:

- privileged and operator workflows

Likely methods:

- role checks
- channel pause/unpause
- channel ownership change
- channel treasury withdrawal
- relay tagging flows

The design goal is not to remove these capabilities. The goal is to stop making normal users learn them before they need them.

---

## Intentionally Deferred Surface

The following capabilities are intentionally not part of the initial stable root milestone:

- direct `tags.ensure(...)`
- direct `targets.create(...)`
- direct `targets.ensure(...)`
- direct `targets.requestEnrich(...)`
- polling/eventual-consistency waiters

Rationale:

- they enlarge the stable surface
- they are not required for the main record-centric workflow
- they can be added later once the core SDK has real consumer pressure and usage data

This is a sequencing decision, not a rejection of those capabilities forever.

---

## Suggested Package Structure

The implementation should stay mostly flat.

```text
packages/sdk/
|-- package.json
|-- tsconfig.json
|-- tsup.config.ts
|-- CLAUDE.md
|-- SPEC.md
|-- src/
|   |-- index.ts
|   |-- admin.ts
|   |-- client.ts
|   |-- create-node-client.ts
|   |-- deployments.ts
|   |-- resolve.ts
|   |-- validate.ts
|   |-- prepared.ts
|   |-- errors.ts
|   |-- instrumentation.ts
|   |-- tags.ts
|   |-- targets.ts
|   |-- channels.ts
|   |-- records.ts
|   |-- admin-ops.ts
|   |-- domain-types.ts
|   |-- locator-types.ts
|   `-- prepared-types.ts
|
`-- test/
    |-- core/
    |-- modules/
    |-- integration/
    |-- packaging/
    `-- admin/
```

Rules:

- start flat
- split only when files become too large
- do not create `runtime/`, `core/`, `modules/`, or `adapters/` directory trees up front

This keeps navigation simple and makes the architecture visible in the file list.

---

## Key Architectural Decisions

### Decision 1: Chain ID Is the Default Deployment Selector

The root client should resolve ETS deployment metadata from chain ID by default.

Same-chain custom deployment complexity belongs behind explicit overrides, not in the common mental model.

### Decision 2: Prepared Writes Are the Only Mutation Model

This eliminates duplicated mutation APIs and unifies:

- browser planning
- wallet-connected execution
- CLI execution
- external submission

### Decision 3: Read-Only Clients Can Prepare Writes

This is important for:

- browser UIs
- plan/review/submit flows
- walletless testing

### Decision 4: Metadata Lives on the Client

Prefer:

- `client.features`
- `client.addresses`
- `client.chainId`

Over:

- `client.system.*`

### Decision 5: `withChannel(...)` Is a Convenience, Not a New Abstraction

The SDK supports channel narrowing, but it does not elevate "scope" into a public concept.

### Decision 6: Stable Root Surface Is Record-Centric

The initial stable root should optimize for the operations most users actually need:

- read records
- quote
- apply
- remove
- replace
- modify
- create channels

### Decision 7: Low-Level Tag/Target Writes Are Deferred

These capabilities remain possible future work, but they should not complicate the initial stable milestone.

### Decision 8: Admin Features Stay Separate

Privileged and operator flows belong behind `/admin`.

### Decision 9: CLI Adapter Lives in the CLI Package

The SDK stays consumer-agnostic. The CLI owns its adapter, alias resolution, env handling, and UX policy.

### Decision 10: No Initial Experimental Entrypoint

Unstable waiters and eventual-consistency helpers should not shape the package architecture before the core SDK is proven.

### Decision 11: No Internal Descriptor Framework

Shared helpers are required. A declarative operation interpreter is not.

### Decision 12: Architecture Freeze Comes Before Bead Generation

No new epic should be generated until the major design decisions in this plan are approved.

---

## CLI Strategy

The CLI is the first adopter, but it must not dictate the stable SDK shape too directly.

### CLI Responsibilities

The CLI should keep owning:

- env loading
- operational alias resolution such as `anvilFork`
- spinner and chalk output
- command parsing and process exit behavior
- command-specific UX and messaging

### SDK Responsibilities

The SDK should own:

- protocol-level reads
- protocol-level write preparation
- simulation and SDK-managed execution
- receipt decoding
- fee quoting
- protocol-aware error mapping

### CLI Adapter Layer

Add a thin adapter/context layer inside the CLI package, for example:

```text
packages/ets-cli/src/sdk/
```

Responsibilities:

- translate CLI network names into transport plus optional explicit address overrides
- create configured SDK clients
- normalize SDK errors into CLI-friendly categories
- expose tiny helpers for common command flows

This lets the CLI migrate by feature group instead of command-by-command contract rewrites without polluting the SDK package itself.

---

## Validation and Provenance Rules

The SDK must preserve these protocol-level behaviors:

- never silently normalize tag strings
- never silently select a channel
- never silently select custom deployment metadata or RPC
- never hide multi-transaction behavior behind a single SDK call if the protocol itself requires multiple transactions
- never move off-chain eventual outcomes into the stable on-chain API surface

The V1 replacement of the legacy CLI two-step replace flow remains correct:

- `replaceTags` must stay single-transaction at the SDK layer

---

## Performance Targets

V2 should keep the runtime thin and predictable.

| Metric | Target | Notes |
| --- | --- | --- |
| Client creation | `< 50ms` | No RPC on construction |
| Simple read overhead | `< 5ms` above raw viem | Shared helpers should stay thin |
| Prepared write overhead | `< 10ms` above direct request building | Excludes chain latency |
| Import time | `< 100ms` in Node | Tree-shakeable root import |
| Stable bundle size | `< 15KB` excluding `viem` | Root entrypoint only |

Performance simplification rules:

- no hidden per-item sequential loops where multicall can be used safely
- no global singleton caches
- no capability probing RPCs on construction
- no unused admin or bootstrap code in browser bundles

---

## Test Strategy

The V2 test strategy should follow the architecture rather than the file layout.

### Core Helper Tests

Test the shared client/context and helper layer first:

- chain-ID deployment resolution
- explicit address and feature overrides
- channel-default narrowing
- error mapping by phase
- start/end instrumentation emission
- prepare/simulate/execute lifecycle
- wallet and no-wallet behavior

### Module Contract Tests

Each module should test only:

- locator handling
- domain input normalization
- direct helper composition
- result mapping

Avoid re-testing core helper mechanics in every module suite.

### Prepared Write Tests

Prepared write tests should cover:

- request shape
- quote metadata
- derived metadata
- execution path with wallet
- failure mode without wallet
- simulation path
- stale quote protection if applicable

### Integration Flow Tests

Integration tests should focus on protocol flows, not method inventory.

Suggested flows:

- client metadata surface
- tag read and lookup
- target read and lookup
- channel create and lookup
- record quote and apply
- record remove and replace
- record modify
- admin relay flows in separate suites

### Packaging and Runtime Compatibility Tests

Required:

- browser bundling
- Node ESM
- Node CJS if the package still supports it
- read-only prepare-write flow
- plain JS consumer smoke
- root export tree-shaking around `createETSNodeClient`

### CLI Adapter Tests

CLI migration tests should verify:

- alias resolution stays in the CLI package
- env loading stays outside SDK core
- output parity
- error category mapping
- common read and write command helpers remain thin

### Deferred Surface Tests

If low-level tag/target write primitives are added later, they should arrive with their own focused test track rather than inflating the initial stable milestone.

---

## Rollout Strategy

The rollout plan should match the architecture, not contract groupings from V1.

### Phase 0: Architecture Freeze

Lock:

- three-concept mental model
- root and admin entrypoint policy
- chain-ID-first deployment model
- client metadata surface
- locator model
- prepared write model
- `withChannel(...)` semantics
- deferred low-level primitive policy

Deliverables:

- approved V2 plan
- stable API sketch
- architecture diagrams

### Phase 1: Foundation

Build:

- package scaffolding
- flat file layout
- client context
- chain-ID deployment resolution
- validation helpers
- resolution helpers
- error model
- instrumentation model
- prepared write helpers

Acceptance:

- no domain modules yet
- shared helper layer compiles cleanly

### Phase 2: Stable Read Surface

Build:

- client metadata surface
- `tags` reads
- `targets` reads
- `channels` reads
- `records` reads

Acceptance:

- stable read mental model proven
- initialization and locator ergonomics feel correct before more write surface is added

### Phase 3: Stable Write Surface

Build:

- `PreparedWrite` core
- simulation and execution lifecycle
- quote model
- `channels.create(...)`
- `records.applyTags(...)`
- `records.removeTags(...)`
- `records.replaceTags(...)`
- `records.modify(...)`

Acceptance:

- record-centric write model proven without admin complexity

### Phase 4: Admin Surface

Build:

- `/admin` entrypoint
- privileged channel operations
- relay flows

Acceptance:

- privileged features exist without polluting the stable root client

### Phase 5: CLI Adoption

Build:

- CLI adapter/context in `packages/ets-cli`
- read command migration
- write command migration
- feature-flagged fallback strategy if needed

Acceptance:

- CLI becomes thin over the SDK and its local adapter layer

### Phase 6: Verification, Canary, Release

Build:

- contract drift tests
- packaging/runtime compatibility tests
- canary flows
- semver and Changesets coordination for SDK and CLI

Acceptance:

- release-ready package and coordinated consumer rollout

### Phase 7: Optional Low-Level Extension Surface

Only after the core release is proven and only if real consumer need exists:

- direct tag ensure/create
- direct target create/ensure
- target enrichment request helpers
- waiter/eventual-consistency helpers

Acceptance:

- each addition must justify its own surface area against the simplicity goals of this plan

---

## Task Breakdown for New Epic / Beads

This section is intentionally detailed enough to generate a new epic without leaning on the V1 bead tree.

### Architecture Tasks

**A1. V2 architecture freeze**
- Approve the three-concept mental model
- Approve root and admin entrypoint policy
- Approve chain-ID-first deployment resolution
- Approve client metadata surface
- Approve `withChannel(...)` semantics
- Approve deferred low-level primitive policy

**A2. Public API sketch**
- Write stable API examples for read-only browser, writable browser, and CLI Node usage
- Freeze naming for locators, prepared writes, and root metadata properties

### Foundation Tasks

**F1. Package scaffolding**
- Create package skeleton
- Keep `src/` mostly flat
- Define root and admin exports

**F2. Deployment model**
- Implement chain-ID-keyed deployment metadata
- Define explicit address and feature override behavior

**F3. Client context**
- Create the shared client context shape
- Add channel-default support
- Expose root metadata fields

**F4. Resolution helpers**
- Channel resolution
- Tag resolution helpers
- Target resolution helpers
- Record-composite resolution

**F5. Validation helpers**
- Pure validation
- Preflight validation

**F6. Prepared write helpers**
- Request construction
- Simulation
- Execution
- Operation-local decode hooks

**F7. Error model**
- Implement phase-based error taxonomy

**F8. Instrumentation core**
- Implement start/end instrumentation hooks

### Stable Read Surface Tasks

**R1. Client metadata surface**
- `chainId`
- `addresses`
- `features`
- `canWrite`

**R2. Tag read module**
- locator-based `get`
- `exists`
- `idOf`
- `totalCreated`

**R3. Target read module**
- locator-based `get`
- `exists`
- `idOf`

**R4. Channel read module**
- locator-based `get`
- `exists`

**R5. Record read module**
- locator-based `get`
- `exists`
- `idOf`
- record-centric composite lookup flows

### Stable Write Surface Tasks

**W1. Prepared write public type**
- finalize request shape
- quote shape
- derived metadata shape
- simulation and execution methods

**W2. Record quote flow**
- quote lifecycle
- quote metadata
- stale quote handling

**W3. Channel create**
- prepare
- simulate
- execute
- decode result

**W4. Record apply**
- `applyTags`
- request construction
- result decoding

**W5. Record removal and replacement**
- `removeTags`
- `replaceTags`
- single-transaction parity guarantees

**W6. Record modify**
- `modify`
- request construction
- result decoding

### Admin Tasks

**P1. Admin entrypoint**
- privileged exports
- admin client initialization policy

**P2. Privileged channel operations**
- pause
- unpause
- ownership change
- treasury withdrawal

**P3. Relay operations**
- `applyTagsFor`
- `applyTagsForMany`
- `applyTagsForManyBestEffort`

### Consumer Tasks

**C1. Root bootstrap helper**
- `createETSNodeClient(...)`
- tree-shakeable root export behavior

**C2. CLI adapter/context**
- create SDK clients from CLI config
- keep alias resolution in CLI
- keep env loading in CLI
- map SDK errors to CLI UX

**C3. CLI read migration**
- info and lookup commands
- metadata display flows

**C4. CLI write migration**
- channel creation
- record mutations
- admin command migration where applicable

### Verification Tasks

**T1. Core helper tests**

**T2. Module contract tests**

**T3. Prepared write tests**

**T4. Integration flow tests**

**T5. Admin integration tests**

**T6. Packaging/runtime compatibility tests**

**T7. Contract drift tests**

**T8. CLI adapter parity tests**

### Release Tasks

**L1. Docs and SPEC**

**L2. Canary and rollback**

**L3. Semver and Changesets coordination**
- SDK versioning
- CLI versioning
- release notes and compatibility notes

### Optional Extension Tasks

These should not be part of the initial epic unless explicitly re-approved.

**X1. Tag low-level write primitives**
- direct ensure/create flows

**X2. Target low-level write primitives**
- direct create/ensure flows
- enrichment request helpers

**X3. Eventual-consistency helpers**
- waiter or polling utilities if later justified

### Dependency Shape

Recommended dependency order:

```text
A1 -> A2
A2 -> F1,F2,F3,F4,F5,F6,F7,F8
F2,F3,F4,F5,F7,F8 -> R1,R2,R3,R4,R5
F3,F4,F5,F6,F7,F8 -> W1,W2
R2,R3,R4,R5,W1,W2 -> W3,W4,W5,W6
F3,F4,F6,F7 -> P1
P1,R4,W1,W2 -> P2,P3
F2,F3 -> C1
R*,W*,P*,C1 -> C2
C2 -> C3,C4
All major implementation tracks -> T1..T8
T* + docs + canary -> L1,L2,L3
Core release proof -> X1,X2,X3
```

This structure is materially better for bead generation than the V1 plan because it follows architectural seams:

- architecture
- foundation
- stable reads
- stable writes
- admin
- consumer adoption
- verification
- release
- optional extensions

---

## Documentation Requirements

The V2 documentation set should include:

- this architecture plan
- package `SPEC.md`
- package `CLAUDE.md`
- a migration guide from current CLI contract-call style
- a rollout guide for canary and fallback
- a short "mental model" document that teaches `Client`, `Locator`, and `PreparedWrite` in one page

The V2 `SPEC.md` should be organized by module and object model, not by contract.

---

## Open Questions

These must be resolved during architecture freeze, not mid-implementation.

1. Should `execute()` throw a configuration error on read-only clients, or should TypeScript expose a narrower prepared-write type when no wallet is present?
2. Should `@ethereum-tag-service/sdk/admin` ship in the first stable V2 release, or land one phase later after the root surface is proven?
3. Is CommonJS support still required for V2, or can the package become ESM-only with compatibility tooling?
4. Do any launch consumers actually require direct tag/target low-level write helpers, or should those remain deferred until after core adoption?
5. Do any same-chain custom deployments at launch require more than explicit address and feature overrides?

---

## Recommendation

Adopt this revised V2 plan as the new source of truth for SDK planning.

Do not derive the next epic from the V1 bead tree.

Instead:

1. review and approve this V2 architecture
2. generate a fresh epic from the V2 task breakdown
3. keep the V1 plan and beads only as historical reference

That will produce a cleaner execution plan and reduce the chance that old assumptions leak back into the new SDK architecture.
