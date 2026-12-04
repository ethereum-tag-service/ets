# ETS Project Backlog

Items for future consideration. Not actively planned or scheduled.

## Format

```yaml
- id: "#XXX"
  title: "Brief title"
  dependencies: ["#YYY"]  # optional
  estimated: "X-Y days"   # rough estimate
  summary: |
    What and why. Enough context to pick this up later.
```

---

## Backlog Items

```yaml
- id: "#555"
  title: "Explorer Global Search"
  dependencies: ["#553"]
  estimated: "3-4 hours"
  summary: |
    Add global search to Explorer for finding tags, users, channels.

- id: "#559"
  title: "Tagcaster Pro: User-Funded Tagging with Creator Rewards"
  dependencies: ["#546"]
  estimated: "3-5 days"
  summary: |
    Allow FC users to self-fund tagging to receive creator rewards.
    Extends Tagcaster with user payment flow.

- id: "#560"
  title: "Explorer Content Moderation / NSFW Filtering"
  dependencies: ["#553"]
  estimated: "2-3 days"
  summary: |
    Client-side blocklist for NSFW content, user toggle to show all.
    No centralized moderation - purely client-side filtering.

- id: "INFRA.002"
  title: "Re-enable Irys Devnet for Arweave Uploads"
  priority: LOW
  discovered_date: 2026-01-16
  estimated: "1 hour"
  summary: |
    Irys devnet (51.195.176.222:443) is unreachable, causing ETIMEDOUT errors.
    Local dev bypass added to ArweaveUploader.ts. Re-enable when Irys devnet
    connectivity is restored. Check: https://github.com/Irys-xyz or Irys Discord.
  file: "apps/temporal-processor/src/services/ArweaveUploader.ts"

- id: "#547.12"
  title: "Deterministic Subgraph Sync for Tag Promotion"
  dependencies: ["#547.10"]
  estimated: "2-3 hours"
  discovered_date: 2026-01-17
  summary: |
    Query actual tagging record count instead of denormalized counter to
    eliminate race condition where tagAppliedInTaggingRecord lags block sync.

    Current behavior: Subgraph block sync completes but counter increment
    happens in separate handler. Workflow may see stale count.

    Fix: Query `taggingRecords(where: { tags_contains: [tagId] })` and count
    results instead of relying on `tagAppliedInTaggingRecord` field.
```

---

## Future Features (Ideas Only)

```yaml
- "Configurable Smart Wallet Relayers"
- "ENS Subdomain Integration (myrelayer.ets.eth)"
- "Wagmi CLI Ignition Integration"
```
