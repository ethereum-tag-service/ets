# ADR-002: Autonomous Target Metadata v0

| Field | Value |
|---|---|
| Status | **Accepted** |
| Date | 2026-10-23 |
| Decision | Versioned, bounded JSON observations in the tagging transaction |
| Epic | `ets-ount` |
| Decision bead | `ets-ount.2` |
| Implementation status | Planned; not yet deployed |

## Context

ETS currently creates a Target from its URI and later relies on a privileged event processor to fetch and publish
metadata. That makes useful target discovery depend on an ETS-operated listener, queue, database, network fetcher,
processor key, and second transaction.

The autonomous target-data epic removes that pipeline. Target metadata will instead be supplied with the tagging
input, bound before authorization, and emitted as an immutable observation by the same transaction that tags the
target. Observations are assertions by their attributed producer, not canonical truth about the Target. Conflicting
observations may coexist.

This ADR selects the smallest useful metadata standard for the Base Sepolia POC. Farcaster-specific fields and
Tagcaster throughput are explicitly outside the decision.

## Decision criteria

A v0 core field must:

1. be useful across web, agent, content-addressed, and application-defined targets;
2. materially improve display, search, classification, or verification;
3. describe a reasonably stable observation rather than a volatile metric;
4. have precise, bounded, safely renderable semantics;
5. not duplicate the target URI, ETS tags, or onchain provenance;
6. map cleanly to existing vocabularies without making one vocabulary authoritative; and
7. justify its calldata and indexing cost.

## Options considered

| Option | Strengths | Costs | Decision |
|---|---|---|---|
| Typed ABI fields | Easy contract access and strict ABI typing | Every field change is an ABI change; poor extension story; strings remain expensive | Rejected |
| Versioned opaque bytes only | Small contract surface; highly flexible | No common searchable projection or interoperable client shape | Rejected alone |
| Full standards/JSON-LD profile | Rich vocabulary reuse | Context processing, remote-resolution risk, larger payloads, and unnecessary semantic-web machinery | Rejected |
| **Hybrid: versioned bytes with a small JSON core and namespaced extensions** | Stable search fields, exact signature binding, flexible extensions, no registry or processor | Clients and indexers must validate known versions; contract cannot validate field semantics | **Accepted** |

The hybrid is deliberately asymmetric: the contract enforces only invariants it can enforce cheaply, while shared
clients and indexers understand the v0 JSON profile.

## Envelope and transaction binding

Each tagging input will carry the conceptual fields below; the protocol-spec bead will freeze the exact Solidity
names and event signature.

```solidity
uint16 targetDataVersion;
bytes targetData;
```

- `targetDataVersion == 0` is reserved for no observation and is valid if and only if `targetData.length == 0`.
  The contract rejects empty bytes with any other version and non-empty bytes with version `0`.
- `targetDataVersion == 1` identifies the ETS Target Metadata **v0 schema** and requires non-empty `targetData`.
  Schema names and wire version numbers are distinct: v0 is the first live schema, with wire marker `1`.
- Version `1` bytes are UTF-8 JSON. They are carried and emitted raw, not replaced by a hash or storage URI.
  Other nonzero versions with non-empty bytes remain opaque to v0 consumers.
- The complete input, including version and exact bytes, is included in every payload hash and signed request.
- The observation event also exposes `keccak256(targetData)` for convenient integrity checks.
- A non-empty observation is emitted for each input even when the Target already exists. Metadata does not mutate a
  canonical Target projection.

The protocol signs and hashes the **exact bytes supplied**. Canonical JSON is not a consensus requirement. A client
must never parse and reserialize a payload between signing and submission. The shared helper will produce compact,
stable-key-order JSON for reproducible fixtures, but other valid whitespace and key ordering remain valid and yield
different hashes. Unicode normalization is not performed.

This choice avoids putting a JSON canonicalization implementation in Solidity or making signature validity depend on
two runtimes producing identical normalized output.

## Metadata v0 object

All fields are optional. A non-empty v0 payload must contain at least one core field or one extension. `null`, empty
strings, duplicate keys, unknown top-level keys, and invalid UTF-8 are invalid v0, although the contract deliberately
does not parse them. Validators and indexers must detect duplicate member names in **every JSON object** from the
original UTF-8 bytes with a duplicate-aware streaming parser or tokenizer, before materializing ordinary JSON objects.
Compare decoded member names within each object, so escaped equivalents such as `"title"` and `"\u0074itle"` also
count as duplicates. A standard object parser alone can discard duplicate keys and cannot enforce this rule.

