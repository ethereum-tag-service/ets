<!-- last-reviewed: 2026-05-01 -->
# channel-api-types

Project context for `packages/channel-api-types`, the canonical request, response, hashing, and error surface shared by the Channel API, contracts, tests, and tooling.

## Key Files

- `src/index.ts`: curated public export surface
- `src/canonicalize.ts`: EIP-712 domains, typed-data builders, and hash helpers
- `src/request.ts`: canonical request payload schemas
- `src/response.ts`: canonical response and error schemas
- `src/errors.ts`: public error-code/messages plus contract selector mappings
- `src/hashFixtures.ts`: pinned parity fixtures
- `src/targetData.ts`: target-data envelope schemas, caps, and validators (ets-ount spec §3/§9)
- `src/metadataV0.ts`: ETS Target Metadata v0 validator, classifier, and compact encoder (ADR-002)
- `src/targetDataFixtures.ts`: pinned extended-inputsHash, classification, and envelope-rejection fixtures

## Change Rules

- Canonicalization invariants in `src/canonicalize.ts` must stay byte-for-byte compatible with Solidity hashing. If a TypeScript change alters any hash, update the fixtures intentionally and treat it as a breaking API change.
- Hash parity is guarded in both package tests and contract tests. Check `packages/channel-api-types/test/auth.test.mjs`, `packages/contracts/test/ChannelApiHashing.test.ts`, and `packages/contracts/test/ChannelApiHashParity.test.ts` before changing any request or delegation field order, numeric coercion, or EIP-712 domain data.
- `src/index.ts` is the public package contract. New helpers are not public by default; export them only if downstream callers need a stable API.
- Add a new `ChannelApiErrorCode` only when clients need a distinct recovery branch. If an existing code already captures the failure semantics, reuse it instead of growing the union.
- When adding or changing error codes, update `src/enums.ts`, `src/errors.ts`, the selector map / offchain-only list, package tests, and any downstream docs or HTTP mappings that depend on the code.
- Keep this package protocol-oriented. It may validate, hash, recover, and map errors, but it should not absorb service-local storage or transport concerns from `apps/channel-api`.
