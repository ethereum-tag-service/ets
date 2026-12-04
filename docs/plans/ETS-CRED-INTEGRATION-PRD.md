# ETS — Delegated Credential Integration PRD

**Date**: 2026-05-13  
**Status**: Draft / Summary PRD  
**Context**: Evaluate a Cred-like delegated credential layer for ETS apps and infrastructure

> **Superseded framing (2026-11-24, `ets-ount`)**: This draft predates the removal of the ETS Core Processor. Its "Layer 2 (Infrastructure)" and "enrichment worker" options no longer exist as protocol surfaces. Under the [no-protocol-processor rule](../architecture/ETS-PROTOCOL-CONSTITUTION.md#no-protocol-processors), private-source metadata collection is an optional application adapter that composes target data before the tagger signs ([spec §12.1](../architecture/AUTONOMOUS-TARGET-DATA-SPEC.md#121-optional-application-adapters--what-they-may-do)). `METADATA-EXTRACTION.md` is now a superseded notice.

## External Reference

- `https://www.cred.ninja/` — checked 2026-05-13
- Public positioning at time of review: self-hosted OAuth credential delegation for agents, short-lived access tokens, refresh tokens retained in a vault, cryptographic delegation receipts, revocation, and provider adapters such as GitHub, Slack, Notion, Linear, and Google.

## 1. Overview

ETS has a growing set of offchain agents and services that need to read external systems:

- private GitHub repositories
- Linear issues
- Notion docs
- Slack context
- other OAuth-backed knowledge sources

Today, ETS mostly assumes environment-level credentials or provider-specific API keys. That works for system-owned integrations, but it is weak for user-scoped or channel-scoped access where consent, revocation, and auditability matter.

This PRD proposes a **Cred-like delegated credential layer** for ETS offchain components. The core idea is simple:

1. A user or channel operator grants OAuth consent to a broker.
2. ETS agents request short-lived access tokens from that broker.
3. Refresh tokens stay outside agent runtimes.
4. ETS continues to use its own protocol-native authorization for any tag write.

This is an **application/infrastructure feature**, not a protocol primitive.

## 2. Problem

ETS needs a safer pattern for private-source integrations.

Current gaps:

- no standard way for ETS agents to access private third-party data on behalf of a user or channel
- long-lived secrets are operationally risky
- revocation is provider-specific and inconsistent
- audit trails for delegated offchain reads are weak or absent
- private-source reads can become entangled with ETS write provenance if the boundaries are not explicit

Without a delegation layer, enterprise or user-scoped ETS workflows either remain impossible or require brittle secret-sharing patterns.

## 3. Goals

- Let ETS agents read OAuth-backed systems with explicit user or channel consent.
- Keep refresh tokens and durable provider credentials out of agent runtimes.
- Preserve a strict separation between:
  - offchain source access
  - ETS tagging authorization
  - ETS provenance
- Support revocation, scope minimization, and auditability.
- Enable narrow first-party integrations before generalizing.

## 4. Non-Goals

- Replacing ETS protocol provenance with offchain OAuth evidence.
- Adding OAuth/provider logic to ETS Layer 1 contracts.
- Publishing private source data into the public ETS graph by default.
- Replacing existing system-owned API key integrations on day one.
- Building a universal IAM platform for every ETS service.

## 5. Product Thesis

Delegated credentials are useful in ETS when the system needs to answer:

- "What may this agent read?"
- "Who granted that access?"
- "Can it be revoked immediately?"
- "Can we prove which delegated access event happened before a tag suggestion or downstream action?"

They are **not** useful for replacing ETS answers to:

- "Who tagged?"
- "What consent strength was recorded onchain?"
- "Who paid?"

Those remain ETS-native concerns.

## 6. Where This Fits In ETS

Per the Protocol Constitution, this belongs above the protocol layer:

- **Layer 3 (Apps)**: best fit for user/channel-facing integrations, private-source assistants, enterprise workflows, content operations, and approval flows
- **Layer 2 (Infrastructure)**: acceptable for target enrichment or worker-side metadata collection
- **Layer 1 (Protocol)**: out of scope

Relevant internal references:

- `docs/architecture/ETS-PROTOCOL-CONSTITUTION.md`
- `docs/plans/ETS-CHANNEL-API-IMPLEMENTATION-PLAN.md`
- `docs/architecture/METADATA-EXTRACTION.md`
- `apps/marketing-agent/README.md`

## 7. Primary ETS Use Cases

### 7.1 Private-source tagging assistants

A channel operator connects GitHub, Linear, or Notion to a delegated credential broker. An ETS agent reads private context, proposes tags, and then submits tagging actions through the Channel API using ETS-native authorization.

### 7.2 Private target enrichment

An enrichment worker reads metadata from private repositories, internal docs, or authenticated APIs. The system stores only the minimum safe metadata needed for internal workflows or redacted public views.

### 7.3 Marketing and ops workflows

The marketing agent or related tooling reads GitHub, Slack, or Notion using delegated credentials instead of broad static secrets. Approval steps can remain human-controlled.

### 7.4 Enterprise channel integrations

A company-operated ETS channel uses delegated credentials to tag internal work objects such as issues, docs, or CRM records without giving agents long-lived access to those systems.

## 8. Core Requirements

### 8.1 Security

- refresh tokens never live in ETS agent processes
- delegated access tokens are short-lived
- scopes are explicit and minimal
- access is revocable without redeploying ETS services
- audit events or receipts exist for every delegation

### 8.2 Data boundary

- private-source content must not be written into the public graph by default
- logs and ledgers store receipt IDs, hashes, or metadata summaries, not raw provider tokens
- ETS write paths continue to avoid persistence of raw sensitive auth artifacts

### 8.3 Authorization boundary

- a delegated provider credential may authorize a **read**
- it does not authorize an ETS **write**
- ETS writes still require Channel API policy, tagger signature, delegation, or direct wallet submission according to the existing attribution model

## 9. Proposed Architecture

### 9.1 Components

- **Delegated credential broker**: self-hosted service or Cred itself
- **Provider adapters**: GitHub, Linear, Notion, Slack, Google, others
- **ETS client wrapper**: thin internal SDK for requesting delegated tokens
- **ETS workers/apps**: marketing agent, enrichment workers, channel-specific agents
- **Observability hooks**: receipt IDs, provider, scope set, actor, and correlation IDs

### 9.2 Request flow

1. User or channel operator connects a provider account through the broker.
2. Broker stores durable provider credentials securely.
3. ETS agent requests delegated access for a specific provider and scope.
4. Broker returns a short-lived token plus a delegation receipt or audit identifier.
5. Agent reads the third-party system.
6. If the agent wants to write to ETS, it must separately use ETS-native authorization.

### 9.3 Boundary rule

The broker is a source-access system.  
The Channel API is a write-authorization system.  
They may be chained in one workflow, but they are not interchangeable.

## 10. Protocol Fit Assessment

Using the ETS decision framework:

1. **Primitive**: No. This is not a protocol primitive; it belongs in apps or infrastructure.
2. **Sovereignty**: Positive if users and channel operators can grant and revoke access explicitly.
3. **Provenance**: Safe only if OAuth delegation is not confused with ETS attribution or sponsor provenance.
4. **Access**: Mixed. It opens private integrations, but those integrations are necessarily permissioned at the provider edge.
5. **Sustainability**: Reasonable if introduced with a narrow provider set and a thin ETS abstraction.
6. **Simplicity**: Good only if ETS adopts this as a small boundary service, not as protocol logic.

## 11. Recommended First Slice

Start with a read-only integration that proves the boundary model without overreaching.

### Option A — GitHub for private-source enrichment

- connect a GitHub account or GitHub App installation through the broker
- let an ETS worker read repository metadata or issue/PR context
- store only safe derived metadata
- do not automatically write private source content onchain

### Option B — GitHub or Linear for channel-scoped tag suggestion

- read private issues or PRs
- generate tag suggestions
- require a separate ETS write authorization step for any accepted tag action

**Recommendation**: start with Option B if the goal is to validate end-user value, or Option A if the goal is to validate infrastructure and security posture first.

## 12. Explicit Risks

- accidental leakage of private-source data into public ETS records
- pressure to treat OAuth consent as equivalent to ETS tagging consent
- over-coupling ETS services to a single external credential vendor
- scope creep into a broad internal auth platform
- operational burden from provider-specific OAuth behavior

## 13. Guardrails

- keep a provider-agnostic ETS interface around any broker integration
- log broker receipt identifiers, never raw provider credentials
- keep public graph writes redacted, hashed, or opt-in where private sources are involved
- require ETS-native write authorization on every tagging action
- start with one or two providers only

## 14. Success Criteria

- at least one OAuth-backed provider works end-to-end with revocation and auditable delegation
- no long-lived provider refresh tokens exist in ETS agents
- at least one ETS workflow uses delegated reads and separate ETS write authorization
- observability can correlate a delegated read event with downstream ETS workflow activity
- private-source data does not leak into public outputs unintentionally

## 15. Open Questions

- Should ETS self-host a broker, adopt Cred directly, or define a broker interface and defer the implementation choice?
- Which provider delivers the best first validation: GitHub, Linear, or Notion?
- Which ETS service should integrate first: channel-specific agent, target enrichment, or marketing agent?
- What minimum redaction model is required before any private-source-derived metadata can be persisted?
- Do we want broker receipt IDs surfaced in observability only, or also in internal operation records?

## 16. Recommendation

Proceed with a **small, app-layer pilot**.

The best fit is a Cred-like delegated credential pattern used for **private-source reads**, while all ETS writes remain governed by the existing Channel API and provenance model. This improves sovereignty, security, and enterprise usefulness without polluting the protocol with OAuth concerns.
