# ETS Current Product Plan

Status: Canon
Authority: Current Truth
Last Updated: 2026-11-27

<!--
FILE PURPOSE: Defines what ETS is today.
EDITING RULES:
- Only reflect real current state
- No speculation
-->

## Summary
ETS is an onchain registry for tags and tagging records, operating as a primitive protocol on Base Sepolia.

## Current Reality
- Testnet MVP / POC (Base Sepolia)
- Channels are the primary product surface
- CLI is the primary operator interface
- Channel API is parked: not deployed, not in launch scope (decision 2026-11-27)
- Tagcaster is the soft-launch record writer (reference channel)
- Agents are a named launch audience alongside channel operators and app integrators
- Tag coin minting is user-initiated (not automatic)
- Target metadata travels in the tagging transaction as an attributed observation; no ETS-operated processor exists. Merged, not yet deployed to Base Sepolia (ets-ount.15)

## In Scope (Now)
- Core protocol (ETS Core)
- Channels
- Tagcaster writing Farcaster hashtag casts as tagging records on Base Sepolia
- Tagging records + attribution
- Target-data observations
- Subgraph indexing

## Out of Scope (Now)
- Mainnet
- Channel API (parked; code retained)
- Mainnet x402 distribution / x402scan registration
- Automated tokenization
- Full UX surfaces (dashboards)

## Claim Boundaries
- Do not present future vision as current
- Do not imply mainnet availability
- Do not imply mainnet x402 availability, x402scan registration, or gasless/paymaster execution
- Do not imply automatic minting
- Do not imply ETS fetches, verifies, or stores target metadata after tagging
