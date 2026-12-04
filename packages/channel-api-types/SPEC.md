<!-- last-verified: 2026-11-24 -->
# packages/channel-api-types — Public Interface Specification

Canonical request, response, schema, hashing, and error helpers for Channel API v1.

## Stability

| Surface | Stability |
|---------|-----------|
| Exported types, schemas, and functions from `src/index.ts` | **Frozen for v1** unless a spec update says otherwise |
| Hash fixtures and EIP-712 domain builders | **Frozen for v1** |
| Internal helper structure behind the same export contract | Internal |

## Stable Public Types

Primary request and auth types:
- `TagExecutionInput`
- `TagExecutionPayload`
- `AuthorizedTagRequest`
- `Delegation`
- `AuthorizationBundle`
- `QuoteRequestBody`
- `TagRequestBody`
- `RouterExecutionIntent`
- `RouterFundingBundle`

Primary response and status types:
- `ChannelCapabilities`
- `QuoteSummary`
- `QuoteResponse`
- `TxPlanResponse`
- `TagResponse`
- `OperationResponse`
- `FinalityInfo`
- `IndexInfo`
- `SponsorInfo`

Primary error and enum types:
- `ChannelApiError`
- `ChannelApiErrorCode`
- `ChannelApiErrorSelector`
- `ChannelAction`
- `AttributionMode`
- `AttributionModeClaim`
- `FundingMode`
- `OperationKind`
- `OperationStatus`
- `TagResponseStatus`
- `FinalityStatus`
- `IndexStatus`
- `ProvenanceTier`

## Stable Public Validators And Constants

Stable validators exported from `src/index.ts` include:
- request schemas such as `tagExecutionPayloadSchema`, `authorizedTagRequestSchema`, `delegationSchema`, `authorizationBundleSchema`, `quoteRequestBodySchema`, `tagRequestBodySchema`, `routerExecutionIntentSchema`, `routerFundingBundleSchema`
- response schemas such as `channelCapabilitiesSchema`, `quoteResponseSchema`, `txPlanResponseSchema`, `tagResponseSchema`, `operationResponseSchema`, `channelApiErrorSchema`
- enum / primitive schemas such as `channelApiErrorCodeSchema`, `fundingModeSchema`, `operationStatusSchema`, `hexAddressSchema`, `hex32Schema`, `requestIdSchema`

Stable constants exported from `src/index.ts` include:
- `etsChannelDomain`
- `channelApiPolicyDomain`
- `settlementRouterDomain`
- `channelApiHashFixtures`
- `HASH_FIXTURE_VERSION`
- `defaultChannelApiErrorMessages`
- `contractErrorMappings`
- `contractErrorSelectorMap`
- `offchainOnlyChannelApiErrorCodes`

## Stable Public Functions

Canonicalization and typed-data helpers:
- `encodeExtendedTagExecutionPayload`
- `normalizeClientRequestId`
- `hashExtendedTagExecutionPayload`
- `toAuthorizedTagRequestTypedData`
- `hashAuthorizedTagRequest`
- `toDelegationTypedData`
- `hashDelegation`
- `toRouterExecutionIntentTypedData`
- `hashRouterExecutionIntent`

Authorization and request-resolution helpers:
- `verifyAuthorizedTagRequestSignature`
- `verifyDelegationSignature`
- `verifyRequestDeadline`
- `resolveFundingMode`
- `resolveAttributionMode`
- `assertAttributionModeClaim`
- `resolveAuthorizedTagRequest`

Error helpers:
- `createChannelApiError`
- `ChannelApiErrorException`
- `isChannelApiErrorException`
- `throwChannelApiError`
- `extractChannelApiErrorSelector`
- `getContractErrorMapping`
- `mapContractErrorSelectorToChannelApiError`
- `mapContractErrorToChannelApiError`

## Target-Data Surface (ets-ount, post-cutover)

