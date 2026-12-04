<!-- last-reviewed: 2026-11-24 -->
# Architecture

System design, sequence diagrams, and decision records for the ETS protocol.

## Documents

| Document | Purpose |
|----------|---------|
| [ETS-PROTOCOL-CONSTITUTION.md](ETS-PROTOCOL-CONSTITUTION.md) | Philosophical foundation and decision framework |
| [ETS-ARCHITECTURE.md](ETS-ARCHITECTURE.md) | System container diagram and layer-by-layer reference |
| [AUTONOMOUS-TARGET-DATA-SPEC.md](AUTONOMOUS-TARGET-DATA-SPEC.md) | Frozen protocol spec and threat model for target data carried in the tagging transaction |
| [PROTOCOL-ECONOMICS.md](PROTOCOL-ECONOMICS.md) | Tagging fees, target-data calldata and event costs |
| [METADATA-EXTRACTION.md](METADATA-EXTRACTION.md) | Superseded notice for the removed processor-based extraction model |
| [CHANNEL-API-VIEM-README.md](CHANNEL-API-VIEM-README.md) | One-page `viem` examples for direct vs authorized `ETSChannel.applyTags()` |
| [ADR-001-CLI-PLATFORM-POSTURE.md](ADR-001-CLI-PLATFORM-POSTURE.md) | Architecture decision: CLI framework choice |
| [ADR-002-AUTONOMOUS-TARGET-METADATA.md](ADR-002-AUTONOMOUS-TARGET-METADATA.md) | Architecture decision: atomic target metadata v0 and extension model |
| [ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md](ADR-003-ETSCAN-PLAIN-HTML-RENDERING.md) | Architecture decision: Tagscan plain-HTML rendering, caching, cutover and phone restack |

## Sequence Diagrams

Detailed flow diagrams for core protocol operations. See [sequences/README.md](sequences/README.md) for the full index.

| Flow | Description |
|------|-------------|
| [01 Tag Coin Creation](sequences/01-tag-coin-creation.md) | Tag creation and user-initiated Clanker coin minting |
| [02 Tagging Record Creation](sequences/02-tagging-record-creation.md) | Applying tags to targets, with target data in the same transaction |
| [03 Target Data Observation](sequences/03-target-enrichment.md) | Supersedes the removed enrichment flow; points to the spec's sequences |
| [Channel API Router-Funded Write Path](sequences/channel-api-router.mmd) | Atomic router-funded tagging from stateless quote through durable plan, router execution, and recovery |
| [Channel API Sponsored Write Path](sequences/channel-api-sponsored.mmd) | Sponsored tagging through the unified `applyTags` entrypoint, including preemption and recovery |

## Agent Coordination

| Document | Purpose |
|----------|---------|
| [MULTI-AGENT-WORKFLOWS.md](MULTI-AGENT-WORKFLOWS.md) | How Claude/Codex agents coordinate via Beads + Agent Mail |
