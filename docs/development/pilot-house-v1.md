<!-- last-reviewed: 2026-11-14 -->
# Pilot House v1 ETS cutover policy

This is the one-way `br` to `bd` cutover policy for `bd-1tm.6.6`. The pilot
authorized moving ETS tracker authority to `bd` on 2026-11-14 and explicitly
waived a `br` restore routine. The historical `br` store remains an owner-only,
read-only archive at
`/data/backups/pilot-house/ets-br-oneway-20261114.TZeuI5/.beads`; it is never
dual-written. This does not authorize a deployment or onchain transaction.

## Configuration boundary

`.pilot-house/project.yaml` was removed on 2026-11-24: ETS work now runs
through native Claude Code skills (`/loop /epic-pilot <epic-id>`), not Pilot
House. It bound the parity-checked imported graph ID
`98d445a4-00b0-4774-a26e-aec4aadf2d63`. The graph lives in the main Git
worktree and is discovered by other worktrees through Git's common directory.
`.beads/` is ignored by Git; native backup and journal receipts live outside
the repository.
The Git PR untracks the ten historical `.beads` paths; it does not remove
their owner-only archive. Cutover order is: merge the PR, move the clean
main checkout's old `.beads` directory intact to the backup area, fast-forward
`stage`, copy the imported `bd` graph into the vacant path, verify
`bd context` from the main checkout and an older worktree, then run native
backup and PH doctor. Keep the main checkout on post-cutover commits: checking
out an older branch could restore tracked `br` files over the live graph.
The integration ref is `refs/heads/main`, and PRs must target `main` under
the current branch-rule workflow. The machine owns
`~/.config/pilot-house/projects/ets-v1.yaml`; it contains paths and a secret
*reference*, never a token value. One v1 worker root is configured at
`<projects-root>/ets-v1-worker-worktrees`. Older worktree roots are untouched.

Autonomous merge is off. The four required universal GitHub Actions contexts
are `Validate Branch Rules`, `Verify / Detect Changes`, `Verify / Lint`, and
`Verify / Build`, bound to the `github-actions` App. These names and App
identities must be revalidated against an exact PR SHA before enabling live
execution. The four jobs are also pinned to numeric GitHub Actions App ID
`15368`. After a successful gate, PH records a bounded per-PR matrix of
check runs and commit status contexts, including skipped optional jobs and
Vercel preview statuses, without provider descriptions or target URLs.
Path-filtered jobs (contracts, Channel API, Data API, stack tests)
may be skipped legitimately when their exact checked-in path filter does not
match the verified baseline-to-submitted-head diff. The policy now requires
each matching job to succeed on that SHA under GitHub Actions App ID `15368`;
missing, skipped, neutral, stale, or failing triggered jobs block integration.
The full baseline diff is retained across fixups, so a docs-only correction
cannot waive a contract test. `Verify / Detect Changes` remains universally
required. The input-gated `Data API Performance (Non-Blocking)` job and external
GitGuardian, Socket, and Vercel statuses remain informational, not universal
required checks. Changing `verify.yml` filters requires a matching policy
review before autonomous use.

Everything outside an explicit future low-risk path allowlist is high risk.
In particular, contract and deployment tooling in `packages/contracts`,
`packages/ets-cli`, `packages/config`, `apps/data-api`,
`infrastructure`, and `.github/workflows` must not enter autonomous merge.
`apps/data-api` is the subgraph; there is no separate `apps/subgraph` tree.
The tracked policy pins those high-risk roots so a future broad low-risk
allowlist cannot make them autonomous by accident. It currently grants *no*
low-risk paths or beads; B6 must name exact leaves and paths before enabling
autonomous merge. B4 proved the deployment/command denylist in disposable
fixtures before this cutover.

## Deployment and tracker hazards

History: on 2026-11-13, `Deploy Staging` (ID `240805767`) and `Epics workflow`
(ID `21907125`) were rechecked as `disabled_manually` on GitHub, and the policy
at that time pinned both workflows' numeric IDs, paths, and expected live states.
`deploy-staging.yml` left this repository in `ets-jzt6.3`. Its only remaining
job promoted the Fly `tagcaster-processor` staging app, and Tagcaster is an
external app adapter: github.com/ethereum-tag-service/tagcaster.

