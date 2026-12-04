# Flow Observability Recommendations

> **Superseded (2026-11-26, `ets-jzt6`)**: See the notice in [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md). Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. These recommendations are a historical record.
>
> Companion document to [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md).  
> Created: 2026-03-03 | Status: Proposed

## 1. Purpose

This document translates the strategy in [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md) into concrete implementation recommendations, priorities, and architecture decisions for a long-term monitoring and notification service.

It is intentionally opinionated about sequencing, because the current system is strong in direction but still transitional in implementation.

## 2. Current Assessment

The existing approach is a strong foundation:
- Correct north star: flow-first observability (Flow -> Failures -> Availability)
- Correct primitives: Trigger, Backlog, Resolution, Failure, Dependency
- Useful working data pipeline already in place (`ets-status.sh` -> `ets-status-extract.sh` -> JSONL)

But the implementation is not yet a durable monitoring platform:
- No ground-truth probe (canary) yet
- Key logic is hardcoded in scripts instead of fully driven by config
- Multiple consumers implement overlapping analysis logic
- Some failure semantics can be masked by probe behavior

Conclusion: strategy is long-term viable; implementation is mid-transition.

## 3. Design Principles for Next Iteration

These recommendations refine Section 8 and "Future: flows.json" in [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md).

1. Single source of truth for flow logic.
2. Flow verdicts must include confidence.
3. Monitoring must be robust to partial outages and stale signals.
4. Notification must be evidence-rich, not just severity labels.
5. Config files should be executable policy, not embedded reference blobs.

## 4. Priority Recommendations

## P0: Remove Split-Brain Analysis

Create one canonical analysis engine and reuse it everywhere (CLI, dashboard, notifier).  
Do not maintain independent verdict logic in multiple codepaths.

Why:
- Prevent conflicting operator views.
- Simplify testing and incident debugging.

## P0: Introduce a Truth Layer (Canary)

Implement the canary probe proposed in plan section 5.7 as soon as possible.

Why:
- Metrics and health checks can lie.
- A synthetic end-to-end canary gives hard truth: work completed or not.

## P0: Add Temporal Singleton Guardrail

Implement the plan section 5.8 recommendation for known long-lived workflows:
- history event count
- replay timeout streaks
- continue-as-new headroom

Why:
- This directly targets the incident class that motivated the initiative.

## P1: Move to Declarative Flows

Implement `config/flows.json` (as outlined in the plan) and drive analysis from it:
- metric mappings
- thresholds
- stall/reset rules
- dependencies
- notification hints

Why:
- Reduces hardcoded drift.
- Makes adding new flows mostly config work.

## P1: Convert Registries into Active Policy

Make these files operationally meaningful:
- `anomalies.json` should suppress, downgrade, or annotate verdicts
- `remediation.json` should map directly to alert payload guidance
- `not-yet-observable.json` should emit explicit "coverage gaps" in output

Why:
- Today these are mostly passive metadata in output.
- They should influence machine and human decisions.

## P1: Emit Confidence with Each Verdict

Output model should include:
- `verdict`
- `severity`
- `confidence` (`high|medium|low`)
- `confidence_reasons[]`

Example confidence reductions:
- missing metrics
- stale metrics
- counter reset in interval
- partial collector errors

Why:
- Operators can reason about alert quality, not just alert level.

## P2: Build Notification-Ready Contracts

Define stable alert event schema:
- unique incident key
- flow + dependency context
- threshold evidence
- suggested remediation
- dedupe/silence fields

Why:
- Needed before integrating PagerDuty/Slack/email without noisy churn.

## 5. Implementation Hazards to Address Early

These are current behaviors that should be corrected before scaling notifications:

1. Probe masking risk in service collection:
   - Proxy startup failures can be overshadowed by later successful health responses.
2. Temporal list undercount risk:
   - Queue workflow counts currently rely on limited list calls.
3. Hardcoded threshold duplication:
   - Wallet and flow thresholds duplicated in analysis code.
4. Exit-code contract mismatch:
   - Flow analysis error paths can return undocumented jq exit codes.

## 6. Proposed Sequencing (Pragmatic)

1. Canonical analyzer extraction + shared tests.
2. `flows.json` introduction for Flow 1 with zero behavior change.
3. Notification contract and alert dedupe keys.
4. Temporal singleton guardrail probes.
5. Canary probe implementation.
6. Extend declarative model to Flows 2 and 3.

This keeps momentum while reducing rewrite risk.

## 7. Success Criteria

The system should be considered long-term ready when:
- One canonical analyzer powers all surfaces.
- Alerts are generated from declarative flow definitions.
- Canary and singleton guardrails are active.
- Verdicts include confidence and evidence.
- Alert payloads include actionable remediation with low false-positive rate.

## 8. Relation to Plan

This document does not replace [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md).  
It is a companion that:
- prioritizes implementation order,
- highlights architectural risks,
- and defines readiness criteria for moving from operational tooling to durable monitoring/notification service.
