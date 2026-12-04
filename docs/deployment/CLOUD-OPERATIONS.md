<!-- last-reviewed: 2026-11-24 -->
# Cloud Operations (superseded)

This runbook described deploying and operating the ETS Core Processor on
Fly.io and Temporal Cloud. The processor was deleted in `ets-ount.12`: target
metadata now travels inside the tagging transaction and is emitted as a
`TargetDataObserved` event, so no ETS-operated cloud service sits on the
protocol write or read path.

| You want to | Go to |
| ----------- | ----- |
| Remove the processor's remaining Fly apps, secrets, DynamoDB table, keys, and wallets | [ETS-CORE-PROCESSOR-DECOMMISSION.md](ETS-CORE-PROCESSOR-DECOMMISSION.md) |
| Understand how target data reaches the graph now | [Autonomous Target Data spec](../architecture/AUTONOMOUS-TARGET-DATA-SPEC.md) |
| Deploy contracts or the subgraph | [DEPLOYMENT-GUIDE.md](DEPLOYMENT-GUIDE.md) |
| Deploy or operate Tagcaster | Tagcaster is an external app adapter: github.com/ethereum-tag-service/tagcaster |
| Operate the Channel API | [docs/runbooks/channel-api/](../runbooks/channel-api/) |

The previous content is in Git history:
`git show c2b9a8a8:docs/deployment/CLOUD-OPERATIONS.md`.
