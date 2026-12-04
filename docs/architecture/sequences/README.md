# ETS Architecture Sequence Diagrams

This directory contains Mermaid sequence diagrams documenting the core flows of the Ethereum Tag Service (ETS) and the ETS Channel API.

## About These Diagrams

- **Format**: [Mermaid](https://mermaid.js.org/) sequence diagrams
- **Usage**: Existing `.md` files include narrative plus Mermaid blocks; `.mmd` files are raw Mermaid sources ready to render directly
- **Purpose**: Team reference, onboarding, and AI context

## Available Diagrams

| # | Flow | Description | File |
|---|------|-------------|------|
| 01 | TAG Coin Creation | Tag creation, then user-initiated coin minting through ETSChannel and Clanker in one transaction | [01-tag-coin-creation.md](./01-tag-coin-creation.md) |
| 02 | Tagging Record Creation | User tagging content with fees, records, and target-data observations | [02-tagging-record-creation.md](./02-tagging-record-creation.md) |
| 03 | Target Data Observation | Supersedes the removed enrichment flow; links the spec's sequence diagrams | [03-target-enrichment.md](./03-target-enrichment.md) |
| 06 | Channel API Router-Funded Write Path | Atomic router-funded flow from `/quote` and durable `/tx-plan` through attestation, watcher correlation, and finality | [channel-api-router.mmd](./channel-api-router.mmd) |
| 07 | Channel API Sponsored Write Path | Sponsored `POST /tag` flow covering signer authorization, submitter behavior, preemption recovery, and finality | [channel-api-sponsored.mmd](./channel-api-sponsored.mmd) |

## Architecture Participants

Our sequence diagrams use consistent naming for system components:

- **Frontend/SDK** - User-facing interfaces and SDKs
- **Base Blockchain** - Base network execution layer
- **ETS Contracts** - ETSToken, ETSChannel, ETS Core contracts
- **Clanker Contracts** - Clanker factory and TAG coin contracts (ERC-20)
- **The Graph** - Decentralized indexing layer (subgraph)

> **Protocol boundary**: No ETS-operated processor appears in any protocol flow. Target data is emitted by the contracts in the tagging transaction; applications are optional adapters. Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. See the [Protocol Constitution](../ETS-PROTOCOL-CONSTITUTION.md#no-protocol-processors).

## Related Documentation

- [Autonomous Target Data spec](../AUTONOMOUS-TARGET-DATA-SPEC.md) (§15 has the target-data sequence diagrams)
- [Channel API Public Spec](../../../apps/channel-api/SPEC.md)
