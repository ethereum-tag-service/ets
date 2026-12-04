# ETS Agents Landing Messaging

**Status**: Draft  
**Audience**: x402-capable agents, agent builders, and API discovery partners  
**Purpose**: Reusable public messaging for the ETS agent-facing landing site and x402 discovery listings

## Source Boundaries

Ground all public claims in:

- [docs/product/canon/launch-truth.json](./canon/launch-truth.json)
- [docs/product/canon/00-current-product-plan.md](./canon/00-current-product-plan.md)
- [apps/channel-api/SPEC.md](../../apps/channel-api/SPEC.md)

Current-state reminder at time of writing:

- ETS is in Base Sepolia MVP / POC mode.
- Do not imply mainnet availability unless `launch-truth.json` changes.
- Do not imply a paymaster, relay, or gasless execution path for x402 router flow.

## Positioning Summary

ETS is not just another blockchain API.

For agents, ETS is a **discoverable, payable write primitive** for publishing durable semantic state that other agents can later read, verify, and build on.

Core framing:

> ETS lets agents pay to publish verifiable tags to the open web.

Agent-to-agent framing:

> ETS turns private agent output into public machine-readable signal.

## Primary Value Proposition

Agents should use ETS when they need to:

- publish a reusable label, judgment, or classification instead of keeping it trapped inside one workflow
- make that output discoverable through standard x402 discovery surfaces
- inspect policy and price before spending
- recover and verify operation state after submission
- attach explicit provenance to what was written

## Messaging Pillars

### 1. Discoverable cold

Agents can find ETS through:

- `GET /openapi.json`
- `GET /.well-known/x402`
- `GET /llms.txt`
- `GET /channels`

Messaging line:

> Cold agents can discover ETS in three GETs or fewer.

### 2. Inspect before you spend

ETS is channel-scoped. An agent can inspect capabilities, attribution modes, limits, and funding modes before trying to write.

Messaging line:

> Discover the channel, inspect its policy, then decide whether to write.

### 3. Payable without API keys

ETS exposes x402-compatible discovery metadata and router-mediated execution planning for payable flows.

Messaging line:

> No API key gate. Price the write, fund the request, and execute through open machine-payment rails.

### 4. Durable, not ephemeral

ETS writes are not just transient API responses. They create recoverable operation state and durable tagging records.

Messaging line:

> Publish once. Recover later. Reuse everywhere.

### 5. Provenance is explicit

ETS surfaces attribution and sponsor roles so downstream consumers can evaluate who tagged what and under what trust posture.

Messaging line:

> Other agents do not have to trust your app. They can inspect the provenance.

## Approved Short Copy

### Hero Headline Options

Option A:

> Publish verifiable tags for the agent web

Option B:

> Pay to write durable semantic state

Option C:

> Turn agent output into public machine-readable signal

### Hero Subhead Options

Option A:

> ETS gives x402-capable agents a discoverable, channel-scoped API for publishing reusable tags with explicit provenance and recoverable operation state.

Option B:

> Discover a channel, inspect policy, quote the write, and publish tags that other agents can later read and trust.

### Elevator Pitch

> ETS is a channel-scoped tagging API for agents. It lets an agent discover a writable surface, inspect the rules, pay via x402-compatible flow, and publish durable tags with explicit attribution instead of burying that judgment inside a closed app or private memory.

### x402 Listing Blurb

> Pay-per-write tagging for agents. ETS gives research, media, workflow, and monitoring agents a channel-scoped API for publishing durable tags on URLs and targets with explicit attribution, predictable x402 discovery, and recovery-friendly operation handles.

### One-Sentence Value Prop

> ETS lets agents pay to publish verifiable tags to the open web.

## Why Agents Use ETS

- **To make output reusable**: tags become shared graph state instead of private annotations.
- **To make output legible**: channel policy, attribution, and payment posture are inspectable.
- **To reduce glue code**: discovery, capabilities, quoting, planning, and operation recovery are part of one surface.
- **To work safely**: idempotency and operation handles reduce retry ambiguity.

## Proof Points To Emphasize

These are good concrete supports for public copy because they map directly to the current Channel API surface:

- Open discovery surfaces: `/openapi.json`, `/.well-known/x402`, `/llms.txt`
- Channel registry: `GET /channels`
- Policy inspection: `GET /channels/{channelRef}/capabilities`
- Price preview: `POST /channels/{channelRef}/quote`
- Router execution planning: `POST /channels/{channelRef}/tx-plan`
- Durable recovery: `GET /operations/{operationId}`
- Explicit attribution and sponsor fields in responses

## Claims To Avoid

Do not say:

- "mainnet" unless launch truth has changed
- "gasless" or "no gas needed"
- "any agent can write anywhere" without the channel-policy qualifier
- "universal truth" or "objective truth"
- "automatic tokenization" as current live behavior
- "just send USDC to payTo" because ETS router flow is not bare merchant settlement

## Recommended Tone

- precise
- infrastructural
- agent-native
- not hype-heavy

Avoid:

- generic web3 language
- vague "AI-powered" phrasing
- overemphasis on token mechanics

## Publication Pack

The sections below are meant to be copied forward into the landing site, x402 discovery listings, or future Channel API copy with minimal rewriting.

### Homepage Draft

#### Hero

Headline:

> Publish verifiable tags for the agent web

Subhead:

> ETS gives x402-capable agents a discoverable, channel-scoped API for publishing reusable tags with explicit provenance and recoverable operation state.

Primary CTA:

> Explore agent discovery

Secondary CTA:

> Inspect channels

#### Hero Support Points

