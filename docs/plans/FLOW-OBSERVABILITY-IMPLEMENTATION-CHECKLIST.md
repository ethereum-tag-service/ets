# Flow Observability Implementation Checklist

> **Superseded (2026-11-26, `ets-jzt6`)**: See the notice in [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md). Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster. This checklist is a historical record.
>
> Execution companion to [`FLOW-OBSERVABILITY-PLAN.md`](./FLOW-OBSERVABILITY-PLAN.md) and [`FLOW-OBSERVABILITY-RECOMMENDATIONS.md`](./FLOW-OBSERVABILITY-RECOMMENDATIONS.md).  
> Created: 2026-03-03 | Status: Ready for bead breakdown

## 1. Goal

Turn current flow observability tooling into a durable monitoring and notification service with:
- one canonical analyzer,
- declarative flow configuration,
- truth-layer canaries,
- Temporal singleton guardrails,
- alert-ready event contracts.

## 2. Definition of Done (Program-Level)

All items below are true:
1. All flow verdicts are produced by a single canonical analysis engine.
2. Analyzer behavior is driven by `flows.json` (not hardcoded thresholds).
3. Canary probe is live for Flow 1 and included in verdict confidence.
4. Temporal singleton guardrail is active for known long-lived workflows.
5. Notification events are stable, deduped, and evidence-rich.
6. Dashboard/CLI/notifier consume the same analyzer output contract.

## 3. Checklist (Bead-Ready)

Use one bead per checkbox unless noted otherwise.

- [ ] **CHK-01: Canonical analyzer module extracted**
  - Scope: Move flow verdict logic into one shared module/script boundary.
  - Deliverable: canonical analyzer callable by CLI + dashboard + notifier path.
  - Acceptance:
    - No duplicate verdict logic remains in separate consumers.
    - Existing flow-analysis fixtures still pass.
    - A new contract test validates analyzer output schema.

- [ ] **CHK-02: `flows.json` created for Flow 1**
  - Scope: Add `scripts/ets-status/config/flows.json` with Flow 1 mapping, thresholds, dependency list.
  - Deliverable: analyzer loads Flow 1 config from file.
  - Acceptance:
    - Behavior matches current Flow 1 verdicts for existing fixtures.
    - Threshold values are no longer hardcoded in analyzer code.
    - Invalid config fails fast with clear error output.

- [ ] **CHK-03: Analyzer confidence model added**
  - Scope: Emit `confidence` + `confidence_reasons[]` with each flow verdict.
  - Deliverable: output contract includes confidence dimensions.
  - Acceptance:
    - Missing metrics lowers confidence.
    - Stale metrics lowers confidence.
    - Counter reset lowers confidence.
    - Partial collector failure lowers confidence.

- [ ] **CHK-04: Registry policy activation (`anomalies`, `remediation`, `not-yet-observable`)**
  - Scope: Make registries executable policy, not passive metadata.
  - Deliverable: analyzer applies anomaly rules and emits remediation hints + coverage gaps.
  - Acceptance:
    - At least one anomaly rule changes effective severity/annotation.
    - Output includes remediation references for triggered conditions.
    - Output includes explicit coverage-gaps section for non-observable signals.

- [ ] **CHK-05: Service probe masking issue fixed**
  - Scope: Prevent proxy/bootstrap failures from being overwritten by later health success.
  - Deliverable: service status model tracks probe source and failure precedence.
  - Acceptance:
    - Simulated proxy failure remains visible in final status.
    - Health success does not erase transport/setup error evidence.
    - Tests cover precedence logic.

- [ ] **CHK-06: Temporal queue counting accuracy improved**
  - Scope: Replace or harden limited-count list queries.
  - Deliverable: counts are either accurate or explicitly marked as sampled/partial.
  - Acceptance:
    - Output indicates counting method (`exact|sampled`).
    - No silent undercount behavior.
    - Guardrail metrics remain available under degraded Temporal access.

- [ ] **CHK-07: Temporal singleton guardrail implemented**
  - Scope: Add probes for known long-lived singleton workflows.
  - Deliverable: history event count + replay-timeout streak in status output.
  - Acceptance:
    - Warning and critical thresholds configurable.
    - Guardrail signal impacts flow severity/confidence.
    - Incident-style fixture covers replay-timeout escalation.

- [ ] **CHK-08: Flow 1 canary probe implemented**
  - Scope: Inject and track synthetic end-to-end tagging work.
  - Deliverable: canary latency + timeout status in analyzer input/output.
  - Acceptance:
    - Canary jobs are tagged and excluded from user analytics.
    - Canary timeout triggers critical signal independent of counter snapshots.
    - Canary success path is visible in status timeline.

- [ ] **CHK-09: Notification event schema finalized**
  - Scope: Define versioned notification contract for Slack/PagerDuty/email adapters.
  - Deliverable: `flow_alert_event` schema with incident key + evidence payload.
  - Acceptance:
    - Event includes flow id, verdict, severity, confidence, triggered thresholds, remediation hints.
    - Stable dedupe key prevents alert spam on unchanged incidents.
    - Schema versioning strategy documented.

- [ ] **CHK-10: Alert lifecycle + dedupe implementation**
  - Scope: Add open/update/resolve lifecycle semantics.
  - Deliverable: notification engine that only emits meaningful state transitions.
  - Acceptance:
    - Repeated identical conditions do not generate duplicate alerts.
    - Recovery emits explicit resolve notification.
    - Manual silence window is supported.

- [ ] **CHK-11: Dashboard aligned to canonical analyzer**
  - Scope: Remove independent verdict logic from `apps/ets-dashboard`.
  - Deliverable: dashboard renders analyzer output directly.
  - Acceptance:
    - Dashboard verdict always matches CLI verdict for same input window.
    - Dashboard displays confidence and key evidence.
    - Legacy computation path removed.

- [ ] **CHK-12: End-to-end reliability test suite expanded**
  - Scope: Add integration tests for collector + analyzer + notifier edges.
  - Deliverable: fixture matrix for healthy, partial, stale, reset, and incident modes.
  - Acceptance:
    - Tests include partial outage with degraded confidence.
    - Tests include proxy/setup failure visibility.
    - Tests include canary timeout and singleton-guardrail incidents.

## 4. Suggested Bead Ordering

1. CHK-01
2. CHK-02
3. CHK-03
4. CHK-05
5. CHK-06
6. CHK-07
7. CHK-08
8. CHK-09
9. CHK-10
10. CHK-11
11. CHK-04
12. CHK-12

Rationale: establish a stable analysis core first, then harden signal quality, then add notification semantics, then finalize policy wiring and full reliability coverage.

## 5. Bead Template (Copy/Paste)

Use this template for each checklist item:

```md
Title: [CHK-XX] <short task title>

Context:
- Parent docs:
  - docs/plans/FLOW-OBSERVABILITY-PLAN.md
  - docs/plans/FLOW-OBSERVABILITY-RECOMMENDATIONS.md
  - docs/plans/FLOW-OBSERVABILITY-IMPLEMENTATION-CHECKLIST.md

Scope:
- <concrete code/config/docs touched>

Out of Scope:
- <explicitly excluded work>

Acceptance Criteria:
1. <criterion 1>
2. <criterion 2>
3. <criterion 3>

Validation:
- <tests/commands to run>

Artifacts:
- PR: <url>
- Notes: <incident links / screenshots / logs>
```

## 6. Tracking Notes

- Keep this checklist as the single roll-up tracker for the initiative.
- Link each bead and PR back to its `CHK-XX` identifier.
- Do not mark items complete until PR merge + validation evidence is attached.
