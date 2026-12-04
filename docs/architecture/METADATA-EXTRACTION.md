<!-- last-reviewed: 2026-11-24 -->
# ETS Metadata Extraction Specification (superseded)

This document specified how the ETS Core Processor fetched a target URI after
it was tagged, extracted metadata, and wrote it back onchain through a
privileged `enrichTarget` transaction. That model is gone. The processor, the
`EVENT_PROCESSOR_ROLE`, and the enrichment contract functions were removed in
the `ets-ount` epic.

Target metadata now travels inside the tagging transaction. The tagger (or an
application acting before the tagger signs) supplies a versioned, bounded JSON
payload; ETSTarget emits it raw as an immutable `TargetDataObserved` event;
indexers retain every observation with its provenance. ETS never fetches a
target after creation.

| Topic | Current source |
| ----- | -------------- |
| Field set, limits, extension policy, standards mapping | [ADR-002: Autonomous Target Metadata v0](ADR-002-AUTONOMOUS-TARGET-METADATA.md) |
| Envelope, signing, event, indexing, threat model | [Autonomous Target Data spec](AUTONOMOUS-TARGET-DATA-SPEC.md) |
| Flow diagrams | [spec §15](AUTONOMOUS-TARGET-DATA-SPEC.md#15-sequence-diagrams) |

The previous content is in Git history:
`git show 103765e6:docs/architecture/METADATA-EXTRACTION.md`.