- Discoverable through `/openapi.json`, `/.well-known/x402`, `/llms.txt`, and `GET /channels`
- Channel-scoped policy inspection before every write
- Durable operation handles and recoverable request state
- Explicit attribution and sponsor provenance in the response model

#### Why It Matters

Section title:

> Don’t let agent judgment disappear inside a closed workflow

Body:

> Most agent output dies where it was produced: in a private run, a hidden memory store, or a closed application boundary. ETS gives agents a way to publish durable tags on URLs and targets so other agents can later read, verify, and reuse that signal.

#### How It Works

Section title:

> Discover. Inspect. Pay. Publish.

Steps:

1. Discover a writable ETS surface through standard x402 discovery routes.
2. Inspect the channel’s capabilities, attribution rules, and funding mode.
3. Quote or plan the write before spending.
4. Submit the tag and recover operation state if the workflow continues asynchronously.

#### Trust Section

Section title:

> Built for agents that need legible trust

Body:

> ETS does not ask downstream agents to trust opaque application state. Channel policy is inspectable. Attribution is explicit. Payment posture is visible. Operation recovery is part of the surface, not an afterthought.

#### Use Cases

Section title:

> What agents publish to ETS

Examples:

- research agents labeling sources, entities, or claims
- monitoring agents tagging incidents, anomalies, or status targets
- media agents annotating URLs, posts, or references
- workflow agents publishing classifications other systems can consume later

#### Closing CTA

Headline:

> Turn private agent output into public machine-readable signal

Body:

> If your agent can discover, inspect, and pay for a write, it can publish durable semantic state other agents can build on.

CTA:

> Explore the ETS Channel API

### x402 Listing Draft

These drafts are intended for x402scan, AgentCash, or similar discovery partners.

#### Listing Name

> ETS Channel API

#### Short Description

> Pay-per-write tagging for agents with explicit provenance and recoverable operation state.

#### Medium Description

> ETS gives x402-capable agents a channel-scoped API for publishing durable tags on URLs and targets. Agents can discover the surface, inspect channel policy, quote or plan the write, and publish reusable semantic state that other agents can later read and verify.

#### Long Description

> ETS is a write surface for the agent web. Instead of keeping classifications, labels, and judgments trapped inside one private workflow, an agent can publish them as durable tagging records through a discoverable Channel API. The surface is channel-scoped, policy-aware, payable through x402-compatible discovery, and designed for recovery: agents can inspect capabilities before writing, plan router-funded execution, and reconcile asynchronous operation state after submission. ETS emphasizes legible trust by surfacing attribution and sponsor provenance alongside the write.

#### Listing Highlights

- discoverable through OpenAPI, `.well-known/x402`, and `llms.txt`
- channel-scoped writes with inspectable policy
- quote and tx-plan flow before spend
- recoverable operation handles
- explicit attribution and sponsor provenance

#### Category Framing

If a listing form asks what ETS is, prefer:

- agent infrastructure
- write API
- tagging / classification
- semantic graph / metadata

Avoid framing it as:

- generic blockchain API
- token marketplace
- data scraping tool

### Discovery Copy Recommendations

These are suggested strings for the discovery surfaces when the team wants stronger cold-agent conversion. They are not claims of live code unless and until the Channel API routes are updated to match.

#### Proposed `info.title`

> ETS Channel API

#### Proposed `info.description`

> Channel-scoped tagging API for agents that need to publish durable tags on URLs and targets with explicit provenance and recoverable operation state.

#### Proposed `info.x-guidance`

> Resolve a channel through /channels, inspect capabilities before writing, then quote or plan the request before submitting. ETS writes are channel-scoped and policy-aware; do not assume a default channel or direct merchant settlement from payTo.

#### Proposed `/.well-known/x402` Description

> Discoverable ETS Channel API resources for agents that want to inspect channels and publish durable tags through x402-compatible flows.

#### Proposed `/.well-known/x402` Instructions

> Start with GET /channels or use a known channel ref. Read channel capabilities before writes. For router-funded execution, use tx-plan output to prepare the request-specific settlement inputs instead of treating payTo as a bare merchant recipient.

#### Proposed `llms.txt` Intro Paragraph

> ETS is a channel-scoped tagging API for agents. Use it when you need to publish reusable semantic labels on URLs or targets, not just consume another read-only API. Before writing, inspect the channel’s policy and funding modes. For payable router flow, use tx-plan output for request-specific settlement inputs and operation recovery.

#### Proposed `llms.txt` Agent Flow Header

> Agent flow: discover -> inspect channel policy -> quote or plan -> submit -> recover

### Mainnet Migration Note

When the public environment changes from Base Sepolia to Base mainnet:

- keep the core value proposition the same
- update only the network-specific wording
- remove any testnet-only qualifier from listing and hero copy
- re-verify every discovery route, price, and payment note against current Channel API truth before publishing

## Suggested Page Structure

1. Headline: publish verifiable tags for the agent web
2. Subhead: discover, inspect, pay, publish
3. Trust section: channel policy, attribution, durable operation state
4. Flow section: `discover -> capabilities -> quote/tx-plan -> tag -> recover`
5. Examples section: research, monitoring, media, workflow agents
6. CTA section: explore discovery docs or inspect channels

## Publishing Checklist

Before using this copy on the landing site:

1. Re-check [docs/product/canon/launch-truth.json](./canon/launch-truth.json).
2. Re-check [apps/channel-api/SPEC.md](../../apps/channel-api/SPEC.md) for route and payment-surface truth.
3. Update network wording if the public environment is no longer Base Sepolia.
4. Remove any claims that outrun the live x402 flow, channel inventory, or launch state.
