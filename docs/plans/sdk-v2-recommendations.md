# ETS SDK V2 — Architectural Simplification Recommendations

Status: Review requested
Companion to: `docs/plans/ETS-SDK-IMPLEMENTATION-PLAN-V2-CC.md`

---

## Premise

The V2 plan is a significant improvement over V1. The protocol-concept modeling, prepared writes, and locator pattern are all strong ideas. These recommendations push further in the same direction — simplifying the low-level architecture, reducing named concepts, and flattening structure so the SDK is easy to hold in your head.

None of these are blocking. They're ordered roughly by impact.

---

## 1. Collapse Runtime + Scope Out of the Mental Model

**Current plan:** 5 mental-model objects — Client, Scope, Locator, PreparedWrite, Runtime.

**Problem:** Runtime is an implementation detail users never touch. Scope is just "a client with defaults." Naming them as first-class concepts inflates the vocabulary without adding user-facing clarity.

**Recommendation:** The mental model should be **3 concepts: Client, Locator, PreparedWrite.**

- Runtime becomes "what the client does internally" — not a named concept in docs or types.
- `client.withChannel(...)` returns another Client (same type, narrower defaults). No separate "Scope" concept to learn.

This cuts the conceptual surface almost in half while preserving all the same functionality.

---

## 2. Flatten the Operation Descriptor / Interpreter Pattern

**Current plan:** Domain modules build `WriteOperation<Result>` descriptor objects (name, resolve, validate, build, decode) and hand them to the runtime for execution.

