# 03 — Target Data Observation (supersedes Target Enrichment)

The target enrichment flow this file used to describe no longer exists. ETS
does not fetch a target after it is tagged, does not run an event processor,
and has no second "enrichment" transaction. The `requestEnrichTarget`,
`enrichTarget`, `EnrichTargetRequested`, and `TargetEnriched` surfaces were
removed in the `ets-ount` epic.

## Current flow

1. The tagger, or an application before the tagger signs, composes target
   metadata as compact UTF-8 JSON (ETS Target Metadata v0).
2. Each tagging input carries `targetDataVersion` and `targetData`. The exact
   bytes are covered by `inputsHash`. How they are tied to the tagger depends
   on the attribution mode: `SELF` requires the tagger's EIP-712 signature
   over the exact bytes; `IMPLICIT_SELF` requires the tagger as `msg.sender`;
   `DELEGATED` and `ASSERTED` requests are signed by an authorized channel
   signer, with `DELEGATED` adding the tagger's signed delegation.
3. In the same transaction, ETS Core enforces the envelope caps and ETSTarget
   emits `TargetDataObserved(targetId, tagger, channel, attributionMode,
   targetDataVersion, targetDataHash, targetData)`.
4. The subgraph stores each observation as an immutable
   `TargetDataObservation`, classified `VALID`, `MALFORMED`, or `UNKNOWN`.
   Conflicting observations coexist; consumers choose among them by
   provenance.

The full sequence diagrams are in the protocol spec:

- [§15.1 Direct agent SELF path (all ETS HTTP services offline)](../AUTONOMOUS-TARGET-DATA-SPEC.md#151-direct-agent-self-path-all-ets-http-services-offline)
- [§15.2 Optional Channel API path](../AUTONOMOUS-TARGET-DATA-SPEC.md#152-optional-channel-api-path-convenience-never-custody-of-bytes)

Field definitions and limits: [ADR-002](../ADR-002-AUTONOMOUS-TARGET-METADATA.md).

The previous enrichment walkthrough is in Git history:
`git show 9e2f3443:docs/architecture/sequences/03-target-enrichment.md`.