| Field | v0 value and limit | Meaning |
|---|---|---|
| `title` | Plain-text string, 256 UTF-8 bytes | Human-readable name or headline |
| `description` | Plain-text string, 1,024 UTF-8 bytes | Short human-readable summary |
| `image` | Absolute URI string, 512 UTF-8 bytes | Representative image; never executable content |
| `contentType` | Lowercase `type/subtype`, 127 ASCII bytes, no parameters | Media type of the observed representation |
| `semanticType` | Absolute vocabulary URI string, 512 UTF-8 bytes | Semantic class, such as `https://schema.org/Article` |
| `publishedAt` | `YYYY-MM-DDTHH:mm:ssZ` | Asserted publication time in UTC, to whole-second precision |
| `language` | Lowercase, well-formed BCP 47 tag, 64 ASCII bytes | Primary language of the observed representation |
| `contentDigest` | Base58btc multibase SHA-256 multihash, 128 ASCII bytes | Digest of the exact observed target-representation bytes |
| `extensions` | Object keyed by absolute URI; values are JSON objects | Application or vocabulary-specific assertions |

`contentDigest` is about the target representation, not the metadata JSON. For HTTP targets it covers the selected
representation data described by RFC 9530, not transfer framing. For another scheme it covers the exact byte sequence
resolved and inspected by the producer. A producer must omit the field when it cannot state which bytes it hashed.

All values are assertions by the observation producer. `publishedAt`, `semanticType`, and even `contentDigest` do not
become protocol-verified facts merely because they are onchain.

### Standards mapping

The core reuses familiar meanings without requiring JSON-LD processing or remote context retrieval.

| ETS v0 | Schema.org | Open Graph | ActivityStreams 2.0 |
|---|---|---|---|
| `title` | `name` / `headline` | `og:title` | `name` |
| `description` | `description` | `og:description` | `summary` |
| `image` | `image` | `og:image` | `image` |
| `contentType` | `encodingFormat` | — | `mediaType` |
| `semanticType` | absolute `@type` URI | `og:type` when mappable | absolute `type` URI |
| `publishedAt` | `datePublished` | article publication time when applicable | `published` |
| `language` | `inLanguage` | locale when applicable | language-tagged content / `hreflang` |
| `contentDigest` | — | — | — |

Remote JSON-LD contexts are not part of v0. A consumer must be able to understand the core and preserve extensions
without performing a network request.

## Extension policy

Applications extend v0 under `extensions`, not with new top-level keys:

```json
{
  "extensions": {
    "https://agent.example/schemas/ets-capabilities/v1": {
      "capabilities": ["market-research", "summarization"]
    }
  }
}
```

- Each extension key is an absolute URI controlled by the vocabulary owner and should identify a versioned schema.
- ETS does not operate an extension-name registry and does not approve extension vocabularies.
- Dereferencing the URI is optional and must never be required to index or preserve the observation.
- Unknown extensions are preserved raw and ignored by consumers that do not understand them.
- Extension data receives no automatic trust from its namespace or from inclusion onchain.
- Extension authors should encode integers outside JavaScript's safe range as decimal strings.

Adding an extension does not require a core version change. A new target-data version is reserved for an incompatible
change to the envelope, core meanings, or encoding.

## Contract, client, and indexer boundaries

### Contract

The contract will enforce only:

- at most **10 tagging inputs** per transaction for the v0 POC;
- at most **2,048 target-data bytes per input**;
- at most **16,384 target-data bytes per transaction**;
- the `targetDataVersion == 0` if-and-only-if empty-payload invariant; and
- exact inclusion of version and bytes in authorization hashes.

The contract will not parse JSON, validate URIs or media types, verify target content, resolve extension schemas, or
decide which observation is best.

### Shared clients

The shared schema package will validate known v0 fields and limits, reject unsafe or structurally ambiguous JSON
including duplicate keys using the byte-level check above, and provide stable compact encoding. Low-level callers may
still submit any bounded bytes; their observation remains an attributed assertion and may be marked invalid by consumers.