The current pin is `Epics workflow` (ID `21907125`, path
`.github/workflows/epics-workflow.yml`, state `disabled_manually`) only.
`scripts/ph-v1/operator-status.sh` checks that workflow's live state and fails
closed if it changes or cannot be read. The workflow YAML alone is not a guard. Vercel
PR previews for site and explorer are expected side effects, not a
release promotion. The latest scheduled Base Sepolia E2E checked on 2026-11-13
([run 43208951860](https://github.com/ethereum-tag-service/ets/actions/runs/43208951860),
stage SHA `00f600cd`) failed at `Validate live AgentCash discovery`; the
onchain E2E step was skipped. This uses signer secrets and is informational
here, never dispatched by PH.

The pre-commit hook no longer calls `br sync`. PH v1 does not depend on Agent
Mail and closes a child only after its reviewed PR merges. Old worktrees may
retain historical tracked `br` files; do not run `br` in them. The main
worktree holds the canonical `bd` graph. Old worktrees are excluded from PH
dispatch until refreshed from post-cutover `stage`; their older hooks are not
safe for commits. The new hook rejects staged `.beads/` paths, including
`git add -f`. Never run `bd init` over the archived SQLite directory. The
retired Fly processors and other Fly apps are unchanged.

## Hosted-service inventory and B4 rollback

For a pending or reviewed ETS PR, run `scripts/ph-v1/operator-status.sh --pr
<number>` from a shell with read-only `gh` access. It emits bounded JSON for
the PR's exact head-SHA check-run/status matrix, the pinned retired
`Epics workflow` state, and the latest scheduled Base Sepolia E2E run. The E2E result
is explicitly informational. A changed PR head, non-`stage` base, unexpected
workflow identity/state, or truncated check matrix produces `ok: false` and
exit 40; no merge or deployment is attempted. The script omits provider
descriptions and target URLs. Its fake-provider self-test is
`scripts/ph-v1/operator-status-self-test.sh`. This observation does not replace
PH's required-check/App policy or its before/after merge workflow guard.

Read-only inventory on 2026-11-11: Vercel team `ethereum-tag-service` has
`explorer` (`prj_ZwBhcPlutTQjxeNSdmJA59tZa1vL`), `ets-t4ag`
(`prj_qNXzfxK8jeS4lTpvCiK7MtHD8Pfk`), and `site`
(`prj_wRAKC5Y5WsVEHmP10Wyj2sbJAqbb`). Each had a READY preview for
`feature/ph-v1-check-matrix` at `dec19a5e` and a READY `stage` deployment at
`588608f`; both sets had a null Vercel target, not a production promotion.
Read-only Fly inventory at 2026-11-13 17:50 UTC used a short-lived token scoped
to the `personal` organization. `fly apps list --json` and per-app
`fly status --json` returned the following live state; the token file was
removed after observation. No Fly mutation was made.

| Fly app | App status | Machine state |
| --- | --- | --- |
| `ets-core-db-staging` | deployed | one started (`sjc`) |
| `ets-core-processor-staging` | suspended | one stopped (`sjc`) |
| `ets-observatory-grafana-staging` | suspended | one stopped (`ewr`) |
| `ets-observatory-prometheus-staging` | deployed | one started (`ewr`) |
| `ets-tagcaster-research` | suspended | no machines |
| `tagcaster-db-staging` | deployed | one started (`sjc`) |
| `tagcaster-processor-staging` | suspended | two stopped (`sjc`) |

The retired processors are stopped, but the two databases and Prometheus are
still started. Their state is an operator/billing consideration, not evidence
of processor RPC calls. The workflow YAML alone was not used as proof of any
live Fly app state.

To roll back the B4 policy before tracker cutover, stop any PH controller,
verify `Deploy Staging` and `Epics workflow` are still disabled on GitHub, and
revert the B4 policy change in a reviewed PR to `stage`. Removing the policy
must never re-enable those workflows. This rollback does not restore or
overwrite the live `br` store, alter Fly apps, or promote a Vercel deployment.

## Current validation and activation gates

The ETS-scoped GitHub App is installed with Contents and Pull requests write,
Checks and Actions read. The owner-only local config references its PEM file,
not a global OAuth token. PH PR #117 made Actions read conditional on the
workflow-state guard. No ambient deployer, platform, processor, or testnet
signer key belongs in a worker.

The source `.beads` directory was byte-identical to the B2 41-file checksum
manifest on 2026-11-14. The B3 conversion retains 735 non-tombstone issues,
including all 14 in-progress claims; seven tombstones and one closed DB-only
ephemeral issue remain explicitly preserved in the `br` archive. A fresh
native `bd` backup and PH doctor must pass after graph installation. PH's
disposable `bd` restore verification is a backup integrity check, not a `br`
rollback routine. No automatic rollback or dual write is permitted.
The 14 imported claims remain manual-only until explicitly reconciled; PH
ready-work scheduling does not treat them as available leaves. The pilot's
2026-11-14 one-way instruction is the cutover authorization; the operational
receipt at `/data/state/pilot-house/ets-v1-auth/b5-oneway-cutover-receipt.json`
records the exact frozen source hashes, imported graph ID, reviewed PR SHA,
merge SHA, all 14 imported in-progress bead IDs, and post-install verification
results. It is completed after merge, once the merge SHA exists.
