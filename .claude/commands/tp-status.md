# TP Status Command

## Temporal Processor Health & Status Check

This command provides a quick health check of the Temporal Processor on Fly.io.

### 1. **Check Fly.io Machine Status**

```bash
flyctl status --app ets-temporal-processor-staging
```

Report:
- Machine state (started/stopped/failed)
- Current version
- Region
- Uptime

### 2. **Check Temporal Task Queue**

```bash
temporal task-queue describe --env staging --task-queue ets-workflows-staging
```

Report in table format:

| Metric | Value | Status |
|--------|-------|--------|
| Activity Backlog | X | ✅ Healthy (<100) / ⚠️ Building / 🔴 Critical (>500) |
| Backlog Age | Xh Xm | ✅ Fresh (<1h) / ⚠️ Stale / 🔴 Critical (>6h) |
| Backlog Rate | X/sec | ✅ Draining (negative) / ⚠️ Stable / 🔴 Growing |
| Dispatch Rate | X/sec | ✅ Active (>0.1) / 🔴 Stalled (0) |
| Workflow Poller | X ago | ✅ Active (<1min) / 🔴 Stalled |
| Activity Poller | X ago | ✅ Active (<1min) / 🔴 Stalled |

### 3. **Check Recent Logs for Errors**

```bash
flyctl logs --app ets-temporal-processor-staging --no-tail | tail -100
```

Scan for:
- `error` or `Error` or `ERROR`
- `ENOENT` (checkpoint issues)
- `failed` or `Failed`
- `timeout` or `Timeout`

Report any errors found in last 100 log lines.

### 4. **Check DynamoDB Checkpoint Status**

```bash
aws dynamodb scan --table-name ets-checkpoints --region us-west-2 --output json | jq '.Items[] | select(.pk.S | startswith("stream")) | {stream: (.pk.S | split("#") | "\(.[3]):\(.[4])"), block: .lastProcessedBlock.S, updated: .lastUpdated.S, version: .version.N}'
```

Report in table format:

| Stream | Block | Last Updated | Version | Status |
|--------|-------|--------------|---------|--------|
| ETSTarget:TargetCreated | 36,328,042 | 2m ago | 1 | ✅ Active |
| ETSTarget:EnrichTargetRequested | 36,328,300 | 5m ago | 1 | ✅ Active |
| ETSToken:TagCreated | 36,328,305 | 1m ago | 1 | ✅ Active |

Health indicators:
- ✅ Active: Updated within last 10 minutes
- ⚠️ Stale: Updated 10-60 minutes ago
- 🔴 Stuck: Not updated in >60 minutes

### 5. **Check Running/Failed Workflows**

```bash
temporal workflow list --env staging --query "ExecutionStatus = 'Running'" --limit 5
temporal workflow list --env staging --query "ExecutionStatus = 'Failed'" --limit 5
```

Report:
- Count of running workflows
- Count of failed workflows (if any, list workflow IDs)

### 6. **Summary Output Format**

```
═══════════════════════════════════════════════════════════
  TEMPORAL PROCESSOR STATUS - Staging
═══════════════════════════════════════════════════════════

  Machine:     287e121fe57e38 (v40) ✅ Running
  Region:      sjc
  Uptime:      2h 15m

  ┌─────────────────────────────────────────────────────┐
  │ Task Queue Health                                   │
  ├─────────────────┬───────────┬───────────────────────┤
  │ Activity Backlog│    539    │ ⚠️ Draining           │
  │ Backlog Age     │  15h 31m  │ 🔴 Critical           │
  │ Backlog Rate    │ -0.03/sec │ ✅ Draining           │
  │ Dispatch Rate   │  0.95/sec │ ✅ Active             │
  │ Workflow Poller │   1s ago  │ ✅ Connected          │
  │ Activity Poller │  36s ago  │ ✅ Connected          │
  └─────────────────┴───────────┴───────────────────────┘

  ┌─────────────────────────────────────────────────────┐
  │ DynamoDB Checkpoints                                │
  ├──────────────────────────┬──────────┬───────────────┤
  │ ETSTarget:TargetCreated  │ 36328042 │ ✅ 2m ago     │
  │ ETSTarget:EnrichTarget   │ 36328300 │ ✅ 5m ago     │
  │ ETSToken:TagCreated      │ 36328305 │ ✅ 1m ago     │
  └──────────────────────────┴──────────┴───────────────┘

  Workflows:   12 running, 0 failed

  Recent Errors: None in last 100 lines

═══════════════════════════════════════════════════════════
```

### Health Thresholds

| Metric | ✅ Healthy | ⚠️ Warning | 🔴 Critical |
|--------|-----------|------------|-------------|
| Activity Backlog | <100 | 100-500 | >500 |
| Backlog Age | <1h | 1-6h | >6h |
| Backlog Rate | negative | ~0 | positive |
| Dispatch Rate | >0.1/sec | 0.01-0.1 | 0 |
| Poller Last Seen | <1min | 1-5min | >5min |
| Failed Workflows | 0 | 1-5 | >5 |
| Checkpoint Age | <10min | 10-60min | >60min |

### Quick Troubleshooting

If status shows issues:

1. **Pollers stalled** → Restart: `flyctl machine restart -a ets-temporal-processor-staging`
2. **Backlog growing** → Check logs for errors, may need code fix
3. **Failed workflows** → Run `/tp-debug` to investigate specific failures
4. **Checkpoints stuck** → Check AWS credentials, DynamoDB table health, or restart TP
5. **Missing checkpoints** → Run migration script or check DynamoDB table exists

### Environment Support

Default is `staging`. For production (when available):

```bash
# Would use:
flyctl status --app ets-temporal-processor-production
temporal task-queue describe --env production --task-queue ets-workflows-production
```

### Related Commands

- `/tp-debug` - Deep dive into failed workflows (future)
- `flyctl logs --app ets-temporal-processor-staging -f` - Live log stream
- `flyctl ssh console -a ets-temporal-processor-staging` - SSH into machine