### Indexers and applications

Indexers will retain raw bytes, version, payload hash, transaction/log coordinates, tagger, channel, attribution mode,
and block time for every non-empty observation.

- Valid v0 (version `1`): project the eight core fields for filtering and search, and preserve extensions.
- Malformed v0 (version `1`): retain raw bytes and provenance, mark malformed, and do not populate the searchable
  projection; perform the duplicate-key check before ordinary JSON parsing.
- Unknown nonzero version (version `2` or higher): retain raw bytes and provenance, mark unknown, and do not attempt
  v0 parsing.
- Conflicts: retain every observation. A consumer-selected observation is a derived view, never Target truth.

UIs must escape text, must not render supplied markup, and must not automatically execute or fetch untrusted URIs.
External images should require an explicit safe-loading policy. Payloads are public and permanent; clients must warn
against secrets, credentials, private URLs, or personal data.

## Examples and required fixtures

The JSON below is formatted for readability. The helper emits compact bytes before signing.

### Generic web target

```json
{
  "contentDigest": "zQmQ6nLJvn3V8zWiMQaK8edUz5F6u5RUziytwr5ZZe8yXke",
  "contentType": "text/html",
  "description": "A protocol for attributable, onchain tagging.",
  "image": "ipfs://bafybeigdyrztx/example.png",
  "language": "en",
  "publishedAt": "2026-10-23T05:30:00Z",
  "semanticType": "https://schema.org/Article",
  "title": "Ethereum Tag Service"
}
```

### A2A agent target

```json
{
  "contentDigest": "zQmbvDq11QZAJfa3JMsTp92LNgHXr1jexaUNd69YiCVjmXG",
  "contentType": "application/json",
  "description": "An agent that researches markets and returns cited summaries.",
  "extensions": {
    "https://agent.example/schemas/ets-capabilities/v1": {
      "capabilities": ["market-research", "summarization"],
      "operator": "did:web:agent.example"
    }
  },
  "semanticType": "https://schema.org/SoftwareApplication",
  "title": "Market Research Agent"
}
```

The shared implementation must encode parity fixtures for:

| Fixture | Expected result |
|---|---|
| Empty bytes, version `0` | No observation |
| Empty bytes, version `1`; non-empty bytes, version `0` | Contract rejects both |
| Valid generic web v0, version `1` | Accepted, all core fields projected |
| Valid A2A v0 with unknown extension, version `1` | Core projected; extension preserved and otherwise ignored |
| Unicode title `東京 🛰️` and description `café`, version `1` | UTF-8 preserved exactly; no normalization |
| Truncated JSON byte `0x7b`, version `1` | Contract accepts if bounded; indexer marks malformed |
| Duplicate core key or decoded-equivalent escaped key, version `1` | Byte-level check rejects in shared validator; indexer marks malformed |
| Duplicate key inside an extension object, version `1` | Byte-level check rejects in shared validator; indexer marks malformed |
| 2,049-byte payload, version `1` | Contract rejects before emission |
| Aggregate payload of 16,385 bytes, version `1` | Contract rejects the transaction |
| Bounded payload with unknown version `2` | Contract emits raw observation; indexer marks unknown version |

## Current-path baseline and provisional budgets

Measured on 2026-10-23 against the current local Hardhat contracts before metadata was added. Each input created a new
Target, Tag, and Tagging Record with one tag. The same agent signed and submitted a `SELF` request; the channel funded
protocol fees. Signature byte composition can cause negligible run-to-run variation.

| Fresh records | Transaction calldata | Gas used | Average gas / record |
|---:|---:|---:|---:|
| 1 | 1,284 bytes | 784,647 | 784,647 |
| 5 | 2,820 bytes | 2,910,533 | 582,106 |
| 10 | 5,060 bytes | 5,864,594 | 586,459 |

The v0 implementation uses these provisional engineering budgets:

- typical metadata payload: **at most 512 bytes per observation**;
- hard metadata caps: **2 KiB per observation** and **16 KiB per transaction**;
- official POC batching cap: **10 observations per transaction**;
- 10-record typical fixture: **at most 7.0 million gas**;
- largest legal metadata fixture: **at most 8.0 million gas** and **24 KiB calldata**; and
- incremental metadata cost target: **at most 75,000 gas per 2 KiB observation**, measured against an otherwise
  identical no-metadata fixture with `targetDataFee = 0` (emission and byte cost only); and
