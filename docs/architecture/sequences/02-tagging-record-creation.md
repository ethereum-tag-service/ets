<!-- last-verified: 2026-11-24 -->
# Tagging Record Creation Flow

Sequence from a request to apply tags to a target, through channel
authorization, tag and target resolution, fee accrual, record creation or
update, and the target-data observation, to indexing.

## Overview

1. **Channel authorization**: `ETSChannel.applyTags(request, payload, auth)`
   checks the request against the exact payload (`inputsHash`), resolves the
   attribution mode, quotes fees, and consumes the request through the
   channel's policy plugin.
2. **Per input, inside ETS Core**: check the target-data envelope, resolve or
   create tags, then either append to the existing record or create the
   target, accrue fees, and create the record.
3. **Target data**: a non-empty envelope makes ETSTarget emit
   `TargetDataObserved` in the same transaction, after the tagging action
   succeeds.
4. **Indexing**: the subgraph indexes record, tag, target, and observation
   events.

New tags are created with no coin (subgraph status `REGISTERED`). Minting a TAG coin is
a separate, user-initiated call ([Flow #01](./01-tag-coin-creation.md)).

**Key insight**: a tagging record is identified by
`keccak256(abi.encodePacked(targetId, recordType, channel, tagger))`, so a
tagger has one record per target, record type, and channel. Applying tags
again appends to that record.

## Sequence Diagram

The diagram follows the APPEND action (`applyTags`). `replaceTags` and
`removeTags` take the same channel path into the corresponding ETS Core
functions.

```mermaid
sequenceDiagram
    participant Client as Client / Agent / Channel API
    participant Channel as ETSChannel
    participant Policy as ChannelApiPolicyPlugin
    participant ETS as ETS Core
    participant ETSToken as ETSToken
    participant ETSTarget as ETSTarget
    participant Graph as The Graph

    Client->>Channel: applyTags(request, payload, auth)
    Note over Channel: payload.inputs[] each carry targetURI,<br/>tagStrings[], recordType,<br/>targetDataVersion, targetData

    Channel->>Channel: Check version, channel, chainId, deadline<br/>inputsHash == hash(payload) else InputsHashMismatch
    Channel->>Channel: Resolve funding mode and attribution mode<br/>(SELF / IMPLICIT_SELF / DELEGATED / ASSERTED)
    Channel->>ETS: quoteTaggingRequestFromRawInput(inputs, ...)
    ETS-->>Channel: protocol fee, record and tag counts<br/>(envelope caps checked here too)
    Channel->>Channel: totalFeeWei = protocol fee + channel plugin fees<br/>≤ maxTotalFeeWei and ≤ channel balance
    Channel->>Policy: validateAndConsume(requestHash, mode, ...)

    loop For each input
        Channel->>Channel: Plugin pre-hooks (access control),<br/>compute protocol + plugin fees
        Channel->>ETS: applyTagsWithRawInputAndMode{value: protocolFee}<br/>(input, tagger, channel, mode)
        activate ETS
        ETS->>ETS: Envelope: version 0 iff empty bytes,<br/>≤ 2,048 B per input; count toward<br/>≤ 10 inputs and ≤ 16,384 B per tx

        loop For each tagString
            ETS->>ETSToken: getOrCreateTagId(tagString, channel, tagger)
            alt Tag does not exist
                ETSToken->>Graph: emit TagCreated (status REGISTERED, no coin)
            end
            ETSToken-->>ETS: tagId
        end

        ETS->>ETS: recordId = computeTaggingRecordIdFromRawInput(...)

        alt Record exists
            ETS->>ETS: Provenance floor: mode ≥ stored mode
            ETS->>ETS: New tags = difference(tagIds, record.tagIds)
            opt At least one new tag
                ETS->>ETS: _processTaggingFees(new tags)<br/>emit TaggingFeesAccrued
                ETS->>Graph: emit TaggingRecordUpdated(recordId, APPEND, tagIds)
            end
        else Record does not exist
            ETS->>ETSTarget: getOrCreateTargetId(targetURI)
            alt Target does not exist
                ETSTarget->>Graph: emit TargetCreated
            end
            ETSTarget-->>ETS: targetId
            ETS->>ETS: _processTaggingFees(all tags)<br/>emit TaggingFeesAccrued
            ETS->>ETS: _createTaggingRecord(tagIds, targetId,<br/>recordType, channel, tagger, mode)
            ETS->>Graph: emit TaggingRecordCreated + TaggingRecordCreatedV2
        end

        opt targetDataVersion != 0
            ETS->>ETSTarget: observeTargetData(targetId, tagger,<br/>channel, mode, version, targetData)
            ETSTarget->>Graph: emit TargetDataObserved<br/>(raw bytes + keccak256 hash)
        end
        deactivate ETS
        Channel->>Channel: Distribute precomputed plugin fees,<br/>run plugin after-hooks
    end

    Graph->>Graph: Index records, tags (REGISTERED), targets,<br/>and immutable TargetDataObservation<br/>(VALID / MALFORMED / UNKNOWN + provenance)
    Client->>Graph: Query tagging records and observations
```

## Key Components

### 1. ETSChannel (entry point)

- **Public interface**: `applyTags`, `replaceTags`, `removeTags`, each taking `(AuthorizedTagRequest request, TagExecutionPayload payload, AuthorizationBundle auth)`.
- **Binding**: the request's `inputsHash` must equal the hash of the exact payload, including every input's target-data envelope.
- **Attribution**: the channel resolves the mode from the submission (`_resolveAttributionMode`). A direct call by the tagger with no request signature is `IMPLICIT_SELF`; a request signed by the tagger is `SELF`; a request signed by an authorized channel signer is `DELEGATED` when it also carries a valid tagger-signed delegation, otherwise `ASSERTED`. The resolved mode must match the request's claim.
- **Fees**: the protocol fee is paid from the channel's ETH balance. ETS Core's quote returns the protocol fee; the channel adds its plugin fees to form `totalFeeWei` and reverts if that exceeds `maxTotalFeeWei` or its balance.
- **Plugins**: per input, the channel runs plugin pre-hooks (access control) and computes protocol and plugin fees before calling ETS Core, then distributes the precomputed plugin fees and runs after-hooks (`_applyTags`).
- **Pausable**: by the channel owner or a `CHANNEL_ADMIN_ROLE` holder.

### 2. ETS Core (tagging record management)

- **Entry points**: `applyTagsWithRawInputAndMode`, `replaceTagsWithRawInputAndMode`, `removeTagsWithRawInputAndMode` (and the `...WithRawInput` / `...WithCompositeKey` variants). Each is callable only by a registered, unpaused channel.
- **Envelope**: `_validateAndRegisterEnvelope` enforces the per-input invariants and adds the input to a transient-storage accumulator for the per-transaction caps. A violation reverts the whole transaction.
- **Tags**: `getOrCreateTagId` per tag string. New tags are created through the channel with the tagger as creator.
- **Records**: `TaggingRecord { uint256[] tagIds; uint256 targetId; string recordType; address channel; address tagger; AttributionMode attributionMode; }` (`IETS.sol`).
- **Provenance floor**: modifying an existing record requires an attribution mode at least as strong as the record's stored mode.
- **Fees**: `_processTaggingFees` runs before the record is created, or before tags are appended when the append adds at least one new tag (an append with no new tags charges nothing and emits no update). It requires `msg.value` to equal `tagCount × taggingFee`, accrues the fee to the platform address, and emits `TaggingFeesAccrued`.
- **Observation**: `_observeTargetData` runs last, after the action succeeded, and does nothing for a version-0 envelope.

### 3. ETSToken (tags)

- **`getOrCreateTagId`**: returns the existing sequential tag ID for the tag's lowercase machine name, or creates the tag and emits `TagCreated`.
- **No coin at creation**: a new tag has no coin address until someone calls `mintTagCoin` ([Flow #01](./01-tag-coin-creation.md)).

### 4. ETSTarget (targets and observations)

- **`getOrCreateTargetId`**: `targetId = uint256(keccak256(targetURI))`; creates the target and emits `TargetCreated` if it does not exist.
- **`observeTargetData`**: callable only by ETS Core; emits `TargetDataObserved(targetId, tagger, channel, attributionMode, targetDataVersion, targetDataHash, targetData)`.
- **No stored metadata**: observations live in logs and the subgraph, never in contract storage, and never overwrite each other.

### 5. Target-data observation

- **Same transaction**: atomic with the tagging action; if the input reverts, nothing is emitted.
- **Provenance**: the event carries the tagger, channel, and resolved attribution mode. How strongly the bytes are tied to the tagger depends on that mode: `SELF` requires the tagger's EIP-712 signature over the exact bytes; `IMPLICIT_SELF` requires the tagger as `msg.sender`; `DELEGATED` and `ASSERTED` requests are signed over the exact bytes by an authorized channel signer, not the tagger (`DELEGATED` adds the tagger's signed delegation to that channel; `ASSERTED` is the channel's claim alone).
- **No follow-up**: ETS never fetches the target or writes metadata later. An empty envelope is final.
- **Spec**: [Autonomous Target Data spec](../AUTONOMOUS-TARGET-DATA-SPEC.md).

### 6. The Graph

- **Sources**: ETS, ETSTarget, ETSToken, ETSChannel templates, Clanker.
- **Records**: tagging records link to tags by tag ID, plus target, tagger, channel, and attribution mode.
- **Observations**: one immutable `TargetDataObservation` per event, classified `VALID`, `MALFORMED`, or `UNKNOWN`; conflicting observations coexist.
- **Tag status**: `REGISTERED` until a user mints the coin, then `TOKENIZED`.

## Fees by action

`computeTaggingFee(taggingRecordId, tagIds, action)` (`ETS.sol`) charges per
new tag:

| Action | Charged tags |
|---|---|
| APPEND, new record | all supplied tags |
| APPEND, existing record | supplied tags not already in the record |
| REPLACE | replacement tags not already in the record |
| REMOVE | none |

Examples: a new record with 3 tags pays for 3; appending 5 tags of which 2
are already present pays for 3; removing tags is free.

## Tag set operations

Record tag sets are `uint256[]` tag IDs manipulated with `UintArrayUtils`
(`extend`, `difference`, `intersect`):

- **Append** (`_appendTags`): extends the record's tag IDs and emits `TaggingRecordUpdated(recordId, APPEND, tagIds)`.
- **Replace** (`_replaceTagsInRecord`): removes tags not in the replacement set, then appends the new ones.
- **Remove** (`_removeTags`): takes the difference and emits `TaggingRecordUpdated(recordId, REMOVE, tagIds)`.

`tagAppliedInTaggingRecord` counters are lifetime counts: incremented on
create and append, never decremented on remove.

## Fee destination

`_processTaggingFees` accrues the full fee to the platform address
(`accrued[platform]`). Per-tag market operations (buying the TAG coin and
splitting it between tagger, burn, and treasury) are a code comment for a
later phase, not shipped behavior.

## Related Files

### Smart Contracts
- [packages/contracts/contracts/channels/ETSChannel.sol](../../../packages/contracts/contracts/channels/ETSChannel.sol) - request validation, attribution, quoting, dispatch
- [packages/contracts/contracts/ETS.sol](../../../packages/contracts/contracts/ETS.sol) - envelope enforcement, records, fees, observation call
- [packages/contracts/contracts/ETSToken.sol](../../../packages/contracts/contracts/ETSToken.sol) - tag creation
- [packages/contracts/contracts/ETSTarget.sol](../../../packages/contracts/contracts/ETSTarget.sol) - targets and `TargetDataObserved`
- [packages/contracts/contracts/libraries/UintArrayUtils.sol](../../../packages/contracts/contracts/libraries/UintArrayUtils.sol) - tag-set operations

### Interfaces
- [packages/contracts/contracts/interfaces/IETS.sol](../../../packages/contracts/contracts/interfaces/IETS.sol) - `TaggingRecordRawInput` (including the target-data envelope), `TaggingRecord`, events

### Subgraph
- [apps/data-api/](../../../apps/data-api/) - The Graph indexing layer

## See Also

- [01-tag-coin-creation.md](./01-tag-coin-creation.md) - TAG coin creation and user-initiated minting
- [03-target-enrichment.md](./03-target-enrichment.md) - target-data observation summary (supersedes the removed enrichment flow)
- [channel-api-sponsored.mmd](./channel-api-sponsored.mmd) - the same write path driven through the Channel API
