<!-- last-reviewed: 2026-05-19 -->
# @ethereum-tag-service/channel-api-client

Framework-agnostic client helpers for the ETS Channel API.

This package layers transport and batching policy on top of `@ethereum-tag-service/channel-api-types`. The types package stays protocol-oriented (canonical hashing, EIP-712 typed data, schema). This package is where buffer windows, per-tagger queues, signing orchestration, and POST `/tag` transport live, per the [channel-api-types CLAUDE.md change rules](../channel-api-types/CLAUDE.md).

## What it gives you

- A per-tagger batching helper (`createTagBatcher`) that buffers single records over a time window or count threshold, then submits them as a single multi-record envelope.
- One `inputsHash`, one signed `AuthorizedTagRequest`, one POST `/channels/{channelRef}/tag` per batch.
- Per-tagger isolation: records from different taggers never end up in the same envelope. The protocol envelope is signed for a single tagger, so this is mandatory, not a stylistic choice.

## Why batching matters

The Channel API supports a multi-record envelope: `TagExecutionPayload.inputs[]` lets a single signed `AuthorizedTagRequest` cover multiple records, sharing one `requestHash` and one operation record. Callers that drive bursts of tagging (Farcaster sweeps, agentic workflows) get more useful work per submitter-nonce when they coalesce.

The submitter wallet is a throughput bottleneck per Channel API process (see `apps/channel-api/SPEC.md`). Coalescing N single-record requests from one tagger into one multi-record envelope reduces nonce pressure proportionally.

## Usage

```ts
import { createTagBatcher } from "@ethereum-tag-service/channel-api-client";

const batcher = createTagBatcher({
  channelApiUrl: "http://localhost:3010",
  channelRef: "ETSChannel",
  channelAddress: "0x...",
  chainId: 84532,
  attributionModeClaim: 0,           // 0 asserted | 1 delegated | 2 self | 3 implicit-self
  maxTotalFeeWei: "100000000000000000",
  getPolicyRevision: async () => "1",
  signRequest: async (typedData) => walletClient.signTypedData(typedData),
  fetch: globalThis.fetch,
  windowMs: 250,
  maxRecordsPerBatch: 10,
});

// Each add() returns a promise that resolves with the TagResponse for
// the batch the record ended up in. Every input carries the target-data
// envelope: version 0 + "0x" means "this input makes no observation";
// version 1 carries the exact ETS Target Metadata v0 JSON bytes as hex.
// Payloads are public and permanent — never include secrets or personal data.
const response = await batcher.add("0xtagger...", {
  targetURI: "https://example.com/post/1",
  tagStrings: ["#example"],
  recordType: "discovery",
  targetDataVersion: 0,
  targetData: "0x",
});

// Envelope invariants, the consensus caps (2,048 bytes/input, 16,384
// bytes and 10 inputs per transaction), and — for version 1 — full Target
// Metadata v0 validation are enforced before signing: an invalid record
// rejects with TargetDataViolationError and never reaches a batch, and
// records that would overflow the aggregate byte cap split into a new
// envelope deterministically. Versions 2 and above are opaque and accepted.

await batcher.close(); // flush + stop accepting new records
```

## Framework-agnostic by design

Both Node-side (Bun, server, app adapters such as Tagcaster at github.com/ethereum-tag-service/tagcaster) and browser-side (Next.js Edge + Node, future SDKs) callers can use this package. It depends only on `@ethereum-tag-service/channel-api-types` and Node/web-platform globals (`fetch`, `crypto.randomUUID`, `setTimeout`). Signing is injected — pass a callback that hands the typed data to whichever wallet the caller already owns.

## Not in scope

- Server-side multi-tagger bundling (the API can only verify a single tagger per envelope; cross-tagger bundling is a separate protocol question).
- Onchain submission, RPC management, gas estimation. The Channel API handles all of that; this client only POSTs to `/tag`.
- Multi-signer / signer-pool orchestration. Pass whatever signer you have via `signRequest`.
