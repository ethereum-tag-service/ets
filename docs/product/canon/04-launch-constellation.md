# Launch Constellation

Status: Canon
Authority: Directional
Last Updated: 2026-11-27

<!--
FILE PURPOSE: Defines the launch surface strategy — the single concept, the markets,
the surface-to-market map, the funnel, and launch scope + priority.
EDITING RULES:
- This is strategy (directional), not current-state fact. launch-truth.json wins for current facts.
- One surface, one job. Do not let the protocol's breadth leak into every surface.
- Keep terse.
-->

## Single Launch Concept

> Hashtags were always money. We didn't invent this. We just made it visible.

One idea carries the launch. It is a grab, not a thesis. The larger truth ("ETS is a
shared, public tagging graph you can read, verify, and build on") is real and durable,
but it does not grab a cold audience. The grab opens the door; the graph keeps them.

Every surface expresses the one concept in its own verb. The protocol stays broad;
each surface gets exactly one job.

## The Funnel

The surfaces form one arc, not a menu:

1. **Grab** — the money hook lands. (Launch Shell, t4.ag)
2. **Participate** — act on it. (t4.ag mint, Tagcaster cast)
3. **Verify** — prove it's real. (Explorer)
4. **Own** — operate the machine. (Channel Manager)

A speculator gets grabbed and mints. A builder/skeptic gets grabbed, verifies on the
Explorer that there's substance, and converts to operating a channel. Same hook, different
conversions.

## Markets → Surfaces

| Surface | Market | Job | Verb |
|---|---|---|---|
| Launch Shell | everyone, 10 seconds | front door: one concept, route to the right door | understand |
| t4.ag | speculators / degens | mint a tag into a coin | participate |
| Tagcaster | Farcaster-native / social | hashtagged casts become onchain records | flow |
| Explorer | builders / evaluators / skeptics | browse & verify the tagging graph | prove |
| Channel Manager | builders / operators / degen-operators | create & own a channel | own |
| Channel API (parked 2026-11-27) | agents (consumption) | payable, discoverable write primitive | integrate |

Notes:
- **t4.ag owns the token energy.** Speculation, the kinetic "hashtags were money" voice,
  the trade action — all belong here. No other surface competes for it.
- **Explorer is the proof surface, not a trading terminal.** Evidentiary in form. It shows
  tokenization as a provenance *event* (proof the money claim is true), never as a market
  invitation. No fee leaderboards, no "trade now" heroes, no empty-testnet charts. Its
  primary conversion CTA is "create a channel" → Channel Manager.
- **Channel Manager is the supply side and the strongest grab.** "Own the machine that makes
  the coins" out-grabs "use the machine." It is where the degen and builder markets converge
  on a single act: launch a channel. It is green pastures — no operator UX precedent for an
  onchain tagging protocol exists.
- **Channel Manager is not agentic (v1).** It is the human control surface for operators who
  want to create a channel and *point agents at it*. Agents write to the channel contract
  directly; the Channel Manager is where humans configure what agents write into.

## Launch Scope + Priority

Foundation (live): ets-core (protocol) and the subgraph (its deterministic
index). Nothing else is a protocol dependency.

Live app: t4.ag, an external app in its own repo
(github.com/ethereum-tag-service/t4ag) that reads the public data
endpoint. The Channel API is parked (`parked` in
launch-truth.json, decision 2026-11-27): code retained, not deployed, not in
launch scope. t4.ag and every other surface are optional app adapters. The ETS Core Processor was removed
(ets-ount.12, decision 2026-11-24).

Launch surfaces to build/finish — ranked (confirmed 2026-05-23):
1. **Explorer** — build first. It is the proof surface AND the validation instrument: once
   it's in place, every other surface is easier to validate (you can see what each writes to
   the graph). Already substantially built; reorient to provenance-first per the pass in flight.
2. **Tagcaster** — content engine. Fills the Explorer's graph with real records instead of
   testnet junk. Real content lands when Tagcaster runs. Tagcaster is an external app
   adapter: github.com/ethereum-tag-service/tagcaster.
3. **Channel Manager** — strongest grab, green pastures, completes the funnel, fills the
   channel-operator audience gap (currently CLI-only). Officially in launch scope; surface
   scope TBD. Highest strategic value, heaviest build.
4. **Launch Shell** — front door. Ties the others together under one URL; naturally last
   because it routes to surfaces that must exist first. Still P1 (the canonical share URL).

Out of scope (unchanged): mainnet, mainnet x402 / x402scan, automatic minting, gasless/paymaster.

## Claim-Boundary Changes This Decision Forces

Adding the Channel Manager flips a current launch-truth boundary. Committed 2026-05-23:
- `protocol_model.operator_surface.channel_admin_dashboard`: `not_launch_scope` → `launch_scope`.
- Revised: the dashboard is in scope but not yet live — do not imply it exists until shipped.
- `operator_surface` gains a GUI alongside the CLI.
- Tracked as bead `ets-3ip4.8`.

These edits propagate to `launch-truth.json`, `02-decision-log.md`, `03-roadmap-now-next-later.md`,
and `surface-inventory.json` (which is stale — missing channel-api and channel-manager).

## The One Principle

You do not narrow the protocol. You narrow each surface. ETS is allowed to be broad —
registry, coins, agents, social, operators. The launch is focused because each surface
picks one job and the front door picks one concept.