Shared implementation of the autonomous target-data envelope
(`docs/architecture/AUTONOMOUS-TARGET-DATA-SPEC.md`) and the ETS Target
Metadata v0 schema (ADR-002). Since the `ets-ount.5`/`.7` cutover the
spec-§3.1 extended input IS the wire input: `tagExecutionInputSchema`
requires `targetDataVersion` and `targetData` on every input, and the legacy
3-field payload shape and its `encode/hashTagExecutionPayload` helpers were
deleted with no compatibility surface:

- Envelope schemas, caps, and validators (`src/targetData.ts`):
  `targetDataEnvelopeSchema`, `extendedTagExecutionInputSchema` /
  `extendedTagExecutionPayloadSchema` (the spec's canonical names — identical
  schema objects to `tagExecutionInputSchema`/`tagExecutionPayloadSchema`),
  `validateTargetDataEnvelope`, `validateTargetDataBatch`, `hashTargetData`,
  `targetDataByteLength`, cap constants (`MAX_TARGET_DATA_BYTES_PER_INPUT`
  2,048, `MAX_TARGET_DATA_BYTES_PER_TX` 16,384, `MAX_TAGGING_INPUTS_PER_TX`
  10), and `targetDataViolationErrorCodes`.
- Spec-§4.1 hashing (`src/canonicalize.ts`):
  `encodeExtendedTagExecutionPayload`, `hashExtendedTagExecutionPayload` —
  the single-outer-tuple wrapped encoding and the only payload encoding,
  pinned by `extendedInputsHashFixtures`, `channelApiHashFixtures`
  (`HASH_FIXTURE_VERSION` 2), and the Solidity `ChannelApiHashHarness`.
- Metadata v0 validator and compact encoder (`src/metadataV0.ts`):
  `validateTargetMetadataV0Bytes`, `validateTargetMetadataV0Object`,
  `encodeTargetMetadataV0`, `classifyTargetData`,
  `findDuplicateJsonMemberNames`.
- Pinned fixtures (`src/targetDataFixtures.ts`): `extendedInputsHashFixtures`,
  `targetDataClassificationFixtures`, `targetDataEnvelopeRejectionFixtures`,
  the ADR-002 metadata examples, and `TARGET_DATA_FIXTURE_VERSION`.
- Frozen ETS Core error mappings (`src/errors.ts`):
  `targetDataContractErrorEntries` — `InvalidTargetDataEnvelope` →
  `BAD_REQUEST`; `TargetDataSizeExceeded`, `TargetDataBatchSizeExceeded`,
  `TooManyTaggingInputs` → `REQUEST_SIZE_EXCEEDED`.

## Protocol Invariants

- Canonical request hashing and EIP-712 typed data must match Solidity exactly.
- `clientRequestId` normalization stays deterministic: a 32-byte hex string is used directly; every other string is hashed with `keccak256(utf8(...))`.
- Error-code reuse is preferred over union growth unless clients need a distinct branch in transport or recovery behavior.
- Contract selector mappings in `src/errors.ts` are part of the public error contract because API handlers and callers depend on those typed translations.

## Changed By

Update this spec when modifying:
- `packages/channel-api-types/src/index.ts` public exports
- `packages/channel-api-types/src/request.ts` request/auth shapes
- `packages/channel-api-types/src/response.ts` response or error payload shapes
- `packages/channel-api-types/src/errors.ts` public error codes, messages, or selector mappings
- `packages/channel-api-types/src/canonicalize.ts` hash or typed-data behavior
- `packages/channel-api-types/src/hashFixtures.ts` pinned fixture set or fixture version
- `packages/channel-api-types/src/targetData.ts`, `src/metadataV0.ts`, or `src/targetDataFixtures.ts` envelope rules, metadata v0 validation, or pinned target-data fixtures
- `packages/contracts/test/ChannelApiHashing.test.ts` or `packages/contracts/test/ChannelApiHashParity.test.ts` parity expectations when they reflect a deliberate API change
