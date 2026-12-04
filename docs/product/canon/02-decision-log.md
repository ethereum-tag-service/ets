# Key Decisions

Status: Canon
Authority: Curated
Last Updated: 2026-12-03

<!--
FILE PURPOSE: Capture key product decisions.
EDITING RULES:
- Only major decisions.
- Keep entries short.
-->

### Channels replace Relayers
Status: Current
Why: Better aligns with product framing

### Agents are a first-class launch audience
Status: Current
Why: Agents and agent builders are a distinct product audience on Base Sepolia, even before mainnet x402 commercialization. They write through the channel contract directly (the signed `self` path); the Channel API is parked (2026-11-27, below).

### A2A launches through one opinionated write path
Status: Current decision; direct signed `self` proof planned for ets-ount.5/.6
Why: The protocol retains its attribution and funding modes, but the agent-to-agent (A2A) POC does not expose their full matrix before demand exists. The release-critical proof is planned as an **agent-authored, agent-signed (`self`) `apply` request submitted directly by the agent wallet**, with target data bound before signing and every ETS HTTP write service stopped. This path is not implemented today: ETSChannel resolves a direct wallet call with an empty request signature to `implicit-self`, while a direct signed `self` call uses sponsored funding. The direct signed `self` proof depends on the ets-ount.5/.6 contract cutover and must be demonstrated before it is claimed as live. It will prove autonomous protocol access, without claiming gasless execution; Channel sponsorship and the Channel API are intended as optional conveniences for that proof. `asserted` remains integration-specific, `implicit-self` remains a low-level direct-call path, and `delegated` stays dormant until demonstrated demand. Product principle: **one launch path, one provenance promise**.

### Target metadata is an atomic, attributable observation
Status: Current (2026-10-23)
Why: The v0 target-data envelope is versioned, bounded UTF-8 JSON carried in the tagging input and emitted raw in the same transaction. Its stable optional core is `title`, `description`, `image`, `contentType`, `semanticType`, `publishedAt`, `language`, and `contentDigest`; application data belongs under URI-namespaced extensions. Exact bytes are signed and hashed, observations may conflict, and no ETS-operated enrichment processor or canonical mutable Target metadata is required. See [ADR-002](../../architecture/ADR-002-AUTONOMOUS-TARGET-METADATA.md).

### Launch hinges on one concept; each surface gets one job
Status: Current (2026-05-23)
Why: ETS is broad. The launch concept is "hashtags were always money" (a grab, not the full thesis). You narrow each surface, not the protocol. Funnel: grab → participate → verify → own. See 04-launch-constellation.md.

### Channel Manager added to launch scope
Status: Current (2026-05-23)
Why: The supply-side operator surface (create/own a channel) is the strongest grab and completes the funnel, filling the channel-operator audience gap (was CLI-only). Flips channel_admin_dashboard from not_launch_scope → launch_scope. v1 surface scope TBD. Tracked as ets-3ip4.8.

### Explorer is the proof surface, built first
Status: Current (2026-05-23)
Why: Reframed from token-forward to provenance-first ("who tagged what, with what, where, why"); tokenization shown as provenance event, not a trading terminal. Built first because it's the validation instrument for every other surface.

### No protocol processors; apps are optional adapters
Status: Current (2026-11-24)
Why: The ets-ount epic removed the ETS Core Processor, `ETS_PROCESSOR_KEY`, `EVENT_PROCESSOR_ROLE`, the enrichment contract functions, and the swap relay. Target data now reaches the graph only through the tagging transaction (`TargetDataObserved`), so no ETS-operated service is a protocol dependency. The Constitution drops its required "Layer 2" infrastructure layer. Launch surfaces are classified as protocol (ets-core), indexing (subgraph), or optional app adapter (Channel API, t4.ag, Tagscan, Tagcaster, Channel Manager, Launch Shell) in launch-truth.json. Supersedes the "processors" infrastructure line in earlier canon. See the [Autonomous Target Data spec](../../architecture/AUTONOMOUS-TARGET-DATA-SPEC.md) §12.

### Channel API parked; Tagcaster writes onchain directly
Status: Current (2026-11-27)
Why: The channel contract already enforces what matters (policy limits, fee ceilings, replay protection, deadlines, signatures, attribution), and any address may submit a signed request. The offchain Channel API adds relaying, quotes, an operation ledger, discovery documents, and x402 paid tagging. Only x402 is unique, and no one is asking for it yet. It would be a third always-on ETS-operated service, never run in production, with no caller besides Tagcaster. It is parked: the code stays, nothing is deployed, and it is not in launch scope. It returns when a real integrator needs gasless or x402-paid tagging. The onchain policy plugin and settlement router are unchanged; every channel write still uses them. Tagcaster becomes the soft-launch record writer: it signs each request as the channel's authorized signer (ASSERTED attribution to the cast author) and submits it from its own wallet.

### t4.ag moved to its own repo
Status: Current (2026-12-03)
Why: t4.ag stands in for a third-party app built on ETS (ets-zpdc.30). Its own repo makes that true: it builds from vendored ABIs and reads only public surfaces (the contracts and the public data endpoint), as an outside developer would. It also keeps the app out of the public ETS repo. Tagcaster was split out the same way (ets-jzt6).
