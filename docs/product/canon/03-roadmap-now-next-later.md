# Roadmap

Status: Canon
Authority: Directional
Last Updated: 2026-11-27

<!--
FILE PURPOSE: Current roadmap aligned with launch truth + 04-launch-constellation.md
-->

## Now
- Base Sepolia MVP in progress
- ETS Core live
- Subgraph live
- Atomic target data merged (contracts, clients, CLI, Channel API, subgraph, Tagscan); ETS Core Processor removed
- Fresh Base Sepolia deployment of the simplified protocol (ets-ount.15), then the live autonomous A2A proof (ets-ount.16)
- CLI as operator interface
- Tagcaster as the soft-launch record writer (direct onchain; Channel API parked 2026-11-27)
- Tag coin minter live (t4.ag channel, PR #712)

## Next — launch surfaces, ranked (see 04-launch-constellation.md)
1. Explorer (proof surface, provenance-first) — built first; validation instrument for the rest
2. Tagcaster (reference channel; external app adapter: github.com/ethereum-tag-service/tagcaster) — content engine that fills the Explorer's graph; the soft-launch record writer
3. Channel Manager (operator on-ramp) — supply-side; in launch scope, v1 scope TBD
4. Launch Shell (landing page) — front door, one concept, routes to the surfaces

## Later
- Channel API (relaying, discovery, x402 paid tagging), when an integrator needs it
- Mainnet x402 distribution / x402scan registration
- Improved UX beyond CLI
- Token model evolution
