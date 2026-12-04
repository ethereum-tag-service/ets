<!-- last-reviewed: 2026-05-01 -->
# @ethereum-tag-service/channel-api-types

Canonical request, response, and schema surfaces for the ETS Channel API.

This package is protocol-oriented only: shared envelope shapes, enums, and validation helpers that can be imported by contracts, API handlers, tests, and E2E tooling without duplicating local copies.

## Hashing Rules

`canonicalize.ts` pins the offchain hash surface to rules that can be matched in Solidity without hidden normalization:

- `inputsHash = keccak256(abi.encode(TagExecutionPayload))`
- `requestHash = EIP-712(AuthorizedTagRequest)` with domain `{ name: "ETSChannel", version: "1", chainId, verifyingContract: request.channel }`
- `delegationHash = EIP-712(Delegation)` with domain `{ name: "ChannelApiPolicyPlugin", version: "1", chainId, verifyingContract: policyPlugin }`
- `routerIntentHash = EIP-712(RouterExecutionIntent)` with domain `{ name: "ChannelApiSettlementRouter", version: "1", chainId, verifyingContract: router }`

`clientRequestId` stays a string at the HTTP boundary, but the signed request always binds a `bytes32` value:

- if the input is already `0x`-prefixed 32-byte hex, it is used as-is
- otherwise it is canonicalized to `keccak256(utf8(clientRequestId))`

`hashFixtures.ts` locks sample payload/request/delegation/router vectors so TypeScript tests and Solidity parity tests can verify the exact same hashes.