**Problem:** This is an interpreter pattern. It's elegant for framework-scale systems, but for an SDK with ~10 write operations it creates a layer of indirection that:
- adds boilerplate to every new operation (6 fields per descriptor)
- makes debugging harder (you're reading descriptors, not call sites)
- forces contributors to understand the execution engine before they can understand any module

**Recommendation:** Domain modules should be plain functions that call shared helpers directly:

```ts
// Direct composition — reads top to bottom
async function applyTags(ctx: ClientContext, input: ApplyTagsInput): Promise<PreparedWrite<ApplyTagsResult>> {
  validateApplyTags(input);
  const resolved = await resolveChannel(ctx, input.channel);
  const quote = await computeFee(ctx, resolved, input);
  return prepareTx(ctx, {
    address: resolved.channelAddress,
    abi: ETSChannelABI,
    functionName: "applyTags",
    args: [input.tagStrings, input.targetURI, input.recordType],
    value: quote.fee,
    decode: (receipt) => decodeApplyTagsResult(receipt),
  });
}
```

The shared helpers (`resolveChannel`, `computeFee`, `prepareTx`, `readContract`) centralize cross-cutting concerns without the descriptor indirection. Each operation is a self-contained function that a new contributor can read without learning an execution framework first.

**Trade-off acknowledged:** The interpreter pattern is better if you need to introspect operations before execution (e.g., middleware chains, operation replay). If that's a real requirement, keep descriptors. If not, direct composition is simpler.

---

## 3. Let Chain ID Be the Deployment Identity

**Current plan:** Introduces `ETSDeploymentProfile` (`"local" | "baseSepolia" | "staging" | "base"`), a deployment registry, and a multi-section discussion of chain identity vs. deployment identity vs. transport.

**Problem:** `staging` is already just `baseSepolia` with the same chain ID and addresses. `local` is chain 31337. The profile concept adds a naming layer over what the chain ID already provides. The plan then needs to explain the difference between chain, profile, and transport — which is complexity that only exists because the profile concept was introduced.

**Recommendation:** Resolve deployment from `publicClient.chain.id`. The SDK looks up contract addresses from a static chain-ID-keyed map. No profile parameter needed:

```ts
// Common case — addresses auto-resolved from chain ID
const client = createETSClient({ publicClient });

// Override case — custom addresses
const client = createETSClient({ publicClient, addresses: { core: "0x...", ... } });
```

CLI aliases like `anvilFork` stay in the CLI. The CLI creates a publicClient pointed at localhost with Base Sepolia's chain ID — the SDK sees chain 84532 and resolves normally. This eliminates the deployment registry, the profile union type, and the entire "chain vs. deployment vs. transport" discussion from the SDK's concern.

---

## 4. Eliminate the `/node` Entrypoint

**Current plan:** `@ethereum-tag-service/sdk/node` as a separate entrypoint for Node bootstrap helpers.

**Problem:** The Node helper is essentially:

```ts
function createETSNodeClient({ rpcUrl, privateKey }) {
  const account = privateKeyToAccount(privateKey);
  const transport = http(rpcUrl);
  const publicClient = createPublicClient({ chain, transport });
  const walletClient = createWalletClient({ account, chain, transport });
  return createETSClient({ publicClient, walletClient });
}
```

That's a ~10-line convenience function. It doesn't warrant a separate entrypoint with its own export boundary, documentation page, and mental overhead.

**Recommendation:** Export `createETSNodeClient` from the root package. The viem imports it needs (`privateKeyToAccount`, `http`) are already peer dependencies. If tree-shaking concerns arise later (they probably won't — this is a backend utility), address them then.

---

## 5. Reconsider Whether Scopes Pull Their Weight

**Current plan:** `client.withChannel(...)` and `client.withAccount(...)` create scoped clients that bake in defaults.

**Problem:** Looking at the actual protocol surface:
- Records *require* a channel — it's not optional context, it's a mandatory parameter.
- Account is already on the walletClient.
- Scoping saves repeating `channel` across multiple record calls, but introduces immutable-overlay semantics and questions about what's scoped vs. what isn't.

**Recommendation:** Consider whether passing `channel` explicitly to each record method is net simpler:

```ts
await client.records.applyTags({
  channel: { name: "ETSChannel" },
  targetURI: "https://example.com",
  tagStrings: ["#ethereum"],
  recordType: "bookmark",
});
```

If scoping is retained: don't name it "Scope" — just have `withChannel` return a regular Client with a channel default. Same type, no new concept.

**Trade-off acknowledged:** If real-world usage involves 5+ sequential record calls on the same channel, scoping reduces noise. Profile the actual CLI and app usage to decide.

---

## 6. Dissolve `system` Into the Client

**Current plan:** `client.system.platform()`, `client.system.addresses()`, `client.system.deployment()`, `client.system.features`.

**Problem:** These are all metadata *about the client itself*, not protocol operations. "System" isn't a protocol domain alongside tags, targets, channels, and records — it's config introspection masquerading as a module.

**Recommendation:** Make these client properties:

```ts
client.addresses    // contract addresses
client.chainId      // chain ID
client.features     // feature metadata
```

This removes one module from the public surface and puts introspection where users expect it — on the object they're already holding.

---

## 7. Move `tags.ensure()` / `targets.ensure()` Out of the Stable Surface

**Current plan:** `tags.ensure(...)`, `targets.create(...)`, `targets.ensure(...)` are stable write operations.

**Problem:** In the actual protocol, tags and targets are created as side effects of `applyTags`. Direct ensure/create is a lower-level primitive that most users never call. Including them in the stable surface adds 3-4 write operations and their prepared-write types to the API that users must scan past.

**Recommendation:** Consider moving these to `/admin` or a `client.advanced` namespace. The primary user journey is:

1. `records.applyTags(...)` — creates tags and targets as needed
2. `records.removeTags(...)` / `records.replaceTags(...)` — modify records

Users who need standalone tag/target creation are doing protocol-level operations — that's an admin/advanced concern.

**Trade-off acknowledged:** If the explorer or other frontends need `tags.get()` reads frequently, keep reads on the stable surface. The suggestion is specifically about the *write* methods (`ensure`, `create`).

---

## 8. Simplify Instrumentation to Two Events

**Current plan:** 8 phase events — start, resolve, quote, simulate, execute, decode, finish, error.

**Problem:** For an SDK wrapping RPC calls, this granularity is over-instrumented. Consumers hook instrumentation for logging and metrics. They want "what happened" and "how long did it take", not sub-phase tracing of internal SDK steps.

**Recommendation:** Two event types:

```ts
type ETSInstrumentationEvent =
  | { type: "call"; operation: string; contract?: string; functionName?: string; phase: "start" }
  | { type: "call"; operation: string; contract?: string; functionName?: string; phase: "end"; durationMs: number; error?: ETSError };
```

If someone needs sub-operation tracing, they can wrap individual helpers — that's observability tooling, not SDK responsibility.

---

## 9. Drop the `experimental` Entrypoint

**Current plan:** `@ethereum-tag-service/sdk/experimental` for TAG coin deployment waiters.

**Problem:** One function (a polling waiter) doesn't justify a separate entrypoint with its own export boundary and documentation section.

**Recommendation:** Either export it from root (it's just a utility) or leave it out of V2 entirely. Add the entrypoint when there's enough unstable surface to justify the infrastructure. Creating package architecture for one function is premature.

---

## 10. Move the CLI Adapter Out of the SDK Package

**Current plan:** `src/adapters/cli/` inside the SDK package.

**Problem:** The CLI adapter does CLI-specific things: alias resolution, env var reading, error-to-UX mapping. These are consumer concerns, not SDK concerns. Putting them in the SDK package means:
- the SDK knows about its consumers (coupling)
- CLI-specific code ships in the SDK bundle
- changes to CLI UX touch the SDK package

**Recommendation:** The adapter should live in `packages/ets-cli/src/sdk-adapter/`. The SDK should be consumer-agnostic. This also removes the `adapters/` directory from the SDK package structure.

---

## 11. Flatten the Directory Structure

**Current plan:** 4 levels of nesting — `src/core/locators/`, `src/core/scopes/`, `src/core/prepared/`, `src/modules/tags/`, etc.

**Problem:** At implementation time this SDK will have ~15-20 source files. Nested directories create navigation overhead disproportionate to the actual code volume. A contributor looking for "how does tag resolution work" shouldn't need to decide between `src/runtime/resolution.ts`, `src/core/locators/`, and `src/modules/tags/`.

**Recommendation:**

```
packages/sdk/src/
├── index.ts           # createETSClient, public type re-exports
├── client.ts          # Client implementation
├── prepared.ts        # PreparedWrite type and helpers
├── tags.ts            # Tags module
├── targets.ts         # Targets module
├── channels.ts        # Channels module
├── records.ts         # Records module
├── admin.ts           # Admin/privileged operations
├── resolve.ts         # Shared resolution (name→address, URI→ID)
├── validate.ts        # Pure validation helpers
├── errors.ts          # Error types and mapping
├── deployments.ts     # Chain ID → contract addresses
└── types.ts           # Domain types
```

~13 files. Every file readable end-to-end. The architecture *is* the file list — no mental mapping needed.

---

## 12. Simplify Initialization Signature

**Current plan:**

```ts
createETSClient({
  publicClient,
  walletClient,
  deployment: { profile: "staging" },
  instrumentation,
});
```

**Problem:** The common case (90%+ of callers) just needs a publicClient and optionally a walletClient. Wrapping these in an options object adds syntactic noise to every example and tutorial.

**Recommendation:** Positional args for the common case, options bag for the uncommon case:

```ts
// Read-only
const client = createETSClient(publicClient);

// Read-write
const client = createETSClient(publicClient, walletClient);

// With overrides (rare)
const client = createETSClient(publicClient, walletClient, {
  addresses: { core: "0x..." },
  onCall: (event) => console.log(event),
});
```

Or if a single options object is preferred, at least make `publicClient` the only required field with everything else optional and defaulted.

---

## Impact Summary

| # | Suggestion | What It Removes | Net Effect |
|---|---|---|---|
| 1 | Collapse Runtime+Scope into Client | 2 named concepts | Mental model: 5 → 3 |
| 2 | Flatten operation descriptors | Interpreter pattern | ~40% less per-operation boilerplate |
| 3 | Chain ID = deployment | Profile type, registry, deployment section | Entire concept eliminated |
| 4 | Kill `/node` entrypoint | 1 export boundary | Simpler package |
| 5 | Explicit channel over scoping | Scope concept | 1 fewer concept (or just rename) |
| 6 | Dissolve system into client | 1 module | Properties, not a namespace |
| 7 | Move ensure/create to admin | 3-4 stable write methods | Smaller stable surface |
| 8 | Two instrumentation events | 6 phase events | 8 → 2 event types |
| 9 | Drop experimental entrypoint | 1 export boundary | Less premature structure |
| 10 | CLI adapter lives in CLI package | 1 directory + coupling | SDK stays consumer-agnostic |
| 11 | Flatten directory structure | ~8 nested directories | 13 flat files |
| 12 | Simplify initialization | Options-bag ceremony | 1 required arg |

---

## What the SDK Becomes After These Changes

- **~13 flat source files** — each readable end-to-end
- **3 concepts** — Client, Locator, PreparedWrite
- **4 domain modules** — tags, targets, channels, records
- **1 entry point** — `@ethereum-tag-service/sdk`
- **1 admin namespace** — for privileged operations
- **No internal framework** — shared helpers, not an execution engine
- **Deployment resolved from chain ID** — no profile registry

The architecture is the code. No separate "runtime engine" to understand before you can understand a module. A new contributor reads `records.ts` and sees the full lifecycle of a record operation — validation, resolution, fee quoting, prepared write construction — in one file, in reading order.
