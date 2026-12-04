# Autonomous Target Data — Protocol Specification and Threat Model (v0)

| Field | Value |
|---|---|
| Status | **Frozen** |
| Date | 2026-11-24 |
| Epic | `ets-ount` |
| Spec bead | `ets-ount.3` |
| Implements | [ADR-002: Autonomous Target Metadata v0](./ADR-002-AUTONOMOUS-TARGET-METADATA.md) (accepted, `ets-ount.2`) |
| Scope inventory | [ETS-OUNT Cutover Matrix](../plans/ETS-OUNT-CUTOVER-MATRIX.md) (`ets-ount.1`) |
| Audience | `ets-ount.4` (shared schema), `.5`/`.6` (contracts), `.7` (Channel API/clients/CLI), `.8` (Data API), `.10` (Tagscan), `.12` (processor deletion), `.13` (verification) |

This document is the executable protocol specification for autonomous target
data: target metadata supplied with the tagging input, bound before
authorization, and emitted as an immutable observation by the same transaction
that tags the target. It freezes the names, encodings, event semantics,
limits, error surface, and deletion contract that ADR-002 delegated to this
bead. It does not reopen any ADR-002 decision.

The key words **MUST**, **MUST NOT**, **SHOULD**, **SHOULD NOT**, and **MAY**
are to be interpreted as described in BCP 14 ([RFC 2119](https://www.rfc-editor.org/rfc/rfc2119),
[RFC 8174](https://www.rfc-editor.org/rfc/rfc8174)) when, and only when, they
appear in all capitals.

---

## 1. Scope and relationship to ADR-002

### 1.1 In scope

- Transaction inputs: the target-data envelope on every tagging input.
- Signature and hash binding: how target data enters `inputsHash` and the
  signed EIP-712 request, and how the direct-call path binds it.
- Event semantics and observation identity.
- Attribution and provenance fields.
- Empty-data policy.
- Action behavior for APPLY/APPEND/REPLACE/REMOVE.
- Batch limits and error behavior.
- Indexing requirements and consumer selection guidance.
- The boundary between optional application adapters and forbidden protocol
  processors.
- The deletion contract for target enrichment, processor authorization, and
  swap relay machinery.
- Threat model.

### 1.2 Out of scope

- The v0 metadata JSON schema itself (field set, byte limits per field,
  validation rules, standards mapping, extension policy, fixtures). ADR-002
  decides all of it; `ets-ount.4` implements it. This spec references it and
  adds nothing.
- Farcaster-specific fields and Tagcaster throughput (ADR-002 exclusion).
- Gas and calldata budgets (ADR-002 §"Current-path baseline and provisional
  budgets" — regression gates, not consensus rules).
- Fee amounts, channel policy configuration, and funding modes. The existence
  and charging rule of the per-input `targetDataFee` (§8) is in scope; its
  amount is an admin parameter and is not.

### 1.3 ADR-002 decisions operationalized here (not reopened)

| ADR-002 decision | Where this spec operationalizes it |
|---|---|
| Envelope `uint16 targetDataVersion; bytes targetData` | §3 |
| `version 0` ⇔ empty bytes; contract rejects mismatches | §3.2, §7, §10 |
| Wire version `1` = ETS Target Metadata v0 schema, UTF-8 JSON, carried raw | §3.2 |
| Exact bytes signed and hashed; no canonicalization between signing and submission | §4 |
| Event exposes `keccak256(targetData)` | §5.1 |
| Non-empty observation emitted for each input even when the Target exists | §5.3, §8 |
| Observations immutable, attributable, never canonical Target truth | §5, §6, §11 |
| Caps: 10 inputs/tx, 2,048 bytes/input, 16,384 bytes/tx | §9 |
| Contract does not parse JSON or validate semantics | §3.2, §10 |
| Indexer retention, projection, malformed/unknown handling, duplicate-key check | §11 |
| UI escaping and safe-rendering rules | §11.4, §14 |

### 1.4 Frozen by this spec (delegated to this bead by ADR-002)

- Solidity input field names and struct extension (§3.1).
- The observation event name, signature, emitting contract, and emission
  restriction (§5).
- Observation identity (§5.2) and the write-path gating requirement (§5.4).
- The extended `inputsHash` encoding and wire schema field names (§4).
- Action-uniform emission semantics (§8).
- Enforcement points for the batch caps (§9).
- The normative error surface (§10).
- Default consumer selection policy (§11.3).
- The adapter/processor boundary (§12) and the deletion contract (§13).

---

## 2. Terminology

- **Target** — the onchain record identified by `targetId = uint256(keccak256(targetURI))`;
  canonical identity is the URI alone (`packages/contracts/contracts/interfaces/IETSTarget.sol:52`).
- **Target-data envelope** — the `(targetDataVersion, targetData)` pair
  carried by one tagging input.
- **Observation** — one emitted `TargetDataObserved` event instance: an
  immutable, attributed assertion about a target by its producer. Never
  mutable canonical truth.
- **Producer** — the tagger to whom the observation is attributed.
- **Envelope execution** — one authorized-request execution over a payload of
  tagging inputs (`ETSChannel` request path), or one direct per-input call
  into ETS Core.
- **Application adapter** — optional offchain software that composes inputs
  and submits them through the public write paths with no protocol role (§12).
- **Protocol processor** — forbidden category: ETS-operated offchain
  machinery that protocol data flow depends on (§12).

---

## 3. Transaction inputs

### 3.1 Tagging input struct (frozen names)

Every tagging input that can create or modify a tagging record from raw input
carries the envelope. `IETS.TaggingRecordRawInput`
(`packages/contracts/contracts/interfaces/IETS.sol:45`) is extended by
appending exactly these two fields, with exactly these names and types:

```solidity
struct TaggingRecordRawInput {
    string targetURI;
    string[] tagStrings;
    string recordType;
    uint16 targetDataVersion;
    bytes targetData;
}
```

- The two new fields MUST be appended after the existing fields in this
  order. No other field of the struct changes.
- The corresponding Channel API wire input (`tagExecutionInputSchema`,
  `packages/channel-api-types/src/request.ts:14`) is extended with the same
  two field names:
  - `targetDataVersion` — integer, `0 ≤ v ≤ 65535`;
  - `targetData` — `0x`-prefixed hex string encoding the exact bytes
    (`"0x"` for empty).
- Transport encodings (JSON hex strings, ABI `bytes`) MUST decode to the
  identical byte sequence. The bytes are the protocol object; the hex string
  is only transport.

### 3.2 Envelope invariants

- `targetDataVersion == 0` is reserved for *no observation* and is valid if
  and only if `targetData.length == 0` (§7).
- `targetDataVersion == 1` identifies the ETS Target Metadata v0 schema
  (ADR-002 §"Metadata v0 object") and requires non-empty `targetData`. The
  bytes MUST be the producer's exact UTF-8 JSON.
- Any other nonzero version with non-empty bytes is a valid envelope whose
  bytes are opaque to v0 consumers.
- The contract MUST enforce the version/emptiness invariant and the size caps
  (§9) and MUST NOT parse, validate, or interpret the bytes in any other way.

### 3.3 Entry points without a URI

ETS Core entry points that operate on precomputed IDs instead of raw input —
the `*WithCompositeKey` forms, which address existing records, and
`createTaggingRecord` (`IETS.sol:255`), which creates a new record from
precomputed `tagIds` and `targetId` — carry no envelope. They MUST behave
exactly as a version-`0` envelope: no observation is emitted. Whether `ets-ount.5` retains, extends, or removes these forms is an
implementation decision, under one constraint: every signed-request path MUST
bind the envelope per §4, and no retained path may accept target-data bytes
outside the binding rules of this spec.

---

## 4. Signature and hash binding

### 4.1 `inputsHash` (authorized request path)

The authorized request (`AuthorizedTagRequest`,
`packages/channel-api-types/src/request.ts:24`,
`packages/contracts/contracts/channels/ETSChannel.sol:51`) binds the payload
through `inputsHash`. The payload ABI encoding
(`packages/channel-api-types/src/canonicalize.ts:17`) is extended to:

```text
inputsHash = keccak256(
  abi.encode(
    // ONE outer tuple parameter wrapping the inputs array:
    ((string targetURI, string[] tagStrings, string recordType,
      uint16 targetDataVersion, bytes targetData)[] inputs)
  )
)
```

The encoding is of a **single outer tuple parameter that wraps the `inputs`
array** — `((…)[] inputs)`, exactly the extended form of
`tagExecutionPayloadAbi` (`canonicalize.ts:17`) — not of the bare array. The
wrapper adds one offset word, so the two encodings differ; TypeScript and
Solidity implementations MUST both encode the wrapped form, and the
`ets-ount.4` parity fixtures MUST pin it.

- The envelope of **every** input, including version-`0` (empty) envelopes,
  MUST be included in the encoding.
- `ETSChannel` MUST recompute the hash over the submitted calldata payload
  and reject on mismatch (the existing `InputsHashMismatch` check in
  `_validateStaticRequest`). Because `inputsHash` is a message field of the
  EIP-712 `AuthorizedTagRequest` (domain `ETSChannel`, version `1`, bound to
  `chainId` and `verifyingContract`), the exact target-data bytes are
  transitively covered by the request signature. Target data is therefore
  present before signing and bound by every signed request/hash path.
- No other field of `AuthorizedTagRequest`, the EIP-712 domain, or the
  delegation and router-intent structures changes for target data.

### 4.2 Exact-bytes rule

The protocol signs and hashes the exact bytes supplied (ADR-002 §"Envelope
and transaction binding"):

- A client MUST NOT parse and reserialize `targetData` between signing and
  submission.
- Any relay or service on the write path (Channel API included) MUST treat
  `targetData` as opaque bytes end to end: it MAY validate and reject, but
  MUST NOT normalize, re-encode, reorder keys, or otherwise rewrite the bytes
  it forwards.
- Canonical JSON is not a consensus requirement. Semantically identical JSON
  with different bytes yields different hashes, intentionally.
- Unicode normalization MUST NOT be performed at any layer.

### 4.3 Direct-call binding (IMPLICIT_SELF)

When a tagger calls the channel directly as `msg.sender`
(`AttributionMode.IMPLICIT_SELF`, `IETS.sol:102`), the envelope bytes are the
transaction calldata itself, authorized by the transaction signature of the
submitting wallet. The `inputsHash` recomputation in §4.1 still applies on
the authorized-request path; purely raw-input direct paths carry the bytes in
calldata with no additional binding required.

---

## 5. Observation event and identity

### 5.1 Event (frozen signature)

The observation event is emitted by **ETSTarget** (the contract that owns
Target records and whose events the subgraph already sources):

```solidity
/**
 * One immutable target-data observation. Emitted at most once per tagging
 * input, in the same transaction that processes that input.
 */
event TargetDataObserved(
    uint256 indexed targetId,
    address indexed tagger,
    address indexed channel,
    uint8 attributionMode,      // IETS.AttributionMode value
    uint16 targetDataVersion,
    bytes32 targetDataHash,     // keccak256(targetData)
    bytes targetData
);
```

- `targetDataHash` MUST equal `keccak256(targetData)` over the exact emitted
  bytes (convenience integrity check; the signed binding is §4).
- `targetData` MUST be the exact submitted bytes, emitted raw — never a hash
  reference or storage URI.
- The event MUST NOT be accompanied by any contract storage write of the
  payload: observations live in logs and indexers, not in contract state.
- Emission MUST occur through an ETSTarget function restricted to the ETS
  Core contract (the spec name `observeTargetData` is a SHOULD; the
  restriction is a MUST). The restriction exists because the function accepts
  attribution parameters (`tagger`, `channel`, `attributionMode`) that ETS
  Core has verified; an unrestricted emitter would allow arbitrary provenance
  forgery (§14.2). This is internal protocol wiring between contracts, not a
  processor role; it MUST NOT be implemented as a grantable role held by any
  EOA or offchain service.

### 5.2 Observation identity

One observation is uniquely and permanently identified by its log
coordinates:

```text
observationId = (chainId, transactionHash, logIndex)
```

- Within a single-chain subgraph, indexers SHOULD use
  `txHash-logIndex` as the entity ID and MUST retain both coordinates.
- Identity is positional, not content-based: the same `(targetId, tagger,
  bytes)` submitted twice produces two distinct observations. Deduplication
  is a consumer-side display choice, never a protocol rule.
- `targetDataHash` identifies the submitted byte payload, not the
  observation and not a canonical semantic document.

### 5.3 Emission rules

- A non-empty envelope (`targetDataVersion != 0`) MUST emit exactly one
  `TargetDataObserved` per tagging input, including when the Target already
  exists and including when another input in the same transaction names the
  same target.
- A version-`0` envelope MUST emit nothing (§7).
- Observations are append-only. No protocol surface may edit, overwrite,
  retract, or delete an emitted observation. There is no "latest observation"
  at the protocol level.
- Emission MUST be atomic with the tagging action: if the tagging input
  reverts, no observation is emitted; if the envelope is invalid (§3.2, §9),
  the whole transaction reverts (§10).

### 5.4 Write-path gating

At base, the tagging-path gate is wider than registered channels: `isChannel`
(`ETSAccessControls.sol:149-150`) is satisfied by any bare
`CHANNEL_ADMIN_ROLE` holder — the platform key among them
(`rotate-keys.ts:27`) — who can therefore call
`applyTagsWithRawInputAndMode` (`ETS.sol:195`) directly with a
caller-supplied `_tagger` and `_attributionMode`, including `SELF`. That is
a privileged onchain provenance-forgery path (§14.2).

Post-cutover (owners `.5`/`.6`), every ETS Core tagging entry point that
accepts a caller-supplied `_tagger` or `_attributionMode` MUST be callable
only by registered, unpaused channel contracts
(`isChannelAndNotPaused`, `ETSAccessControls.sol:159`); holding bare
`CHANNEL_ADMIN_ROLE` MUST NOT satisfy the tagging-path gate. Verified at
base `431d2361`: no production script or service invokes these entry points
as a bare role holder (the role's active use is role administration in
`configure-ets.ts`; the only other reference is a Channel API test), so this
tightening breaks no legitimate current use.

---

## 6. Attribution and provenance fields

Every observation carries complete provenance, split between event fields
and log context:

| Field | Source | Meaning |
|---|---|---|
| `tagger` | event | The producer: the address the observation is attributed to |
| `channel` | event | The channel contract through which the input was executed |
| `attributionMode` | event | Evidence strength of the `tagger` attribution (below) |
| `targetDataVersion` | event | Envelope version (§3.2) |
| `targetDataHash` | event | `keccak256` of the exact bytes |
| transaction hash, log index | log context | Observation identity (§5.2) |
| block number, block timestamp | log context | When the observation landed |

`attributionMode` MUST be the **resolved** mode of the executing action
(`IETS.AttributionMode`, `IETS.sol:98`) — never the unverified claim from
the request. Note that this can diverge from the tagging record's stored
mode: the record stores the mode set at creation and appends do not update
it (they are only floor-checked, `ETS.sol:215`), so a `SELF`-resolved append
to a `DELEGATED`-created record emits an observation with mode `SELF` while
the record still stores `DELEGATED`. The observation always carries the mode
of its own executing action; indexers MUST NOT substitute the record's
stored mode. Modes:

| Value | Mode | Evidence |
|---|---|---|
| 0 | `ASSERTED` | Channel claims the tagger identity without direct proof |
| 1 | `DELEGATED` | Tagger granted the channel an offchain delegation |
| 2 | `SELF` | Tagger signed the exact request (EIP-712) |
| 3 | `IMPLICIT_SELF` | Tagger called the channel directly as `msg.sender` |

Attribution strength ordering for consumers is the shared
`attributionRank` (`packages/channel-api-types/src/enums.ts:80`):
`SELF` ≡ `IMPLICIT_SELF` (rank 2) > `DELEGATED` (1) > `ASSERTED` (0).

All metadata values are assertions by the producer. Nothing in an
observation, including `contentDigest` inside the payload, becomes a
protocol-verified fact by being onchain. Provenance states *who asserted,
through what channel, with what evidence of identity, when* — nothing more.

---

## 7. Empty-data policy

- `targetDataVersion == 0` with `targetData.length == 0` is the one valid
  empty envelope. It means "this input makes no observation". Tagging
  without an observation remains a first-class action.
- The contract MUST revert on `targetDataVersion == 0` with non-empty bytes
  and on `targetDataVersion != 0` with empty bytes (§10).
- An empty envelope MUST still be included in `inputsHash` (§4.1) so a signer
  always covers the assertion "this input carries no observation".
- Wire form of empty: `targetDataVersion: 0`, `targetData: "0x"`.
- There is no "empty observation": zero-length `targetData` never reaches
  the event. (A non-empty version-`1` payload must additionally contain at
  least one core field or extension to be *valid v0*, per ADR-002 — but that
  is an indexer/validator concern; the contract only sees bytes.)

---

## 8. Action behavior: APPLY / APPEND / REPLACE / REMOVE

Naming across layers: the wire action `APPLY` (`APPLY_ACTION = 0`,
`packages/channel-api-types/src/enums.ts:67`) dispatches to contract
`TaggingAction.APPEND` (`IETS.sol:84`), which creates the tagging record if
absent and appends tags if present. `REPLACE` (1) and `REMOVE` (2) map
directly.

**Emission is uniform across actions.** Whether an observation is emitted
depends only on the input's envelope (§5.3, §7), never on the action, and
never on whether the tagging record or Target is new:

| Action | Record effect | Observation effect |
|---|---|---|
| APPLY → create | New tagging record | Emitted iff envelope non-empty |
| APPLY → APPEND | Tags appended to existing record | Emitted iff envelope non-empty |
| REPLACE | Record's tag set replaced | Emitted iff envelope non-empty |
| REMOVE | Tags removed from record | Emitted iff envelope non-empty |

Rationale (frozen): an observation is an assertion about the *target*,
orthogonal to tag membership in any record. A REMOVE that carries fresh
target data is legal — for example, an agent retracting tags while reporting
what it last observed. Uniformity keeps the hash encoding (§4.1), contract
checks, and indexer logic free of per-action special cases.

Consequences:

- Removing tags — including removing every tag from a record — MUST NOT
  remove, hide, or invalidate any observation.
- REPLACE replaces tags only. It MUST NOT be interpreted as replacing,
  superseding, or retracting any prior observation; a consumer that prefers
  newer observations does so by its own selection policy (§11.3).
- All three wire actions MUST accept the extended input shape of §3.1. A
  client that has nothing to observe sends the empty envelope.

**The fee follows emission (`ets-yxy3`).** ETS Core charges the admin
parameter `targetDataFee` once per raw input whose envelope is non-empty
(`targetDataVersion != 0`), for every action — APPLY (create or APPEND,
including an APPEND that adds no new tag), REPLACE, and REMOVE — on top of
the tagging fee for tags the action adds. An empty envelope costs no
target-data fee; precomputed-ID entry points (§3.3) carry no envelope and
never pay it. `msg.value` MUST equal exactly
`newTagCount × taggingFee + (targetDataVersion != 0 ? targetDataFee : 0)`
on every raw-input write path, including no-ops, or the call reverts with
`WrongFeeSupplied`. The fee accrues to the platform treasury and is logged
by `TargetDataFeeAccrued(treasury, channel, tagger, amount)` in ETS Core.
`computeTaggingFeeFromRawInput` and `quoteTaggingRequestFromRawInput`
include it, so channel quotes, `maxTotalFeeWei`, and channel policy budgets
count it like any other protocol fee wei.

---

## 9. Batch limits

Protocol limits (ADR-002 §"Contract, client, and indexer boundaries"):

| Limit | Value | Scope |
|---|---|---|
| Tagging inputs | ≤ **10** | per transaction |
| Target-data bytes | ≤ **2,048** | per input |
| Target-data bytes | ≤ **16,384** | summed over all inputs in a transaction |

- A version-`0` envelope contributes 0 bytes and still counts as one input.
- The per-input invariants (version/emptiness, 2,048-byte cap) MUST be
  enforced in ETS Core on every write path that accepts a raw input, so that
  every channel implementation — including future third-party channels — is
  bound.
- The transaction-scope aggregates (10 inputs, 16,384 bytes) MUST be
  enforced in ETS Core across all inputs processed within a single
  transaction, regardless of how many envelope executions or channels the
  transaction touches. A transient-storage accumulator (EIP-1153) satisfies
  this; the mechanism is `ets-ount.5`'s choice, the invariant is not.
- `ETSChannel` MAY additionally reject oversized payloads early for better
  errors; this never substitutes for the ETS Core checks.
- These byte and count caps are consensus-enforced protocol limits. The gas
  and calldata budgets in ADR-002 are regression gates owned by
  `ets-ount.4`/`.13` and are not part of this spec.

---

## 10. Error behavior

Validation failures MUST revert the entire transaction. There is no partial
emission, no partial record write, no skip-and-continue, and no silent
truncation of target data. Custom errors (frozen names and arguments):

```solidity
/// version/emptiness invariant violated (§3.2, §7)
error InvalidTargetDataEnvelope(uint256 inputIndex, uint16 version, uint256 length);

/// one input's targetData exceeds 2,048 bytes
error TargetDataSizeExceeded(uint256 inputIndex, uint256 length);

/// transaction's summed targetData exceeds 16,384 bytes
error TargetDataBatchSizeExceeded(uint256 totalLength);

/// transaction carries more than 10 tagging inputs
error TooManyTaggingInputs(uint256 count);
```

- `inputIndex` is the zero-based position of the offending input within the
  executing payload.
- These errors live in ETS Core (the enforcement point, §9). The authorized
  request path keeps its existing channel errors (`InputsHashMismatch`,
  `RequestExpired`, `SignatureInvalid`, …) unchanged.
- The Channel API MUST map these contract errors onto its typed error
  surface (`packages/channel-api-types/src/errors.ts` conventions, owned by
  `.4`/`.7`); it MUST NOT repair, resize, or re-sign a failing payload on the
  client's behalf — no fallback, per the epic's no-fallback constraint.
- Bounded-but-garbage bytes are **not** an error at the contract: a bounded
  payload that is not valid JSON, or carries an unknown nonzero version, is
  accepted and emitted raw. Rejecting it is the job of shared validators
  (before signing) and indexer marking (after emission) — ADR-002 fixture
  rows "Truncated JSON byte `0x7b`" and "unknown version `2`".

---

## 11. Indexing and consumer selection

### 11.1 Indexer retention (normative, implemented by `ets-ount.8`)

For every `TargetDataObserved`, the indexer MUST retain: raw `targetData`
bytes, `targetDataVersion`, `targetDataHash`, transaction hash, log index,
`tagger`, `channel`, `attributionMode`, block number, and block timestamp.
Observations are append-only entities; re-indexing MUST be deterministic
from logs alone (no external calls, no fetching, no mutable canonical
projection).

### 11.2 Classification

- **Valid v0** (`version == 1`, passes the ADR-002 validator including the
  byte-level duplicate-key check): project the eight core fields for search
  and filtering; preserve extensions raw.
- **Malformed v0** (`version == 1`, fails validation): retain raw bytes and
  provenance, mark `malformed`, populate no searchable projection. The
  duplicate-member check MUST run against the original UTF-8 bytes with a
  duplicate-aware tokenizer before any ordinary JSON parse (ADR-002
  §"Metadata v0 object").
- **Unknown version** (`version >= 2`): retain raw bytes and provenance,
  mark `unknown`, attempt no v0 parsing.
- Conflicting observations for the same target MUST all be retained and
  queryable. A "current metadata" view is always a derived selection (§11.3),
  never stored Target truth.

### 11.3 Consumer selection guidance

Consumers (Tagscan first, `ets-ount.10`) choose among conflicting
observations using visible provenance:

- A consumer MUST NOT present any observation as canonical truth, verified
  fact, or "the" metadata of a target. Selected values MUST be labeled with
  their provenance (producer, attribution mode, time) wherever displayed.
- Default selection policy (SHOULD): among valid-v0 observations for a
  target, order by (1) attribution rank descending (§6), (2) block timestamp
  descending, (3) log index descending, and display the first. The ordering
  is deterministic; ties cannot survive step 3.
- A consumer MAY apply any other policy (producer allowlists, channel
  filters, reputation) provided provenance stays visible, and SHOULD let a
  reader inspect the non-selected observations.
- A consumer MAY ignore `malformed` and `unknown` observations for display
  but SHOULD surface their existence (for example, a count).

### 11.4 Safe rendering

Per ADR-002: UIs MUST escape all text, MUST NOT render supplied markup, and
MUST NOT automatically execute or fetch untrusted URIs. External images
SHOULD load only behind an explicit safe-loading policy. Clients MUST warn
producers that payloads are public and permanent (no secrets, credentials,
private URLs, or personal data).

---

## 12. Adapters, not processors

### 12.1 Optional application adapters — what they MAY do

An application adapter is offchain software with no protocol role. It MAY:

- compose target-data payloads (fetching, summarizing, hashing content) on
  the client side, **before signing**;
- validate payloads with the shared schema package and refuse to sign
  invalid v0;
- batch, schedule, and submit inputs through the public write paths (direct
  wallet submission or the Channel API);
- read the graph, cache observations, and build application-specific views
  or extension vocabularies under `extensions`;
- operate entirely outside ETS: its disappearance MUST leave the protocol
  write and read paths fully functional.

### 12.2 Protocol processors — forbidden

A protocol processor is any ETS-operated offchain component that protocol
data flow depends on. The following are prohibited, with no fallback
variant of any of them:

- any service required for submitted target data to become part of the
  public graph (listener, queue, database, cron, HTTP write service);
- any privileged onchain role or key for an offchain service (the
  `EVENT_PROCESSOR_ROLE` pattern, §13);
- any second "enrichment" transaction that writes metadata for a target
  after the tagging transaction;
- any ETS-operated fallback that composes or submits target data when a
  client omits it — an input without data is an empty envelope, final;
- any relay that republishes offchain or foreign-chain events as privileged
  onchain writes (the `reportSwap`/`TagSwap` pattern; future swap analytics
  MUST index source-chain events directly).

The test is dependency, not existence: ETS people may run adapters, but a
direct agent-authored SELF tagging request MUST work, and its observation
MUST become indexable, with every ETS HTTP service offline (§15.1).

### 12.3 Tagcaster

Tagcaster is a post-POC **adapter migration** (`ets-ount.9`), not a protocol
component and not a release dependency of this epic; it is parked at the
`.6`/`.7` cutover per the cutover matrix §4 and revived only by `ets-ount.9`.
(2026-11-26: Tagcaster moved to github.com/ethereum-tag-service/tagcaster in
epic `ets-jzt6`; `ets-ount.9` is closed and its work is tracked as
ethereum-tag-service/tagcaster#2.)

---

## 13. Deletion contract

After the cutover, the surfaces below MUST be absent from active source and
from regenerated artifacts. Verification is the cutover matrix §1 symbol
sweeps re-run over the final tree, excluding exactly the matrix §6
retained-history allowlist. Owning beads per the matrix §2; this section is
the normative "absent" list the epic's success criteria check against.

### 13.1 Contract symbols (owners `.5`/`.6`)

| Symbol | Current location (base `431d2361`) |
|---|---|
| `requestEnrichTarget` | `packages/contracts/contracts/ETSTarget.sol:156`, `interfaces/IETSTarget.sol:172` |
| `enrichTarget` | `ETSTarget.sol:164`, `IETSTarget.sol:183` |
| `EnrichTargetRequested` | `IETSTarget.sol:70` |
| `TargetEnriched` | `IETSTarget.sol:81` |
| `onlyEventProcessor` | `ETSTarget.sol:64` |
| `EVENT_PROCESSOR_ROLE` | `ETSAccessControls.sol:33` |
| `isEventProcessor` | `ETSAccessControls.sol:139`, `IETSAccessControls.sol` |
| `reportSwap` | `ETSToken.sol:405`, `IETSToken.sol:378` |
| `TagSwap` | `IETSToken.sol:219` |

Also absent: every grant, revoke, rotation, and deployment-script reference
to `EVENT_PROCESSOR_ROLE` (`configure-ets.ts`, `rotate-keys.ts`), the
`ETSEnrichTarget` aliases in `generate-ignition-exports.ts`, and all
`enrichTarget` addresses and enrich/role/swap entries in the regenerated
`src/deployments.ts` and `src/abi-data/*.abi.json`.

### 13.2 Processor runtime, keys, and infrastructure (owner `.12`)

- `apps/ets-core-processor/**` and its Fly.io apps, secrets, and CI
  workflows.
- Keys and wallets: `ETS_PROCESSOR_KEY`, `EVENT_PROCESSOR_PRIVATE_KEY`,
  `EVENTPROCESSOR_POOL_SIZE`/`EVENTPROCESSOR_POOL_WALLETS`, HD wallet
  position 2 and pool positions 10–12, and their funding plumbing.
- Processor rows in stack scripts, smoke tests, Prometheus/Grafana,
  Observatory configs/fixtures, `packages/config` fields (`eventProcessor`
  wallet, `gasLimits.enrichment`, `features.targetEnrichment` —
  `packages/config/src/types.ts:145`), `.env.template`, `SPECS.md`, and root
  `CLAUDE.md`.
- Constraint honored, not re-litigated: the shared 5435 Postgres instance
  hosts the Channel API's `channel_api` schema; `.12` drops only
  processor-owned objects (matrix §4).

### 13.3 Read-model and client surfaces (owners `.7`/`.8`/`.10`/`.11`)

- Subgraph: `handleTargetEnriched`
  (`apps/data-api/src/mappings/ETSTarget.ts:31`), the mutable enrichment
  projection on `Target` (`enriched`, `enrichedBy`, `schemaVersion`,
  `payloadHash`, `httpStatus`, `extractedAt`, `extractionMethod`,
  `enrichmentGas*`, `favicon`, `metadataType`, `platform`, `keywords` —
  `apps/data-api/schema.graphql:216-293`), the `HtmlMetadata`
  (`schema.graphql:296`) and `ImageMetadata` (`schema.graphql:349`)
  entities, the `TargetEnriched` wiring in `templates/subgraph.yaml.mustache`,
  and the disabled `handleTagSwap` remnant.
- CLI: the enrich command and `requestEnrichTarget` plumbing
  (`packages/ets-cli/src/commands/targets.ts:396-400`), enrich addresses,
  and enriched read-model fields.
- Tagscan: enrichment queries and processor wallet surfaces
  (`apps/explorer/lib/subgraph.ts`, `lib/status.ts`,
  `pages/api/internal/wallets.ts`).
- Scope note: the Channel API database's own `schemaVersion` column is the
  service's versioning, unrelated to enrichment, and is exempt (matrix
  §2.3).

### 13.4 Explicitly out of this contract

- Everything on the matrix §6 retained-history allowlist (including
  `docs/archive/**`, root `CHANGELOG.md`, `AUDIT.md`, `MIGRATION.md`).
- `packages/contracts/ignition/deployments/chain-84532/**` — deployed-artifact
  record; its fate is `.15`'s decision (matrix §4).
- Documentation and canon reconciliation beyond the symbol lists — owned by
  `.14` (including replacing
  `docs/architecture/sequences/03-target-enrichment.md`).

---

## 14. Threat model

Trust boundaries: (1) anyone can produce observations through permissionless
write paths; (2) channels are permissioned contracts but their `ASSERTED`
claims are unproven; (3) indexers and UIs consume hostile bytes; (4) there is
no privileged offchain writer at all — the strongest structural guarantee of
this design is that the processor key, the highest-value target of the old
pipeline, no longer exists. Privileged **onchain** admin keys remain —
platform `CHANNEL_ADMIN_ROLE` and channel-beacon ownership — and they bound
what provenance can guarantee (§5.4, §14.2).

### 14.1 Spoofed or poisoned observations

**Threat.** A producer publishes false, misleading, or malicious metadata
(wrong title, phishing image URI, fake `publishedAt`, fabricated
`contentDigest`) for any target, including targets they do not control.

**Defense.** None at the truth level, by design: the protocol records *who
asserted what, with what identity evidence* and makes that provenance
inseparable from the data (§6). Consumers select via provenance (§11.3) and
MUST NOT launder an observation into canonical truth. Target identity is
unaffected: the URI, not metadata, remains canonical.

**Residual.** False assertions by honestly-attributed producers are
accepted and permanent. Mitigation is consumer-side policy (ranking,
allowlists, reputation), explicitly outside the protocol.

### 14.2 Provenance forgery

**Threat.** Attributing an observation to a tagger who never made it, or
laundering a weak claim as a strong one.

**Defense.** `SELF` requires an EIP-712 signature by the tagger over the
exact request whose `inputsHash` covers the exact bytes (§4.1);
`IMPLICIT_SELF` requires the tagger as `msg.sender`; `DELEGATED` requires a
verified tagger-signed delegation; `ASSERTED` is honestly labeled as the
weakest rank and can never be upgraded by claim — the channel resolves the
mode and rejects mismatched claims (`ETSChannel._resolveAttributionMode`).
The event carries the resolved mode only (§6). The emitting function is
callable only by ETS Core (§5.1), and §5.4 requires the post-cutover tagging
gate to admit only registered, unpaused channel contracts, so no
unprivileged third party can emit forged provenance.

**Residual.** Three paths remain, all privileged or attributable:

- A malicious or compromised *channel* can emit arbitrary `ASSERTED`
  observations under its own address. The channel address in the event makes
  this attributable and filterable; it cannot mint `SELF`-rank evidence
  without the tagger's key.
- At base — until §5.4 lands — any `CHANNEL_ADMIN_ROLE` holder, including
  the platform key, can call ETS Core directly with arbitrary `_tagger` and
  `_attributionMode` and forge `SELF`-rank provenance onchain (§5.4).
- Even after §5.4, the factory's channels are beacon proxies
  (`ETSChannelFactory.sol:31,125`): the beacon owner — today the platform
  key (`rotate-keys.ts:27`) — can swap the shared implementation for one
  that skips signature resolution, and admin keys can register a hostile
  channel contract.
- The emitter itself is admin-configured: `ETSTarget.setETSCore` lets an
  admin key repoint the sole permitted `TargetDataObserved` caller (§5.1) to
  any contract. That remains an admin-trust assumption; the subgraph indexes
  every change as immutable `ETSTargetCoreChange` history, so an emitter swap
  is visible to consumers.

Attribution above `ASSERTED` is therefore a cryptographic guarantee against
third parties, **conditional on honest platform admin and beacon keys** — a
trust assumption, not an impossibility. Abuse of those keys is detectable
after the fact (every observation names its channel and transaction) but is
not preventable by the protocol.

### 14.3 Replay

**Threat.** Re-submitting a captured signed request to duplicate
observations, drain channel-sponsored fees, or replay across chains or
channels.

**Defense.** The EIP-712 domain and message bind `chainId`,
`verifyingContract`/`channel`, and `deadline`; the policy plugin consumes
each request hash once (`validateAndConsume`, surfacing
`SIGNATURE_REPLAYED`); direct submissions are protected by the wallet's
account nonce.

**Residual.** A producer re-*signing* identical content is a new request and
a new observation — intended behavior (§5.2), costing fresh fees and gas.
Observation identity by log coordinates means even byte-identical payloads
never collide.

### 14.4 Griefing via oversized or malformed target data

**Threat.** Oversized payloads inflating gas/calldata for batches; garbage
bytes, truncated JSON, duplicate-key JSON smuggling (parsers disagreeing on
which value wins), or pathological nesting aimed at crashing indexers;
spamming worthless observations.

**Defense.** Hard caps revert in ETS Core before any emission (§9, §10).
The contract never parses, so no byte sequence can wedge consensus.
Indexers bound work to ≤ 2,048 bytes per observation, run the byte-level
duplicate-member check before ordinary parsing, and quarantine failures as
`malformed` without dropping provenance (§11.2). Spam costs real fees and
gas per input: every observation pays `targetDataFee` in ETS Core whatever
the action's effect on the record (§8), so a no-op APPEND, a no-op REPLACE,
or any REMOVE carrying data is not free, and a channel's onchain spend cap
bounds observations as well as tags. Ten inputs per transaction bounds the
amplification.

**Residual.** Economically funded spam within the caps is possible;
consumers filter by provenance. Validator cost is linear and small by
construction.

### 14.5 Rendering and content attacks

**Threat.** Stored XSS via `title`/`description`, tracking or exploit
payloads behind `image`, homograph/Unicode spoofing (no normalization is
performed), `semanticType` or extension URIs used as lures.

**Defense.** §11.4: escape everything, render no markup, auto-fetch
nothing, load external images only behind an explicit policy. Extension
dereferencing is never required (ADR-002). No-normalization is a signing
invariant; display layers MAY apply their own confusable warnings.

**Residual.** A UI that violates §11.4 is exploitable; `.10`/`.13` verify
Tagscan against hostile fixtures.

### 14.6 Privacy and permanence

**Threat.** Producers publish secrets, personal data, or private URLs into
permanent public calldata and logs.

**Defense.** Client-side only: shared tooling MUST warn (§11.4); nothing
onchain can redact. Deletion is impossible by design — this is stated
plainly rather than mitigated.

### 14.7 Explicit non-defenses

The design does **not** defend against: false-but-well-formed assertions
(14.1); observation conflict (a feature); semantic-duplicate hashes
(intentional, §4.2); dead or hijacked target URIs after observation;
availability of anything referenced by `image`, `semanticType`, or
extension URIs; or market-level spam beyond fee economics.

---

## 15. Sequence diagrams

Mermaid sources inline, following the conventions of
`docs/architecture/sequences/` (participant naming per its README;
`autonumber` style per `channel-api-sponsored.mmd`).

### 15.1 Direct agent SELF path (all ETS HTTP services offline)

The release-critical autonomy proof (`ets-ount.16`): the only infrastructure
touched is a public RPC node and The Graph's indexer.

```mermaid
sequenceDiagram
    autonumber

    actor Agent as Agent Wallet (tagger)
    participant RPC as Base RPC Node
    participant Channel as ETSChannel
    participant Policy as ChannelApiPolicyPlugin
    participant ETS as ETS Core
    participant ETSToken as ETSToken
    participant ETSTarget as ETSTarget
    participant Graph as The Graph

    Note over Agent: Channel API, Core Processor, and every other<br/>ETS HTTP service are OFFLINE.

    Agent->>Agent: Compose v0 metadata JSON (compact bytes)
    Agent->>Agent: Build inputs[] with targetDataVersion=1,<br/>targetData=exact bytes
    Agent->>Agent: inputsHash = keccak256(abi.encode(inputs))
    Agent->>Agent: Sign EIP-712 AuthorizedTagRequest<br/>(domain ETSChannel, binds inputsHash)
    Agent->>RPC: eth_sendRawTransaction<br/>applyTags(request, payload, auth)

    RPC->>Channel: applyTags(request, payload, auth)
    activate Channel
    Channel->>Channel: Validate version, channel, chainId, deadline
    Channel->>Channel: Recompute inputsHash over calldata payload<br/>revert InputsHashMismatch on drift
    Channel->>Channel: Recover signer == tagger<br/>resolve AttributionMode.SELF
    Channel->>Policy: validateAndConsume(requestHash, ...)
    Policy-->>Channel: authorized (request hash consumed once)

    loop For each tagging input
        Channel->>ETS: applyTagsWithRawInputAndMode(input, tagger, channel, SELF)
        activate ETS
        ETS->>ETS: Enforce envelope invariant + byte caps<br/>revert whole tx on violation
        ETS->>ETSToken: getOrCreateTagId(tagString, ...)
        ETSToken-->>ETS: tagIds
        ETS->>ETSTarget: getOrCreateTargetId(targetURI)<br/>+ observe target data (ETS-Core-only entry)
        activate ETSTarget
        ETSTarget-->>RPC: emit TargetCreated (only if new)
        ETSTarget-->>RPC: emit TargetDataObserved(targetId, tagger, channel,<br/>SELF, 1, keccak256(targetData), targetData)
        deactivate ETSTarget
        ETS-->>RPC: emit TaggingRecordCreated / Updated
        deactivate ETS
    end
    deactivate Channel

    Graph->>RPC: Poll new blocks and logs
    Graph->>Graph: Index immutable observation<br/>id = txHash-logIndex, full provenance
    Note over Graph: Observation searchable with zero<br/>ETS-operated offchain services.
```

### 15.2 Optional Channel API path (convenience, never custody of bytes)

```mermaid
sequenceDiagram
    autonumber

    actor Client as Client / Channel Backend
    participant Signer as Tagger or Authorized Signer
    participant API as Channel API (optional)
    participant Submitter as API Submitter Pool
    participant Channel as ETSChannel
    participant ETS as ETS Core
    participant ETSTarget as ETSTarget
    participant Graph as Subgraph / data-api

    Client->>Client: Compose metadata and build inputs[]<br/>targetDataVersion + targetData (exact bytes)
    Client->>API: POST /quote (request draft + payload)
    API-->>Client: QuoteResponse<br/>fees include targetDataFee per non-empty envelope

    Signer->>Client: Sign AuthorizedTagRequest over inputsHash<br/>target data bound BEFORE signing
    Client->>API: POST /tag (request + payload + auth)

    API->>API: Preflight policy and schema validation<br/>MUST NOT reserialize or rewrite targetData

    alt Preflight rejection
        API-->>Client: typed error<br/>no fallback, no payload repair
    else Authorized
        API->>Submitter: broadcast signed envelope unchanged
        Submitter->>Channel: applyTags(request, payload, auth)
        activate Channel
        Channel->>Channel: inputsHash check binds exact bytes<br/>resolve attribution mode from auth
        Channel->>ETS: dispatch each input with resolved mode
        activate ETS
        ETS->>ETSTarget: get/create target + observe target data
        ETSTarget-->>Graph: TargetDataObserved indexed<br/>(same event as direct path)
        deactivate ETS
        Channel-->>Submitter: txHash
        deactivate Channel
        API-->>Client: operation status<br/>submitted → confirmed → finalized
    end

    Note over API,Channel: The API is a relay and bookkeeper only.<br/>Identical bytes and events as the direct path.
```

---

## 16. References

- [ADR-002: Autonomous Target Metadata v0](./ADR-002-AUTONOMOUS-TARGET-METADATA.md)
- [ETS-OUNT Cutover Matrix](../plans/ETS-OUNT-CUTOVER-MATRIX.md)
- [ETS Protocol Constitution](./ETS-PROTOCOL-CONSTITUTION.md)
- [Sequence diagram conventions](./sequences/README.md)
- `packages/contracts/contracts/interfaces/IETS.sol` — raw input struct, `TaggingAction`, `AttributionMode`
- `packages/contracts/contracts/channels/ETSChannel.sol` — authorized request execution and attribution resolution
- `packages/channel-api-types/src/request.ts`, `src/canonicalize.ts`, `src/enums.ts` — wire schemas, hashing, attribution rank
- [RFC 2119](https://www.rfc-editor.org/rfc/rfc2119) / [RFC 8174](https://www.rfc-editor.org/rfc/rfc8174) — requirement keywords
- [EIP-712 — Typed structured data hashing and signing](https://eips.ethereum.org/EIPS/eip-712)
- [EIP-1153 — Transient storage opcodes](https://eips.ethereum.org/EIPS/eip-1153)
