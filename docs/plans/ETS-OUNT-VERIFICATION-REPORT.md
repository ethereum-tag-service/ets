<!-- last-verified: 2026-11-24 -->
# ETS-OUNT Verification Report — Confidence Gate for the Breaking Cutover

Bead `ets-ount.13`. Base: `origin/main` at `3b36e182` (implementation beads
`.4`–`.12` merged). Normative inputs:
[spec](../architecture/AUTONOMOUS-TARGET-DATA-SPEC.md),
[ADR-002](../architecture/ADR-002-AUTONOMOUS-TARGET-METADATA.md),
[cutover matrix](./ETS-OUNT-CUTOVER-MATRIX.md). Local Anvil fork of Base
Sepolia only; nothing was deployed to a live network. Tagcaster runtime
validation is excluded by the bead.

## 1. Verdict

| Acceptance criterion | Result |
|---|---|
| Test coverage of the named cases | Covered. 7 gaps found; 6 filled with tests, 1 was a product defect, fixed in-bead with tests (§2.2) |
| Processor-absent local and Base Sepolia fork test, data queryable from the graph | Pass (§4) |
| Direct agent SELF request with every ETS HTTP service stopped | Pass (§4.2) |
| Per-record and batch gas/calldata ceilings, 1/5/10 × empty/typical/max | Pass on Hardhat and on the fork (§3) |
| Indexing catch-up and query behavior within documented POC budgets | No budget is documented; measured values recorded as the baseline (§5) |
| Contract, Channel API, shared client, CLI, subgraph, Tagscan, t4.ag, stack, root suites | Pass (§6) |
| Security review: no privileged derived-state writer, unsigned metadata field, external-fetch requirement, or compatibility fallback | No unsigned field, no external fetch, no fallback: pass. No privileged derived-state writer: holds for offchain and role-held writers; the spec §5.4 claim that bare `CHANNEL_ADMIN_ROLE` cannot satisfy the gate is not structural (§7.1, §7.5, `ets-rpg6`) |

The security criterion passes for the offchain and unsigned-data properties;
the onchain role-wiring gap that lets a `CHANNEL_ADMIN_ROLE` holder reach the
tagging gate is tracked as `ets-rpg6`.

The gate found one product defect: the shared Channel API client signed
invalid v0 metadata. The pilot ruled it in-bead; it is fixed in `15ce3ae4`
(§2.2). The independent security review's findings are listed in §7.5.

## 2. Coverage matrix

Abbreviations: **TDO** `packages/contracts/test/TargetDataObservations.test.ts`;
**HP** `packages/contracts/test/ChannelApiHashParity.test.ts`; **TD/MV0**
`packages/channel-api-types/test/{targetData,metadataV0}.test.mjs`; **TAG/QUOTE**
`apps/channel-api/src/services/{tag,quote}.test.ts`; **BATCH**
`packages/channel-api-client/test/batcher.test.mjs`; **CLI**
`packages/ets-cli/test/channelApi.test.ts`; **CLS/OBS**
`apps/data-api/tests/target/target-data-{classification,observation}.test.ts`;
**EXP** `apps/explorer/tests/observations.test.ts`. Rows marked **new** were
added by this bead.

### 2.1 Requirement to test map

| Requirement | Existing coverage | Gap and fill |
|---|---|---|
| Exact-byte tampering | TDO "invalidates the exact-request signature and quote when any target-data byte moves"; HP extended fixtures; TAG "rejects post-signature target-data mutation as a signature failure" | Service never proven to forward bytes unchanged. **New** TAG "relays bounded low-level target-data bytes to the quote and the submitted transaction unchanged" decodes the signed raw transaction and checks bytes and `inputsHash` |
| Unchanged IDs | TDO "keeps ids unchanged by metadata and keeps repeated observations distinct"; OBS "identical payloads are distinct observations" | None |
| Empty low-level input | TDO "emits nothing for a version-0 (empty) envelope" and both rejection-fixture tests; TD envelope tests; TAG/QUOTE pre-quote rejection; BATCH invalid envelope at add(); CLI flag resolution | None |
| Official-client policy | CLI "refuses to sign envelopes the contract would revert on" (v1 `0x7b` refused, v2 opaque accepted) | `channel-api-client` performed no v0 validation: **product defect, fixed** (§2.2). **New** BATCH "version-1 bytes that are not valid Target Metadata v0 are refused before signing" and "valid v0 and opaque version-2 bytes are batched, signed, and submitted unchanged" |
| Provenance and funding paths | IMPLICIT_SELF + direct and SELF + sponsored (TDO); ASSERTED and DELEGATED via a registered mock channel (TDO); indexer modes (OBS) | DELEGATED through ETSChannel and ROUTER funding never carried target data. **New**: `ETSChannelAuthorized.test.ts` "supports delegated writes …" now carries a v0 envelope and asserts a DELEGATED observation attributed to the tagger; `ChannelApiSettlementRouter.test.ts` atomic happy path now carries a v0 envelope and asserts the SELF observation. SELF + self-fund proven on the fork (§4) |
| Malformed, unknown, oversize | Contract caps (TDO 2,049 B, 16,385 B aggregate, >10 inputs, cross-execution accumulator); MV0 validator; CLS/OBS indexer classification | Malformed and unknown bytes never emitted onchain. **New** TDO "emits every bounded payload's exact bytes, whatever a consumer will classify it as" (all 10 classification fixtures + XSS-shaped) |
| Duplicate and conflicting observations | MV0 escaped and nested duplicate detection; CLS fixtures; OBS "conflicting observations for one target all coexist"; EXP selection policy | Covered. Fork run (§4.3) confirms all three duplicate fixtures index as MALFORMED on a real graph-node |
| Unicode | MV0 NFC/NFD preservation; CLS projection of `東京 🛰️` / `café`; HP unicode row | Not proven at service or UI layers. **New**: TAG relay test carries NFD bytes; **new** `apps/explorer/tests/observation-list-hostile.test.tsx` asserts exact NFD rendering; TDO raw-emission test; fork run indexes `東京 🛰️` exactly |
| XSS-shaped strings | MV0 executable-scheme rejection; CLS; EXP `safeImageUrl` and raw-payload neutralization | No rendered-component test. **New** `observation-list-hostile.test.tsx` mounts `ObservationList` with `<script>`, `onerror`, `javascript:` and `<svg onload>` values and asserts no element, handler, or executable link is created |
| Failed transactions | TDO reverts via `expectCustomError`; error-code mapping (TD, errors tests); TAG/QUOTE pre-flight rejections never quote | No test rolled back an observation that had already been emitted. On the ETSChannel path that cannot happen by construction: `_executeAuthorizedRequest` quotes and validates the whole payload before executing any input (`ETSChannel.sol:395`). ETS Core's per-input path validates per call, so **new** TDO "rolls back an observation already emitted when a later input in the same transaction reverts" batches two core calls in one transaction through the registered mock channel. Control: two valid calls emit 2 observations. Failure: valid call then a 2,049-byte call; the simulate reverts with exactly `TargetDataSizeExceeded`, and the mined transaction's receipt is `reverted` with 0 logs, no target, no record |
| Processor-absent graph indexing | OBS placeholder-from-logs test; no end-to-end test existed | **New** target-data step in `apps/data-api/tests/e2e/graph-node-smoke.ts` (§4) |
| Gas and calldata, fresh vs existing | TDO matrix measured fresh targets only and only logged the per-2 KiB increment | **New** TDO matrix: fresh, existing target+tag, and existing record; calldata recorded; every ADR budget asserted (§3) |