- target-data fee-collection overhead (added by `ets-yxy3`): **at most 25,000 gas per fee-paying input**, measured
  as the gas of a matrix cell with the deployed `targetDataFee` on minus the same cell with it set to 0. The 7.0
  million and 8.0 million gas budgets must also hold with the fee on.

**Revision for `ets-yxy3` (2026-11-25).** `ets-yxy3` makes every observation pay a flat `targetDataFee` in ETS
Core, whatever the action does to the record. A no-op APPEND (the `existing-record` matrix state) used to pay no
protocol fee, so it skipped the fee path entirely; now each such input runs all of it: the channel's value call to
ETS Core, the treasury lookup, the accrual write, the `TargetDataFeeAccrued` log, and a non-zero policy spend
update. With the fee on, that cost lands inside the old "per 2 KiB" delta and pushed it to 86,810 / 76,298 /
75,652 gas (1 / 5 / 10 records). Raising the 75,000 limit would hide two different costs in one number. So
the byte budget stays at 75,000 and is measured with the fee off, and the fee path gets its own gate. The
matrix in `packages/contracts/test/TargetDataObservations.test.ts` measures both and asserts every budget.
Hardhat measurements (per-2 KiB increment and fee overhead per input, 1 / 5 / 10 records; "before" is the
`ets-ount.13` verification run, and "fee off" also includes unrelated contract changes merged since):

| State | Per-2 KiB increment, before | Per-2 KiB increment, after, fee off | Fee overhead per input, after, fee on |
|---|---|---|---|
| fresh | 46,841 / 64,205 / 62,861 | 49,316 / 64,317 / 63,587 | 4,116 / 2,208 / 2,205 |
| existing target + tag | 63,941 / 62,678 / 62,863 | 66,428 / 63,554 / 63,587 | 2,208 / 2,208 / 2,204 |
| existing record (no-op APPEND) | 63,974 / 62,744 / 62,966 | 66,450 / 63,620 / 63,690 | 20,360 / 12,678 / 11,962 |

With the fee on, the worst 10-record typical fixture uses 5,668,961 gas (budget 7.0 million), and the worst
largest legal fixture uses 5,963,968 gas and 22,084 bytes of calldata (budgets 8.0 million and 24 KiB). The
overhead is highest for a single input because its storage accesses are cold. The fresh and existing-target
states already paid the tagging fee, so they add only the log and the fee read.

The byte and record caps are protocol limits. Gas and calldata figures are regression gates, not consensus rules.
`ets-ount.4` must measure the implemented 1/5/10-record matrix with empty, typical, and maximum-size observations. If
the implementation misses these budgets, revise this ADR with measurements rather than silently increasing limits.

## Consequences

- Target discovery becomes immediately useful without an ETS-operated enrichment processor.
- Every observation is attributable and tamper-evident because its exact bytes are bound to the tagging request.
- The Graph and Tagscan can search a stable core while specialized applications remain free to extend it.
- The contract stays small and does not become a JSON parser or metadata authority.
- Semantically identical JSON can have different byte hashes; this is intentional because the hash identifies the
  submitted observation, not a canonical semantic document.
- Malicious, false, conflicting, or privacy-sensitive assertions remain possible and must be handled as untrusted
  public data.

## References

- [RFC 3986 — Uniform Resource Identifier](https://www.rfc-editor.org/rfc/rfc3986)
- [RFC 3339 — Date and Time on the Internet](https://www.rfc-editor.org/rfc/rfc3339)
- [RFC 5646 / BCP 47 — Tags for Identifying Languages](https://www.rfc-editor.org/rfc/rfc5646)
- [RFC 6838 — Media Type Specifications and Registration Procedures](https://www.rfc-editor.org/rfc/rfc6838)
- [RFC 9530 — Digest Fields](https://www.rfc-editor.org/rfc/rfc9530)
- [Multihash — self-describing hashes](https://multiformats.io/multihash/)
- [Schema.org](https://schema.org/)
- [Open Graph protocol](https://ogp.me/)
- [ActivityStreams 2.0 Vocabulary](https://www.w3.org/TR/activitystreams-vocabulary/)
