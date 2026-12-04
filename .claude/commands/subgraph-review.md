# Subgraph Review

Review subgraph code against The Graph best practices.

## Usage

```
/subgraph-review [scope]
```

**Scope options:**
- `all` - Full review of apps/data-api/
- `mappings` - Review mapping handlers only
- `schema` - Review schema.graphql only
- `<file>` - Review specific file

---

## The Graph Best Practices Checklist

### 1. Minimize eth_calls (CRITICAL)

eth_calls are the #1 performance killer. Each call takes 100ms+ and runs serially.

**Anti-pattern: Thin events requiring eth_calls**
```typescript
// BAD: Event only emits ID, handler must fetch all data
export function handleTargetCreated(event: TargetCreated): void {
  const contract = ETSTarget.bind(event.address);
  const targetCall = contract.try_getTargetById(event.params.targetId); // SLOW
  // ...use targetCall.value.targetURI, etc.
}
```

**Pattern: Fat events with all data**
```typescript
// GOOD: Event emits all needed data
export function handleTagCreated(event: TagCreated): void {
  const tag = new Tag(event.params.tagId.toString());
  tag.machineName = event.params.machineName;  // From event
  tag.creator = event.params.creator;          // From event
  tag.channel = event.params.channel;          // From event
  tag.save();
}
```

**When eth_calls are unavoidable:**
1. Cache results - only call if entity doesn't exist in store
2. Declare calls in manifest for parallel execution (specVersion >= 1.2.0)
3. Use `try_` functions to handle reverts gracefully

```yaml
# subgraph.yaml - declared eth_calls run in parallel
calls:
  ERC20.symbol: ERC20[event.address].symbol()
```

### 2. Use @derivedFrom for Relationships

**Anti-pattern: Storing arrays**
```graphql
# BAD: Array grows unbounded, slows indexing
type User @entity {
  id: ID!
  taggingRecords: [TaggingRecord!]!  # Array stored on entity
}
```

**Pattern: Derived relationships**
```graphql
# GOOD: Computed at query time, no storage overhead
type User @entity {
  id: ID!
  taggingRecords: [TaggingRecord!]! @derivedFrom(field: "tagger")
}

type TaggingRecord @entity {
  id: ID!
  tagger: User!  # Foreign key reference
}
```

### 3. Use Immutable Entities

Mark entities that never change after creation:

```graphql
# Blockchain events are immutable - flag them
type TagCreatedEvent @entity(immutable: true) {
  id: ID!
  tagId: BigInt!
  timestamp: BigInt!
}
```

Benefits: No update checks, faster queries.

### 4. Use Bytes for IDs

```typescript
// BAD: String concatenation
const id = event.transaction.hash.toHexString() + "-" + event.logIndex.toString();

// GOOD: Bytes concatenation
const id = event.transaction.hash.concatI32(event.logIndex.toI32());
```

### 5. Time-Series and Aggregations

For analytics data, pre-compute metrics:

```graphql
type DailyTagStats @entity(timeseries: true) {
  id: Int8!
  timestamp: Timestamp!
  tagCount: BigInt!
  taggingRecordCount: BigInt!
}
```

### 6. Data Pruning

For apps that don't need deep history:

```yaml
indexerHints:
  prune: auto  # Or specific block count
```

### 7. Avoid Double-Fetching

**Anti-pattern:**
```typescript
// BAD: ensure() fetches, then update() fetches again
export function updateTarget(targetId, event): Target {
  const target = ensureTarget(targetId, event);  // eth_call here
  const contract = ETSTarget.bind(event.address);
  const targetCall = contract.try_getTargetById(targetId);  // DUPLICATE eth_call!
}
```

**Pattern: Single fetch with update path**
```typescript
// GOOD: Load from store first, only fetch if missing
let target = Target.load(targetId.toString());
if (target === null) {
  // Only fetch if truly missing
}
// Update using event data, not another eth_call
```

---

## Review Process

### Step 1: Identify eth_calls
```bash
grep -rn "\.bind\|\.try_" apps/data-api/src/
```

For each eth_call found:
- [ ] Is it avoidable by emitting data in the event?
- [ ] Is it cached (only called when entity missing)?
- [ ] Can it be declared in manifest for parallel execution?

### Step 2: Check Event Design
For each event handler:
- [ ] Does the event emit all data needed by the handler?
- [ ] If not, document what contract changes would make it "fat"

### Step 3: Review Schema
- [ ] Are arrays avoided (use @derivedFrom)?
- [ ] Are immutable entities flagged?
- [ ] Are IDs using Bytes where possible?

### Step 4: Check for Double-Fetching
- [ ] Does ensure() + update() pattern cause duplicate eth_calls?
- [ ] Can update handlers use event data instead of re-fetching?

---

## ETS-Specific Findings (as of 2026-01)

### Fat Events (Good)
| Event | Contract | Data Emitted |
|-------|----------|--------------|
| TagCreated | ETSToken | tagId, originalInput, displayVersion, machineName, creator, channel, timestamp |
| TargetEnriched | ETSTarget | targetId, enrichedBy, schemaVersion, payloadHash, payload |
| TagCoinDeployed | ETSToken | tagId, coinAddress |

### Thin Events (Need Migration)
| Event | Contract | Currently Emits | Should Emit |
|-------|----------|-----------------|-------------|
| TargetCreated | ETSTarget | targetId | + targetURI, createdBy |
| TaggingRecordCreated | ETS | taggingRecordId | + tags[], targetId, recordType, channel, tagger |
| TaggingRecordUpdated | ETS | taggingRecordId, action | + tags[] (current state) |
| ChannelAdded | ETSAccessControls | channel | + name, owner, creator |

### eth_call Hotspots
| File | Function | Calls | Priority |
|------|----------|-------|----------|
| Channel.ts | ensureChannel | 5 calls | HIGH |
| TaggingRecord.ts | ensureTaggingRecord | 1 call | HIGH |
| TaggingRecord.ts | updateTaggingRecord | 1 call (duplicate!) | HIGH |
| Target.ts | ensureTarget | 1 call | MEDIUM |
| Target.ts | updateTarget | 1 call (duplicate!) | MEDIUM |
| GlobalSettings.ts | ensureGlobalSettings | 3 calls (cached) | LOW |

---

## Output Format

```markdown
## Subgraph Review: [scope]

### eth_call Analysis
| Location | Call | Avoidable? | Fix |
|----------|------|------------|-----|
| ... | ... | ... | ... |

### Schema Issues
- [ ] Issue 1
- [ ] Issue 2

### Recommendations
1. Priority 1: ...
2. Priority 2: ...

### Contract Changes Required
| Event | Fields to Add | Gas Impact |
|-------|---------------|------------|
| ... | ... | ... |
```

---

## Sources

- [Avoid eth_calls](https://thegraph.com/docs/en/subgraphs/best-practices/avoid-eth-calls/)
- [9 Optimization Tips](https://thegraph.com/blog/subgraph-optimization-tips/)
- [Event-Driven Development](https://thegraph.com/blog/event-driven-development-unlocking-optimized-dapps-and-subgraphs/)
- [Reduce eth_calls Blog](https://thegraph.com/blog/improve-subgraph-performance-reduce-eth-calls/)
- [Avoiding Large Arrays](https://thegraph.com/blog/improve-subgraph-performance-avoiding-large-arrays/)