### 2.2 Product defects

| Defect | Found by | Resolution |
|---|---|---|
| Shared Channel API client signed invalid Target Metadata v0 | This gate (coverage audit + probe) | Fixed in-bead, `15ce3ae4` |

`createTagBatcher.add()` (`packages/channel-api-client/src/batcher.ts`)
validated only envelope and cap rules and never called
`validateTargetMetadataV0Bytes`, so version-1 bytes that are not valid v0 were
batched, signed, and submitted. ADR-002 §"Shared clients" requires the shared
client to reject them before signing; the CLI already did
(`packages/ets-cli/src/core/channelApi.ts:147`, called at `:565`). A probe
against the built package with a stub signer and stub fetch signed and
submitted all three of `0x7b`, `{"title":"a","title":"b"}`, and
`{"image":"javascript:alert(1)"}`: 3 signatures where 0 were expected.

Fix: for version 1, `add()` runs the shared validator and rejects with
`TargetDataViolationError` (`BAD_REQUEST`, message `Invalid Target Metadata
v0: <violation>`) as a Promise before the record enters a batch. Version 0 is
unchanged and versions 2 and above stay opaque. `add()` is the only path into
a batch (`submitBatch` consumes only queued records; the package exports
`add`, `flush`, and `close`), so the batch-level pre-signing guard needs no
second v0 check. After the fix the same probe produces 0 signatures. The
client's existing aggregate-cap test used version-1 `0x61…` filler, which is
not valid v0; it now uses the shared 2,048-byte `maxSizeTargetMetadataBytes`
fixture.

The Channel API service correctly forwards low-level bytes untouched (the spec
allows low-level callers to submit any bounded bytes); the defect was confined
to the official client.

## 3. Gas and calldata benchmark

Method: SELF requests signed by the tagger, 1/5/10 inputs, metadata empty,
typical (512 B v0 JSON), and maximum (2,048 B per input; the 10-record row
uses 8 × 2,048 B = 16,384 B, the largest legal transaction). Three target
states: **fresh** (new Target, Tag, Record per input, the ADR baseline shape),
**existing-target-tag** (Target and Tag exist, new Record), **existing-record**
(Target, Tag, and Record exist; the APPLY appends nothing new). Increment =
(max-metadata gas − empty gas) / observations.

### 3.1 Hardhat (in-process, `TDO` "measures fresh and existing target/tag states onchain …")

| State | Records | Metadata | Target-data B | Calldata B | Gas used | Gas / record |
|---|---:|---|---:|---:|---:|---:|
| fresh | 1 | empty | 0 | 1,380 | 749,735 | 749,735 |
| fresh | 1 | typical | 512 | 1,892 | 754,587 | 754,587 |
| fresh | 1 | max | 2,048 | 3,428 | 796,576 | 796,576 |
| fresh | 5 | empty | 0 | 3,300 | 2,813,760 | 562,752 |
| fresh | 5 | typical | 2,560 | 5,860 | 2,923,349 | 584,670 |
| fresh | 5 | max | 10,240 | 13,540 | 3,134,784 | 626,957 |
| fresh | 10 | empty | 0 | 5,700 | 5,433,722 | 543,372 |
| fresh | 10 | typical | 5,120 | 10,820 | 5,636,253 | 563,625 |
| fresh | 10 | largest legal | 16,384 | 22,084 | 5,936,610 | 593,661 |
| existing-target-tag | 1 | empty | 0 | 1,380 | 460,335 | 460,335 |
| existing-target-tag | 1 | typical | 512 | 1,892 | 482,287 | 482,287 |
| existing-target-tag | 1 | max | 2,048 | 3,428 | 524,276 | 524,276 |
| existing-target-tag | 5 | empty | 0 | 3,300 | 1,501,552 | 300,310 |
| existing-target-tag | 5 | typical | 2,560 | 5,860 | 1,603,509 | 320,702 |
| existing-target-tag | 5 | max | 10,240 | 13,540 | 1,814,944 | 362,989 |
| existing-target-tag | 10 | empty | 0 | 5,700 | 2,806,830 | 280,683 |
| existing-target-tag | 10 | typical | 5,120 | 10,820 | 3,009,373 | 300,937 |
| existing-target-tag | 10 | largest legal | 16,384 | 22,084 | 3,309,730 | 330,973 |
| existing-record | 1 | empty | 0 | 1,380 | 330,298 | 330,298 |
| existing-record | 1 | typical | 512 | 1,892 | 352,270 | 352,270 |
| existing-record | 1 | max | 2,048 | 3,428 | 394,272 | 394,272 |
| existing-record | 5 | empty | 0 | 3,300 | 889,918 | 177,984 |
| existing-record | 5 | typical | 2,560 | 5,860 | 992,083 | 198,417 |
| existing-record | 5 | max | 10,240 | 13,540 | 1,203,636 | 240,727 |
| existing-record | 10 | empty | 0 | 5,700 | 1,593,545 | 159,355 |
| existing-record | 10 | typical | 5,120 | 10,820 | 1,796,559 | 179,656 |
| existing-record | 10 | largest legal | 16,384 | 22,084 | 2,097,273 | 209,727 |

Increment per 2 KiB observation (Hardhat): fresh 46,841 / 64,205 / 62,861;
existing-target-tag 63,941 / 62,678 / 62,863; existing-record 63,974 /
62,744 / 62,966 (1 / 5 / 10 records).

### 3.2 Base Sepolia fork (live graph-node run, §4.3)

Same matrix, submitted by a fresh agent wallet directly to ETSChannel with
self-funding. Fork gas is higher than Hardhat by 3–7% (forked chain state and
the deployed channel's plugin set); both are reported.

| State | 10-record typical gas | Largest-legal gas | Largest-legal calldata | Increment per 2 KiB (1 / 5 / 10) |
|---|---:|---:|---:|---|
| fresh | 6,177,541 | 6,477,627 | 22,404 B | 64,078 / 64,658 / 63,011 |
| existing-target-tag | 3,048,893 | 3,348,995 | 22,404 B | 64,075 / 62,817 / 63,010 |
| existing-record | 1,842,471 | 2,142,950 | 22,404 B | 64,095 / 62,887 / 63,114 |

Per-row fork gas, calldata, and transaction hashes are in §4.3.

### 3.3 Against the ADR-002 budgets

| Budget | Limit | Worst measured (Hardhat / fork) | Result |
|---|---:|---:|---|
| 10-record typical | ≤ 7,000,000 gas | 5,636,253 / 6,177,541 | Pass |
| Largest legal metadata | ≤ 8,000,000 gas | 5,936,610 / 6,477,627 | Pass |
| Largest legal calldata | ≤ 24,576 B | 22,084 / 22,404 | Pass |
| Incremental per 2 KiB observation | ≤ 75,000 gas | 64,205 / 64,658 | Pass |

The Hardhat assertions run in CI on every contracts test run.

### 3.4 Former enrichment path

The deleted path tagged in one transaction and wrote metadata in a second,
privileged `enrichTarget` transaction sent by the processor key. Its cost is
measured from the legacy Base Sepolia deployment rather than re-implemented:
every `TargetEnriched` log ever emitted by the legacy ETSTarget proxy
`0xF2af372b12c37c495837ca4C033970668F9d74F9` (blocks 39,579,881–63,116,240,
read-only RPC scan) — six transactions, all from processor wallet
`0x75596db6f0c8a73b4031fdb1797bbca4a7be098a`:

| Transaction | Block | Gas used | Calldata B | Payload B |
|---|---:|---:|---:|---:|
| `0x9b040975e58c31c69ad55a1352821749d696531ab85454362369ebd5508bb93c` | 39,581,083 | 59,309 | 708 | 497 |
| `0x12abc064772b10e61cef2410b3a90206e13fc0000b1c30b62125d12922b8c80c` | 39,581,084 | 55,399 | 548 | 340 |
| `0x73172df17e41445b348b84175f9ff2b93c0ace4714a5519128065c6c2320ef84` | 39,581,089 | 54,717 | 516 | 317 |
| `0x331ae3d19441db55732c116446543e2d97370fd6fb80df6e585162f07cf6e9eb` | 40,358,138 | 55,507 | 548 | 349 |
| `0xd910dc7b6270f2a0edd3205e05bc281b94b7e60efa823eed6ef6b99ee8204e96` | 40,358,141 | 57,610 | 644 | 423 |
| `0x000434cf812b2eefc9d871ae5527fb08d9881121290c7d1a9f9e1ffb406a727c` | 40,358,142 | 60,971 | 772 | 568 |

| Path | Transactions per target | Gas for 1 fresh record with ~512 B metadata | Privileged key | Offchain service |
|---|---:|---:|---|---|
| Former: ADR baseline tagging tx + mean enrichment tx | 2 | 784,647 + 57,252 = 841,899 | Processor (`EVENT_PROCESSOR_ROLE`) | Listener, queue, DB, HTTP fetcher |
| New: one SELF tagging tx | 1 | 754,587 (Hardhat) / 808,444 (fork) | None | None |

The former-path figure mixes a Hardhat baseline (2026-10-23) with live-chain
enrichment receipts; it is an order-of-magnitude comparison, not a like-for-like
measurement.

## 4. Processor-absent fork E2E and direct agent SELF proof

### 4.1 Environment

- Command: `GRAPH_POSTGRES_HOST_PORT=55432 with-secrets ets -- ./scripts/stack/stack-manager.sh start all --profile dev-full --fresh`
  (graph-node's Postgres moved off 5432, which the host's system Postgres
  holds; the compose file already supports this override). 615 s, exit 0;
  the Path A smoke passed inside it.
- Fresh Anvil fork of Base Sepolia at block 63,117,563, chain ID 84532; fresh
  contract deploy; ETSChannel `0x2a847d17a9b144f186775AFC3f73966310424629`;
  ChannelApiPolicyPlugin `0xAC23A4a7340cEe9e30E6B05023097B0FFEbCaAe9`;
  ETS Core `0x9200b9bf715892aD2761D7E932b29E6f0940b78b`; ETSTarget
  `0x0F49a17A4efaDb827D31F6E6C6c6B6c9C6c537BE`.
- No ETS Core Processor exists in the tree (deleted by `.12`).

### 4.2 Services stopped

Channel API and Tagcaster were stopped with `stack-manager.sh stop`, then
the two ETS Postgres containers (`ets-core-postgres`, `ets-tagcaster-postgres`)
were stopped so only the Anvil RPC and graph-node remained. Evidence captured
at 2026-11-24T18:47:14Z and 18:47:26Z:

- `stack-manager.sh status`: `channel-api ○ stopped`, `tagcaster-processor ○ stopped`.
- `pgrep -af 'apps/channel-api|apps/tagcaster-processor|ets-core-processor'`: none.
- HTTP probes: `:3001/healthz` (Channel API), `:9092/health` (Tagcaster),
  `:9091/metrics` (former processor) — no listener (curl `000`).
- `ss -ltn`: no listener on 3001, 9091, 9092, 5434, 5435.
- Running containers: `ets-anvil` (8545), `graph-node-graph-node-1`,
  `graph-node-ipfs-1`, `graph-node-postgres-1` (55432) only.

With that state, `ETS_E2E_START_STACK=0 with-secrets ets -- pnpm --filter
@ethereum-tag-service/data-api test:graph-node` passed in 47 s. Its new
target-data step generated a fresh agent wallet, funded it with
`anvil_setBalance`, and ran the shipped CLI path:

```bash
PRIVATE_KEY=<agent> node packages/ets-cli/dist/index.js --network anvilFork \
  tags apply "https://ets.xyz/e2e/target-data/1795546144234" "#e2eTargetData1795546144234" \
  --attribution self --self-fund --target-data '{"title":"ETS e2e observation 1795546144234"}'
```

| Field | Value |
|---|---|
| Transaction | `0x48d4a0a43b2276263af654d1ffc8ee657c38ee1e4cc9a38787a845074efa74f3` |
| From (agent, signer and submitter) | `0x6Cab751C4d9c5e709277DF8b1C2431C7805D999B` |
| To | ETSChannel `0x2a847d17a9b144f186775AFC3f73966310424629` |
| Block / status / gas / calldata | 63,117,944 / success / 827,134 / 1,476 B |
| Value (self-funded fee) | 100,000,000,000,000 wei |

Graph query `targetDataObservations(where: { transactionHash: $tx })` returned:

```json
{"id":"0x48d4a0a43b2276263af654d1ffc8ee657c38ee1e4cc9a38787a845074efa74f306000000",
 "tagger":"0x6cab751c4d9c5e709277df8b1c2431c7805d999b",
 "channel":"0x2a847d17a9b144f186775afc3f73966310424629",
 "attributionMode":"SELF","targetDataVersion":1,
 "targetDataHash":"0xcc6b0ed13955d3935efc5967c32fdaf4cecb4fac3186e59c204fca4f6c057425",
 "targetData":"0x7b227469746c65223a2245545320653265206f62736572766174696f6e2031373935353436313434323334227d",
 "classification":"VALID","title":"ETS e2e observation 1795546144234",
 "target":{"targetURI":"https://ets.xyz/e2e/target-data/1795546144234"}}
```

The smoke asserts exact bytes, tagger, SELF, version 1, VALID, target URI,
and the projected title.

### 4.3 Fixture matrix on the fork

A scripted run (same services-stopped state) had a second fresh agent wallet
`0xC7615121a24740539952030d325C142fBE3d1b28` submit the §3 matrix and every
classification fixture directly to ETSChannel. To admit 5- and 10-input
requests, the channel owner raised the reference channel's request-size limit
from 1 to 10 records (`setRequestSizeLimits`, fork only). All 27 matrix
transactions were read back from the graph with exact bytes and SELF
attribution. The benchmark script is session tooling and is not committed:
it signs with viem and the shared types, polls
`targetDataObservations(where: { transactionHash })` every 200 ms after each
receipt (or `_meta.block` for zero-observation rows), and the repeatable
committed equivalents are the TDO matrix (§3.1) and the graph-node smoke
(§4.2).

| State | Records | Metadata | Obs | Gas used | Calldata B | Time to queryable | Transaction |
|---|---:|---|---:|---:|---:|---:|---|
| fresh | 1 | empty | 0 | 786,347 | 1,412 | 11.1 s | `0x562d06217b4f097680027435bbf44a718b132774c37265a31570801c21a8c9d3` |
| fresh | 1 | typical | 1 | 808,444 | 1,924 | 11.0 s | `0x6849224ff33201a0fe5f5026aeca2cddadce02e6bf5162f2a0251b3da1b7a1ee` |
| fresh | 1 | max | 1 | 850,425 | 3,460 | 11.0 s | `0x6aba4c1398cf48af1cebdc8bfaba660a12595e78e55529f90c8661d23e1d1bab` |
| fresh | 5 | empty | 0 | 3,082,181 | 3,460 | 12.0 s | `0x88f616108b90e46f3629df208f90ddeb3980127c58d35710d2dae247718d2905` |
| fresh | 5 | typical | 5 | 3,192,205 | 6,020 | 11.2 s | `0xff22e9b1c4da84d61672b986655e1735bc93a25c87a1ca666fc16ab7d608e0fa` |
| fresh | 5 | max | 5 | 3,405,472 | 13,700 | 10.7 s | `0xc1a8bb5523e6146a3a11a8db79148b440f9382767b087634ed1f281687aba3f2` |
| fresh | 10 | empty | 0 | 5,973,539 | 6,020 | 12.5 s | `0x82461ad1d15f97c81385daed4110fde4b89f82b6dd0636fac21be22ba3098a75` |
| fresh | 10 | typical | 10 | 6,177,541 | 11,140 | 13.8 s | `0xf4e68c2ce64d111066f2fd309fa4e6617739941d09b0ab8cd3ac9682e118b332` |
| fresh | 10 | largest legal | 8 | 6,477,627 | 22,404 | 9.0 s | `0xd202bd8c8731c26dba00e8ec97b11710131a9f400855d7de3a9f71aef96af12c` |
| existing-target-tag | 1 | empty | 0 | 463,798 | 1,412 | 2.5 s | `0x8192f7226f62e1613d83b567967aea077dd2da59c3d9ba8fec87eba2fb049cdc` |
| existing-target-tag | 1 | typical | 1 | 485,891 | 1,924 | 7.0 s | `0xc5ea1b07c7bd7d76d0eaa3b38fc2afbefd559cbf8af1eb636728801171fa37b3` |
| existing-target-tag | 1 | max | 1 | 527,873 | 3,460 | 6.6 s | `0x23c6958131192376be390b8338636208df85f89a170fb71bce7a13415fef97a1` |
| existing-target-tag | 5 | empty | 0 | 1,520,648 | 3,460 | 8.9 s | `0xa3714aaaa1a207431bb571bd69f444358523b8c88a8d20412d2074581abdbf41` |
| existing-target-tag | 5 | typical | 5 | 1,623,332 | 6,020 | 6.6 s | `0xa66694d772d9bc7b197beaa9559c63280a8caa277cd4ab09d3ae262150293f23` |
| existing-target-tag | 5 | max | 5 | 1,834,735 | 13,700 | 7.2 s | `0x59791da65f0e1a982e2b511b77c9a4a24b705d947dbc7a930ca08d351804e462` |
| existing-target-tag | 10 | empty | 0 | 2,844,919 | 6,020 | 9.3 s | `0x7fd430899f50f7f93c859deba9ec91a84345404f9b7db9c23b2bf40409634e68` |
| existing-target-tag | 10 | typical | 10 | 3,048,893 | 11,140 | 7.3 s | `0x739acf19ff5be094c1221f8ddb6d217cfe5ab12676c349e7c120309f78e67aeb` |
| existing-target-tag | 10 | largest legal | 8 | 3,348,995 | 22,404 | 6.9 s | `0xca4b7a3f4442c04e1d6e906550282af2905b600fa8a9fd3ffb08c00ddea85cba` |
| existing-record | 1 | empty | 0 | 333,327 | 1,412 | 0.03 s | `0x8aae5b16c41629730a4bbe9c8e4c62e1e91e5503c07ec011655c53f1424aa569` |
| existing-record | 1 | typical | 1 | 355,449 | 1,924 | 6.6 s | `0x00517991f1dfe1a724ed6987b4d40a2f1966ed3d056847715fdbd9630c0d4217` |
| existing-record | 1 | max | 1 | 397,422 | 3,460 | 7.1 s | `0xeff43294c91d2f16de6de1d1148ad2717767cf7252159c79a5ec4cfd225d5c38` |
| existing-record | 5 | empty | 0 | 912,207 | 3,460 | 8.0 s | `0x0d2cf1f76f02ea98e97525843d5a4fe6fcb88ebc03887c62414cd71f790f8ef5` |
| existing-record | 5 | typical | 5 | 1,015,090 | 6,020 | 6.8 s | `0x687365116436ee2e62094e24fe35d355a7c32be8d69520245d5d096614655e1a` |
| existing-record | 5 | max | 5 | 1,226,644 | 13,700 | 6.7 s | `0x6a995d5d3c86cd82e957ec42c5e4284073e9232c49781aa9ea3b0610b70f127f` |
| existing-record | 10 | empty | 0 | 1,638,034 | 6,020 | 8.8 s | `0x2c94223402faa9dc9de2fae8b63ea69196decfcf740f39438c83f9dd62608e81` |
| existing-record | 10 | typical | 10 | 1,842,471 | 11,140 | 6.8 s | `0x50e63171fa1e40f8671a1b5b23a5e49a933fb718e4e0f57b7ce9c6921895a22d` |
| existing-record | 10 | largest legal | 8 | 2,142,950 | 22,404 | 8.1 s | `0x6db8326c2fc9365c429a15370b37185be3a77a5357f09aa44ed80464cdb80505` |

Classification on a real graph-node (exact bytes retained for every row):

| Fixture | Version | Expected | Indexed | Projected title |
|---|---:|---|---|---|
| valid-generic-web | 1 | VALID | VALID | Ethereum Tag Service |
| valid-a2a-unknown-extension | 1 | VALID | VALID | Market Research Agent |
| valid-unicode-preserved | 1 | VALID | VALID | 東京 🛰️ |
| truncated-json-0x7b | 1 | MALFORMED | MALFORMED | — |
| duplicate-core-key | 1 | MALFORMED | MALFORMED | — |
| escaped-duplicate-core-key | 1 | MALFORMED | MALFORMED | — |
| duplicate-key-inside-extension | 1 | MALFORMED | MALFORMED | — |
| unknown-version-2 | 2 | UNKNOWN | UNKNOWN | — |
| number-outside-f64-range | 1 | MALFORMED | MALFORMED | — |
| nesting-depth-over-128 | 1 | MALFORMED | MALFORMED | — |
| XSS-shaped (`javascript:` image) | 1 | MALFORMED | MALFORMED | — |

Transactions: `0x4c0162885423da72c690a17243d669c86dfe06575a57ebc65ee5c6877475088f`
(first six), `0x808a9c2da828e05ac96117a393c3df667d92c745d31ba234edd834bfd3342e7a`
(last five). `_meta.hasIndexingErrors` was `false` at the end, 2 blocks behind
the Anvil head.

## 5. Indexing catch-up and query latency

No indexing or query-latency budget is documented in ADR-002, the spec, the
cutover matrix, or `docs/product/canon/launch-truth.json`. The values below are
the measured baseline, not a budget.

- **Time to queryable** (receipt to observation visible in GraphQL), 27 matrix
  transactions: min 0.03 s, median 8.0 s, p95 12.0 s, max 13.8 s. The local
  graph-node compose sets `ETHEREUM_POLLING_INTERVAL: "15000"`
  (`apps/data-api/graph-node/docker-compose.yml`), which bounds this figure;
  processing itself is not the limit (write batches commit in 8–28 ms in
  the graph-node log). Payload size does not change the figure: 0, 512, and
  2,048 B rows fall in the same range.
- **Query latency** (warm, 30 samples each, local graph-node, ~100
  observations indexed):

| Query | p50 | p95 | max |
|---|---:|---:|---:|
| `targetDataObservations(where: { target })`, ordered by attribution rank, first 10 | 10.8 ms | 18.6 ms | 24.0 ms |
| `targetDataObservationSearch(text: "Typical")`, first 10 | 13.4 ms | 19.4 ms | 25.1 ms |
| `targets(first: 20)` with nested observations (first 10 each) | 15.1 ms | 37.3 ms | 43.1 ms |

## 6. Suite results

All runs on Node 22.23.5 in this worktree.

| Suite | Command | Result | Time |
|---|---|---|---:|
| Contracts | `pnpm --filter @ethereum-tag-service/contracts test` | 560 passing | 91 s |
| channel-api-types | `pnpm --filter @ethereum-tag-service/channel-api-types test` | 48/48 | 9 s |
| channel-api-client | `pnpm --filter @ethereum-tag-service/channel-api-client test`, `typecheck` (after the §2.2 fix) | 15/15, typecheck clean | 7 s / 5 s |
| Channel API typecheck | `pnpm --filter @ethereum-tag-service/channel-api typecheck` | Pass | 21 s |
| Channel API tests | same filter `test`, with `CHANNEL_API_TEST_POSTGRES_URL` on a dedicated Postgres 16 container (CI parity) | 133/133 | 15 s |
| ets-cli | `pnpm --filter @ethereum-tag-service/ets-cli test` | 29 passed, 2 skipped (`skipIf` live suites: `test/e2e/smoke.test.ts` write flows without `PRIVATE_KEY`, `test/compatibility.test.ts` without a live localhost) | 19 s |
| Data API codegen / build | `codegen`, `build` | Pass | 17 s / 65 s |
| Data API classification fixtures, result parser | `test:classification-fixtures`, `test:matchstick-results` | 1/1, 9/9 | 10 s / 1 s |
| Data API Matchstick | official Matchstick 0.6.0 `binary-linux-22` (sha256 `e11131536716f2a6daaa242beb7c3f89784017ba2a73128fcf80027296e80c85`), `-r`, per `apps/data-api/README.md`; `graph test` reports "Unsupported platform: Linux x64 26" on this host | 125/125, verified by `scripts/verify-matchstick-results.cjs` | 377 s |
| Data API graph-node e2e | `test:graph-node` against the fresh fork (§4.2) | Pass | 47 s |
| Tagscan | `pnpm --filter @ethereum-tag-service/explorer test` | 232/232 (33 files) | 16 s |
| t4.ag | `pnpm --filter t4ag build` (standalone), `test`; rerun after the §2.2 client fix | Build pass, 28/28 | 25 s / 3 s |
| Workspace build | `turbo run build` excluding data-api, site, examples, t4ag, tagcaster | 8/8 tasks | 134 s |
| Stack | `fresh-guard`, `path-a-fresh`, `service-failures` `.test.sh` | All pass | 2 s / 12 s / 8 s |
| Path A fresh stack | `stack-manager.sh start all --profile dev-full --fresh` | Pass, smoke included | 615 s |
| Root | `pnpm lint:repo` (sherif) | Pass (1 pre-existing warning: `apps/ets-observatory/package.json` missing) | 1 s |
| Root | `pnpm knip --production` (CI form) | Pass | 7 s |
| Root | `pnpm exec knip` (non-production) | 21 pre-existing findings, none in files changed here | 8 s |

Root `pnpm build` cannot pass on a clean checkout: `data-api` needs a generated
`subgraph.yaml` before `graph build`. CI never runs the root build; the
per-package builds above cover the same packages. Tagcaster was excluded.

## 7. Security review

### 7.1 No privileged derived-state writer

- Symbol sweeps from cutover matrix §1, re-run over the final tree with the §6
  allowlist excluded: `requestEnrichTarget|enrichTarget|EnrichTargetRequested|TargetEnriched`,
  `EVENT_PROCESSOR_ROLE|isEventProcessor|onlyEventProcessor`, `reportSwap|TagSwap`.
  No match in any contract, script, service, subgraph, or client source.
  Remaining matches are documentation owned by `.14`
  (`docs/architecture/ETS-ARCHITECTURE.md`, `METADATA-EXTRACTION.md`,
  `sequences/03-target-enrichment.md`, `docs/deployment/*`, `SPECS.md`,
  `packages/contracts/TECHNICAL-DEBT.md`) and Tagcaster
  (`apps/tagcaster-processor/src/{config,types}/index.ts`, deferred to
  `ets-ount.9`). `test/README.md` was rewritten here.
- Role inventory on the fresh fork: every `RoleGranted` on ETSAccessControls
  `0x26F4B4767e924DA5C799AFBC3745391E49634e9E` since the fork block:

| Role | Holder | Role admin |
|---|---|---|
| DEFAULT_ADMIN | deployer `0x79ad…c262`, platform `0xd088…f026` | DEFAULT_ADMIN |
| CHANNEL_ADMIN_ROLE | deployer, platform | DEFAULT_ADMIN |
| SMART_CONTRACT_ROLE | deployer | DEFAULT_ADMIN |
| CHANNEL_FACTORY_ROLE | ETSChannelFactory `0x9e4e…34b6` | **CHANNEL_ADMIN_ROLE** (`configure-ets.ts:341`) |
| CHANNEL_ROLE | ETSChannel and three seed/Tagcaster channels, all granted by the factory | **CHANNEL_FACTORY_ROLE** (`configure-ets.ts:347`) |

  Role admins are set only by `configure-ets.ts:341,347` (`setRoleAdmin`);
  the other three roles keep OpenZeppelin's default admin, DEFAULT_ADMIN. The
  chain CHANNEL_ADMIN → CHANNEL_FACTORY → CHANNEL_ROLE is the path behind
  review finding M1 below.

  Zero `RoleRevoked`. No `EVENT_PROCESSOR_ROLE` grant. `EVENT_PROCESSOR_ROLE()`,
  `enrichTarget(...)`, and `reportSwap(...)` revert on the deployed bytecode
  (no such selector).
- Observation emission: `ETSTarget.observeTargetData` is `onlyETSCore`
  (`packages/contracts/contracts/ETSTarget.sol:66-67,144`); `ETSTarget.ets()`
  returns ETS Core `0x9200…b78b` on the fork; TDO "rejects every caller of
  observeTargetData except ETS Core". The function emits and writes no storage
  (`ETSTarget.sol:146`).
- Write-path gate (spec §5.4): every ETS Core tagging entry point uses
  `onlyUnpausedChannel` (`ETS.sol:177,223,233,244,267,277,288,303,313,324,339,350,361`);
  a direct call from a bare `CHANNEL_ADMIN_ROLE` holder is rejected (TDO
  "rejects bare CHANNEL_ADMIN_ROLE callers on every tagging entry point").
  That rejection is per call, not structural (independent review M1,
  `ets-rpg6`): CHANNEL_ADMIN administers CHANNEL_FACTORY_ROLE
  (`configure-ets.ts:341`); `registerChannel` (`ETSAccessControls.sol:84-96`)
  accepts any address; and the gate trusts the registered contract's own
  `isPaused()` (`ETSAccessControls.sol:154`). A CHANNEL_ADMIN holder can
  therefore grant itself FACTORY, register a contract whose `isPaused()`
  returns false, and emit SELF-ranked observations for any tagger. It is
  inert on the fork and in the planned deployment because both CHANNEL_ADMIN
  holders also hold DEFAULT_ADMIN.
- Emitter address: `ETSTarget.setETSCore` (`ETSTarget.sol:107-111`,
  `onlyAdmin`, zero-address check only) lets an admin point the only
  permitted emitter at an EOA, which could then emit arbitrary observations
  (review L1, `ets-rpg6`). The change would not be visible in the graph: the
  subgraph's ETSTarget data source has no `ETSCoreSet` handler
  (`apps/data-api/templates/subgraph.yaml.mustache`; the only
  `handleETSCoreSet` is ETSToken's, a no-op at `src/mappings/ETSToken.ts:42`). M1 and L1 both fall within spec §14.2's
  admin-key trust assumption, which does not enumerate them.
- Indexer: observations are immutable entities; no handler writes a selected
  or canonical metadata value on `Target` (`apps/data-api/schema.graphql:214-339`).
- Finding (pre-existing, not target data): `ETS.batchSetTagUsageCounts`
  (`ETS.sol:412`, `onlyAdmin`, added in `5cd371f5`, ets-4te) lets a
  DEFAULT_ADMIN holder overwrite `tagAppliedInTaggingRecord`, a derived usage
  counter. No contract reads the counter; it emits `TagUsageCountsUpdated`.
  It is an onchain admin key, which spec §14 already lists as a trust
  assumption, not an offchain writer. Recorded for the pilot.

### 7.2 No unsigned metadata field

- `inputsHash` covers all five input fields, including `targetDataVersion`
  and `targetData`, for every input (spec §4.1); ETSChannel recomputes it over
  the calldata payload and reverts `InputsHashMismatch`
  (`ETSChannel.sol:451-452`). `inputsHash` is a field of the EIP-712
  `AuthorizedTagRequest` (`ETSChannel.sol:51`).
- Tests: TDO one-byte flip rejected on quote and write; HP Solidity/TypeScript
  parity; TAG post-signature mutation → `SIGNATURE_INVALID`; new TAG relay test
  proves the submitted raw transaction's payload hashes to the signed
  `inputsHash`.
- The event carries only the resolved attribution mode, tagger, and channel
  that ETS Core verified; observations carry no fields outside the signed
  envelope (spec §5.1).
- Precomputed-ID entry points carry no envelope, so they cannot introduce
  target data (spec §3.3); TDO "counts precomputed-ID entry points as
  version-0 inputs" covers their cap accounting.

### 7.3 No external-fetch requirement

- `handleTargetDataObserved` and its helpers (`apps/data-api/src/mappings/ETSTarget.ts`,
  `src/entities/Metadata.ts`, `ensureTargetFromLog` in `src/entities/Target.ts:57-72`)
  use no `ipfs.*`, no contract binding, and no `eth_call` (the only `try_`
  calls are `json.try_fromString` over the event bytes). Observation indexing
  is deterministic from logs.
- The E2E and the 11-fixture fork run indexed with no network access beyond
  the Anvil RPC; graph-node needs no external service.
- Tagscan renders image URIs as text and loads nothing automatically (new
  hostile render test; existing `safeImageUrl` tests).
- Extension URIs are never dereferenced (ADR-002; no code path dereferences them).

### 7.4 No compatibility fallback

- The legacy 3-field payload encoding is deleted from shared types
  (`packages/channel-api-types/src/canonicalize.ts:21`, `hashFixtures.ts:17-18`);
  the only remaining copy is an analytic baseline inside a budget test.
- Channel API never repairs, resizes, or re-signs a payload: pre-flight
  rejects with typed errors (TAG, QUOTE tests) and the new relay test proves
  bytes are forwarded unmodified.
- `rg -i 'fallback|legacy|compat'` over the write and read paths (contracts,
  channel-api services, shared types and client, CLI core, subgraph target
  mappings) finds only: ETSChannel `fallback()` (receives ETH), Channel API
  deployment-address and settlement-config fallbacks for chain selection, and
  the viem transaction type literal `"legacy"`. None touches target data.
- Reverts are atomic: the new TDO rollback test emits an observation from
  input 0, fails input 1 with `TargetDataSizeExceeded` in the same
  transaction, and finds no log, target, or record afterwards.

### 7.5 Independent security review

The pilot ran an independent security review over this bead's output. Its
findings and dispositions are below. "Origin" is against the epic base
`a42654f2`, checked against git history here where stated. This bead changes
no product code for these findings; fixes are tracked in the beads named.

| ID | Severity | Finding | Origin | Disposition |
|---|---|---|---|---|
| M1 | Medium | The spec §5.4 gate is not structural. CHANNEL_ADMIN administers CHANNEL_FACTORY_ROLE (`configure-ets.ts:341`), which administers CHANNEL_ROLE (`:347`); `registerChannel` accepts any address; the gate trusts the registered contract's own `isPaused()`. A CHANNEL_ADMIN holder can grant itself FACTORY, register a contract returning `isPaused() == false`, and emit SELF-ranked observations for any tagger. Inert today: both CHANNEL_ADMIN holders also hold DEFAULT_ADMIN | Role wiring and `registerChannel` pre-existing (present at `a42654f2`); the observation-forgery impact exists only since `ets-ount.5` | `ets-rpg6` (P1), recommended to land before the `.15` fresh deploy |
| L1 | Low | `ETSTarget.setETSCore` (`onlyAdmin`, zero-address check only) lets an admin point the only permitted emitter at an EOA; the subgraph does not index ETSTarget's `ETSCoreSet`, so the change is invisible to graph consumers | Introduced by this epic (`825f8cb7`, `ets-ount.5`) | `ets-rpg6` (P1) |
| M2 | Medium | No-op APPEND and REMOVE actions publish observations at zero protocol fee while the sponsored relayer pays gas: fees are charged only for newly added tags (`ETS.sol:894-899`), removal charges none (`:936-941`), and the observation is emitted regardless (`:833`, `:881`). The policy spend budget counts only fee wei and the Channel API has no rate limit, so spec §14.4's "spam costs real fees and gas per input" is false for no-op actions (the §3.1 `existing-record` rows carrying metadata are such no-op APPENDs: 352,270–2,097,273 gas each, no tagging fee) | Introduced by this epic (uniform emission, spec §8) | `ets-yxy3` (P1) |
| L2 | Low | Per-channel replay of a signed request through a policy swap | Not re-verified here | `ets-hov8` (P2, spec §14 amendments) |
| L3 | Low | The transaction-wide 10-input cap counts every input in a transaction, so it constrains ERC-4337 bundles that touch several channels | Introduced by this epic (spec §9 accumulator, `ets-ount.5`) | `ets-hov8` (P2) |
| I1 | Info | Revoking CHANNEL_ROLE does not de-gate a channel; the gate reads the name mapping (`isChannelByAddress`, `ETSAccessControls.sol:173-175`). Use `toggleChannelLock` | Pre-existing (identical at `a42654f2`) | `ets-hov8` (P2) |
| I2 | Info | UUPS upgrade power is missing from spec §14.2's list of admin trust assumptions | Spec gap (`ets-ount.3`) | `ets-hov8` (P2) |
| L4 | Low | ETS Core does not enforce `_channel == msg.sender`; `createTaggingRecord` can overwrite | Pre-existing | Linked to existing `ets-sg96` |
| L5 | Low | `batchSetTagUsageCounts` admin override of a derived counter (§7.1) | Pre-existing (`5cd371f5`) | Accepted admin power; no action |
| I3, I4 | Info | Informational observations in the independent review | — | No action |

## 8. Changes in this bead

| File | Change |
|---|---|
| `packages/contracts/test/TargetDataObservations.test.ts` | Raw emission of all opaque fixtures; mined-revert atomicity; gas/calldata matrix extended to existing states with every ADR budget asserted |
| `packages/contracts/test/ETSChannelAuthorized.test.ts` | Delegated write carries target data; asserts DELEGATED observation |
| `packages/contracts/test/ChannelApiSettlementRouter.test.ts` | Optional envelope in `buildExecution`; router happy path asserts the SELF observation |
| `apps/channel-api/src/services/tag.test.ts` | Low-level bytes relayed unchanged to quote and raw transaction |
| `apps/explorer/tests/observation-list-hostile.test.tsx` | Hostile and Unicode rendering of `ObservationList` |
| `apps/data-api/tests/e2e/graph-node-smoke.ts` | `import axios from "axios"` (axios 1.11 typings broke `import = require`); `tagCoinMetrics_collection` (the plural of `TagCoinMetrics`); replaced the legacy staging-mnemonic gate (nothing in the smoke or `stack-manager.sh seed` reads it — seeding uses ephemeral wallets and `ETS_DEPLOYER_KEY`/`ETS_PLATFORM_KEY`) with an explicit prerequisite check: Docker, `ALCHEMY_API_KEY`, Foundry `cast`, deployer/platform keys, the built ets-cli, and a reachable RPC and subgraph when the stack is not started. Missing prerequisites fail, or skip with the reasons listed when `ETS_E2E_ALLOW_SKIP=1`, which `apps/data-api/scripts/ci-data-api-tests.sh` sets for its opt-in `RUN_GRAPH_NODE=true` step (CI defaults `RUN_GRAPH_NODE` to `false`; `verify.yml` never enables it). New direct SELF target-data step: requires a local Anvil RPC and a local subgraph (fails clearly otherwise; `ETS_E2E_TARGET_DATA=0` disables it) and pins the CLI's `RPC_URL_ANVIL_FORK` to the funded RPC |
| `scripts/stack/services/graph-node.sh` | `configure-ets.ts` selected Node by sourcing `~/.nvm/nvm.sh` and switching nvm to 22, which still resolved Node 20 for `npx`; now uses stack-manager's exported `fresh_use_node22` (fnm first, nvm fallback, hard Node ≥ 22 check). If the selector is not loaded, the start fails with an error instead of a "non-critical" warning; `path-a-fresh.test.sh` asserts both cases. Verified: configuration completed on the fresh stack |
| `scripts/stack/services/seed-data.sh` | Seed `tags apply` passes `--self-fund`. Since `.7`, the unified envelope requires channel balance or self-funding; fresh test channels hold none, so every seed tagging failed while the seed still reported success |
| `test/README.md`, `test/package.json` | README described the deleted Temporal/processor pipeline; rewritten to state the workspace holds no suites and point to real E2E coverage. Removed the `test` and `test:all` scripts (mocha with no specs; `integration/**` does not exist) |
| `packages/channel-api-client/src/{batcher,types}.ts`, `test/batcher.test.mjs`, `README.md` | §2.2 defect fix and tests (separate commit `15ce3ae4`) |
| This report | New |

## 9. Residual risks

- **No documented indexing budget.** §5 is a baseline; the 15 s polling
  interval in local compose dominates time to queryable. Hosted Graph
  behavior is measured only in `.16`.
- **Former-path comparison is mixed-source** (§3.4): six live enrichment
  receipts against a Hardhat tagging baseline.
- **Fork policy change for the benchmark.** The reference channel defaults to
  1 record per request; the 5/10-record fork rows required the channel owner
  to raise it. Production limits are `.15`'s configuration decision.
- **Tagging-gate role wiring (M1) and emitter repointing (L1)** (§7.5): a
  CHANNEL_ADMIN holder can reach the tagging gate, and an admin can point the
  emitter at an EOA. Inert while both CHANNEL_ADMIN holders also hold
  DEFAULT_ADMIN. `ets-rpg6` is recommended to land before the `.15` fresh
  Base Sepolia deploy, so the new deployment does not inherit the wiring.
- **No-op actions publish observations without a protocol fee (M2)**
  (§7.5): APPEND of existing tags and REMOVE emit observations at zero
  tagging fee while a sponsored relayer pays the gas, so spam cost falls on
  the sponsor, not the producer. Tracked as `ets-yxy3`.
- **Admin-writable usage counter** (§7.1), pre-existing, outside target data.
- **Trust in platform admin and beacon keys** remains as spec §14.2 states;
  §14.2 does not yet enumerate M1, L1, or UUPS upgrade power (`ets-hov8`).
- **`ETS_PROCESSOR_KEY` is still present in the `ets` secrets surface** (name
  observed via `with-secrets ets -- env`; value never read). `.12` retired the
  key in code; the stored secret is an operations cleanup item.
- **Seed and stack scripts report success on partial failure.**
  `seed-data.sh` printed "Seed complete" after creating 0/2 records; the
  `configure-ets` step treats errors as non-critical. Both hid the defects
  fixed here.
- **`test/` workspace is an empty shell** (config wrapper plus two unrelated
  marker files). Removing it is a file-deletion decision left to the owner.
- **Tagcaster** still references enrichment symbols and was not validated
  (`ets-ount.9`).
