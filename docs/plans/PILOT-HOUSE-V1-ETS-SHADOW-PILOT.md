<!-- last-reviewed: 2026-10-30 -->
# Pilot House v1 ETS Shadow-Pilot Run Plan

> **Disposition (2026-10-30): discontinued before R2.** The sponsor chose
> to prioritize a usable worktree-per-bead PH v1 epic runner and ETS alpha
> development. The corrected R2 authorization gate is declined, not failed;
> the two earlier stopped attempts remain preserved as audit evidence. No
> R2 clone, branch, worktree, credential, tracker graph, or runtime is to be
> created under this runbook. The procedures below remain a historical account
> of the bounded pilot, not current execution instructions. Reconciliation is
> tracked by `ets-l6n9.3` and the PH program rebaseline.

## Decision and tracking

- **Pilot House phase:** `bd-1tm.4`
- **Pilot House planning bead:** `bd-1tm.4.1`
- **ETS adoption epic:** `ets-l6n9`
- **ETS planning bead:** `ets-l6n9.1`
- **Original human execution gate:** `ets-l6n9.2` (consumed by the failed
  superseded-source attempt)
- **No-Mail runbook refresh:** `ets-l6n9.6`
- **Consumed no-Mail execution gate:** `ets-l6n9.7`
- **Verification-contract amendment:** `ets-l6n9.8`
- **Matchstick fail-closed prerequisite:** `ets-l6n9.10` (merged via PR #751
  as `c98b6ff00f429f91bc73054cf74dcdaf6d85f6f1`)
- **Corrected retry human execution gate:** `ets-l6n9.9`
- **Governance remediation:** `ets-l6n9.4`
- **Pilot House remediation:** `bd-1tm.4.2`
- **Runbook truth refresh:** `ets-l6n9.5`
- **Selected product bead:** `ets-opg2.4`
- **Final reconciliation bead:** `ets-l6n9.3`
- **Plan status:** discontinued; `ets-l6n9.9` declined, R2 not authorized

Phase 3 will deliver exactly one low-risk ETS repository change through the
Pilot House v1 lifecycle. It validates the delivery controller against ETS; it
does not migrate the live ETS tracker or replace the installed Pilot House v0
plugin.

## Selected change

`ets-opg2.4` corrects the stale diagnostic text `sponsor count unchanged after
relays` in `apps/data-api/tests/perf/perf-ops.test.ts`. The replacement must
describe the current tag-coin transfer path and must not alter test behavior.

This is the best first live candidate because it is:

- real repository work already recorded from an independent PR review;
- a source-file mutation with a focused executable test, not a documentation-
  only rehearsal;
- one file and one diagnostic string, so scope drift is mechanically visible;
- behavior-neutral, reversible with one revert, and unable to deploy or mutate
  chain, database, or hosted state;
- representative of branch, worktree, claim, commit, push, PR, CI,
  exact-SHA review, merge, tracker close, resume, and cleanup controls.

The candidate is intentionally not `ets-ount.1`. The autonomous target-data
audit remains the next product-critical bead, but combining that broad audit
with the first ETS run would make workflow failures difficult to distinguish
from product-scope failures.

## Hard scope boundary

The pilot may change only:

```text
apps/data-api/tests/perf/perf-ops.test.ts
```

Controller-owned evidence and disposable tracker data live outside the product
branch. The candidate PR must not contain `.beads`, `.pilot-house`, generated
files, lockfiles, application code, schemas, mappings, contracts, deployment
configuration, or documentation.

The pilot MUST NOT:

- deploy contracts, a subgraph, an app, or infrastructure;
- use a production or testnet private key;
- call an RPC endpoint as part of the change;
- migrate, import wholesale, or write through to the live ETS `br` graph;
- install v1 over the current `ph` plugin or retire Pilot House v0;
- implement any part of `ets-ount` or alter target metadata;
- absorb another review finding into the candidate PR.

## Pinned planning baselines

These identify the reviewed plan, not a promise that `stage` will remain fixed
until execution:

| Surface | Planning identity |
| --- | --- |
| ETS integration ref | `refs/heads/stage` |
| ETS baseline | `fe7e5385c797c4be93c53de12fbb69de05144c72` |
| Pre-remediation reviewed ETS plan source | `a24c6baaf5488d32d9c4519490fd6d3163ef2ae3` |
| ETS canonical remote | `git@github.com:ethereum-tag-service/ets.git` |
| PH v1 integration ref | `refs/heads/feature/bd-1tm-pilot-house-v1` |
| Pinned PH v1 no-Mail implementation source | `f70ef3fcbc60c39bb7ce41de03c7d89a1018f4b0` |
| Pinned PH v1 binary | `/tmp/ph-v1-f70ef3f` |
| PH v1 binary SHA-256 | `1834869de0a92f7c8569771e73a123d4cbc2f79222e16e282586d9840a13f974` |
| PH v1 version | `0.0.0-bd-1tm.4.3` |
| Matchstick source binary | `<ets-checkout>/apps/data-api/binary-linux-22` |
| Matchstick version | `0.6.0` |
| Matchstick SHA-256 | `e11131536716f2a6daaa242beb7c3f89784017ba2a73128fcf80027296e80c85` |
| PH contract | `ph.v1.contract.1` |
| Tracker binary | `bd 1.3.1`, revision `c1c4b642ac1c` |
| Tracker SHA-256 | `a8f48d771b9e11eccfced4aed72923b59eda746f7a9b425e7ca1af7a51251653` |

The merge commit for the no-Mail refresh is recorded on `ets-l6n9.6`. After
this verification amendment merges, record that merge commit on `ets-l6n9.8`
and on the corrected retry gate before approval; a document cannot safely pin
its own future merge identity. Immediately before `doctor`, record the
then-current immutable SHA for `origin/stage` and build `ph-v1` from the pinned
implementation source above, not from a moving branch tip. Its version output
must contain that source commit, and the binary SHA-256 must be recorded. Any
unreviewed movement of ETS `stage` after the receipt, or any PH binary/source
mismatch, is a stop condition; rerun preflight and issue a new receipt rather
than silently rebasing the attempt. The branch tip may contain later
tracker-only commits, but the executable must remain byte-for-byte equal to
the binary above and report the pinned implementation source.

## Historical stopped attempts and retry boundary

The first authorized attempt, `att-5aefd74038a76f590a3c16d3`, used PH source
`bbd4dcf1934346828b289841572bb3667044819e`, disposable graph
`82e08434-8cfb-4797-94f5-0ac3a54dafcb`, and synthetic issue
`ets-shadow-xf2`. It failed closed on `reservation_identity_mismatch` during
its first heartbeat, before the tracker pulse. It produced no product edit,
commit, push, PR, deployment, RPC call, or live-tracker reconciliation.

That failure demonstrated that Agent Mail's advisory reservation lease had
become an unnecessary correctness dependency. PH source `f70ef3f...` removes
Agent Mail from doctor and every delivery transition. New starts emit exactly
four effects: `tracker/claim`, `git/branch.ensure`, `git/worktree.ensure`, and
`worker/assignment.bind`. The journal-bound assignment artifact and the
disposable `bd` claim are the only worker identity and liveness authorities.

Operators and coding agents may still use Agent Mail outside the PH process as
an advisory communication tool. Such use is neither prohibited nor accepted
as PH delivery evidence; it cannot gate, authorize, or repair this attempt.

The second authorized attempt, `att-1ce4ef43105f814cffabee87`, used the pinned
no-Mail PH source and binary, disposable graph
`b674721d-9954-4bfc-bb59-ce8609f2bd4f`, and synthetic issue
`ets-shadow-nm1`. PH itself and the no-Mail lifecycle were healthy, but the
worker stopped before commit when the runbook's required Biome command
processed zero files and exited 1. Root `biome.json` intentionally excludes
`apps/data-api/tests/**`, so that command could never validate the assigned
test file. The attempt produced no commit, push, PR, deployment, RPC call, or
live-tracker reconciliation.

The sponsor authorized cancellation with `preserve_work=true`. PH recorded
`state=complete` and `outcome=cancelled`, retained the attempt artifact
directory, feature branch, and dirty one-file worktree, and released its
synthetic tracker claim and temporary credential. The cancellation and its
owner-only authorization are immutable audit evidence; the retained resources
are not resumed, repaired, cleaned, or reused by R2.

The cancellation diagnosis also exposed two independent verification hazards.
The Graph CLI wrapper rejects this Debian 12 host before Matchstick starts, so
it cannot be the R2 execution path. The repository-documented direct
`binary-linux-22` Matchstick 0.6.0 binary does start `perf/perf-ops`, but the
current shared channel fixture omits non-null `channelEarningsEth`: all three
tests report failure while Matchstick exits zero. A reversible diagnostic that
initialized the field with `BigDecimal.zero()` made all three tests pass; that
edit was then restored. Therefore green process exit alone is not acceptable
evidence. `ets-l6n9.10` owns the fixture repair, fail-closed result parsing,
and regression coverage; it must merge before the R2 human gate can open.

Both earlier attempts' clones, runtimes, worktrees, artifacts, and journals
remain historical evidence. The approvals on `ets-l6n9.2` and `ets-l6n9.7`
are consumed and do not authorize the R2 resources or execution.

## Checkout and resource identities

The normal checkout at `<ets-checkout>` remains the live ETS controller and
rollback surface. The PH v1 attempt uses a separate, disposable clone because
the live checkout's `.beads` directory belongs to `br`, whereas v1 requires a
`bd` graph rooted at the controller repository.

Planned resources:

| Resource | Identity |
| --- | --- |
| Live ETS checkout | `<ets-checkout>`, untouched by v1 runtime |
| Shadow controller clone | `<projects-root>/ets-ph-v1-shadow-no-mail-r2` |
| Worker worktree root | `<projects-root>/ets-worktrees/ph-v1-shadow-no-mail-r2` |
| Runtime root | `/data/state/pilot-house/ets-shadow-pilot-no-mail-r2/runtime` |
| Artifact root | `/data/state/pilot-house/ets-shadow-pilot-no-mail-r2/runtime/artifacts` |
| Matchstick execution binary | `/data/state/pilot-house/ets-shadow-pilot-no-mail-r2/runtime/tools/matchstick-0.6.0` |
| Backup root | `/data/backups/pilot-house/ets-shadow-pilot-no-mail-r2` |
| Product branch | `feature/<synthetic-shadow-bead-id>-<slug>-<attempt-short-id>` |
| PR base | `stage` |

Prepare the shadow clone on `stage` with sparse-checkout excluding the tracked
live `.beads/**` payload. Initialize a new embedded `bd` graph in that absent
path with `bd init --stealth`; verify that Git still reports a clean `stage`
checkout. A temporary `.pilot-house/project.yaml` may exist only in the shadow
clone and must be excluded locally from Git. Its digest is audit evidence, but
the file is never committed or copied into the product worktree.

The controller clone is orchestration-only. Product editing happens only in
the v1-created worker worktree. No manual worktree path or branch may be
substituted after `start` records ownership.

The artifact root includes PH's required `runtime/artifacts` nesting; it is not
a sibling of the runtime root. The product branch template uses the synthetic
shadow issue ID created for this attempt, not live bead `ets-opg2.4`.

## Tracker authority and copied-data boundary

The live ETS `br` graph remains the authority for ETS roadmap status. Phase 3
does not point `bd` at `<ets-checkout>/.beads`, import the full ETS graph,
or claim to prove a tracker cutover.

The shadow clone contains one synthetic `bd` issue whose external reference is
`ets-opg2.4`. Copy only the bounded assignment fields needed by v1: title,
description, acceptance criteria, writable path, required local checks, actor,
and the external reference. Do not copy comments, unrelated issues, tombstones,
event history, or secrets. The shadow issue uses synthetic issue ID
`ets-shadow-nm2` inside a newly generated disposable graph UUID and is
authoritative only inside the v1 attempt. Both the issue ID and graph UUID must
differ from both historical attempts; a human-readable graph label may be
`ets-ph-v1-phase3-shadow-no-mail-r2` but is not the graph identity.

The serialized authority sequence is:

1. Before v1 starts, the pilot marks live `ets-opg2.4` `in_progress` and records
   the shadow graph ID and planned attempt. The live bead is then read-only.
2. PH v1 mutates only the synthetic `bd` issue and its runtime journal.
3. After the PR is merged and v1 reaches a terminal, cleaned state, v1 stops.
4. `ets-l6n9.3` verifies the receipts, adds the PR/evidence references, and
   closes live `ets-opg2.4` under the normal ETS merge rule.

This is a bounded delivery rehearsal with serial reconciliation, not dual
writes and not a live tracker migration. Phase 3 therefore proves the v1 Git,
GitHub, lifecycle, journal, and cleanup path; it does not prove a future `br`
adapter or an ETS `bd` cutover.

## Roles and secrets

| Role | Allowed authority |
| --- | --- |
| Human sponsor | Approve `ets-l6n9.9`, including any temporary credential exception; later approve integration of the exact submitted SHA |
| v1 controller | Read configuration; mutate disposable `bd`; create owned branch/worktree/PR; query checks and reviews; squash-merge only after the decision receipt |
| Worker | Read the journal-bound local assignment; edit the single writable file; run named local checks; commit; emit a bounded handoff; no provider credential or push authority |
| Independent reviewer | Review the exact submitted SHA and publish a digest-addressed artifact; no implementation or provider-approval role |
| Reconciler | Read terminal v1 evidence; update live `br` only after merge and v1 cleanup |

The preferred controller credential is a short-lived GitHub App installation
token scoped to this repository and only the contents, pull-request,
checks/status-observation, and merge operations used by the pinned PH source.
It must not have repository deletion, administration, Actions/workflow
mutation, secrets, environments, packages, organization, or deployment
permissions.

The currently available GitHub CLI credential is valid, but it is an OAuth
grant with `repo`, `read:org`, and `gist` scopes. It does not include
`delete_repo`, but it is broader than the preferred authority and is stored in
the invoking user's owner-only GitHub CLI configuration. It is not exported in
the process environment. Because the Checks API needed by this pilot is not a
fine-grained-PAT capability, the durable replacement is a GitHub App rather
than a fine-grained PAT.

Using the current OAuth grant is a temporary, sponsor-signed exception, not a
claim of least privilege. The gate comment must record its scopes, owner-only
path mode, controller custody, the pinned PH source, and the PH GitHub endpoint
allowlist (repository/PR observation, check runs, reviews if queried, PR
creation/readiness, and SHA-guarded merge). The worker boundary must deny the
GitHub CLI store, OAuth/PAT environment variables, SSH agent sockets and keys,
and arbitrary raw provider clients. After `ets-l6n9.3`, remove the credential
from PH custody; if the shared OAuth grant was used, revoke it and reauthenticate
the general CLI separately if still needed.

The worker receives no GitHub API token, deploy key, wallet key, RPC key,
Vercel/Fly credential, database credential, secret-manager credential, or
readable path/socket from which one can be recovered. A typed in-process guard
is insufficient if the worker can invoke raw `git`, `ssh`, `gh`, or `curl` with
ambient credentials. The accepted `ets-l6n9.4` / `bd-1tm.4.2` remediation uses
a controller-mediated explicit-refspec push whose credential is unreachable
from the worker. PH journals publication of exactly
`<submitted SHA>:<assigned feature ref>` without force, independently verifies
the remote ref, and excludes ambient home, OAuth-store, token-variable,
credential-helper, and SSH-agent sources from provider subprocesses. Logs and
handoffs contain names and digests only, never credential values or inherited
environment dumps.

## GitHub, review, and integration controls

GitHub cannot enforce branch protection for the private `stage` branch on the
current repository plan; the branch-protection API returns the plan-level 403
instead of a policy. This limitation is explicit and is not treated as an
observable provider gate. The pilot may proceed only after the sponsor accepts
that limitation and every compensating control below is tool-enforced.

Read-only probes of PRs 722 and 743 and the checked-in workflows establish the
candidate-relevant check contexts. The pilot pins these exact names and the
expected producer `github-actions`; it does not discover policy dynamically:

- `Validate Branch Rules` (`github-actions`);
- `Verify / Detect Changes` (`github-actions`);
- `Verify / Lint` (`github-actions`);
- `Verify / Build` (`github-actions`);
- `Verify / Data API Tests` (`github-actions`).

The candidate path matches the `data_api` filter in
`.github/workflows/verify.yml`, so `Verify / Data API Tests` must run rather
than skip. External security checks and the optional non-blocking performance
job remain audit observations, not integration gates. `governance` sets these
five checks, `require_review: false`, and `require_human_for: [integration]`.
The accepted remediation makes PH verify the producing app and require
conclusion `success`; `neutral` and `skipped` do not satisfy a pinned check.

### Enforcement matrix

| Control | Enforcement for this pilot | Failure behavior |
| --- | --- | --- |
| One-file diff and submitted SHA | PH submission path and immutable receipt | stop before PR readiness |
| Named local checks | PH assignment, handoff, and check digests | stop before submission |
| Worker write/ref/credential boundary | Controller-mediated exact-ref publication from accepted PH source | stop before submission or enter recovery |
| Exact-SHA CI name, app, and success | PH GitHub gate from accepted PH source | stop before merge request |
| Independent cross-model review | SHA-bound, digest-addressed audit artifact considered by sponsor | no provider authority; blocker means no human receipt |
| Human integration approval | Owner-only PH decision receipt bound to attempt, config digest, submitted SHA, and expiry | integration command rejects it |
| Unchanged `stage` tip | PH baseline observation before gates and again immediately before merge | stop on drift |
| Exact PR/head/base/state and SHA-guarded merge | PH provider binding plus GitHub merge request with `sha` | stop or enter recovery on ambiguity |
| Post-merge association and baseline | PH reconciliation against PR and independent baseline observation | no terminal success without proof |
| GitHub branch protection | unavailable on the current plan; sponsor-accepted limitation | compensating controls are mandatory |

The PR must target `stage`, remain draft until the immutable submission is
recorded, and contain only the allowed file. GitHub review approval is disabled
for this run because the available account cannot approve its own PR and the
repository cannot enforce stale-review dismissal. The independent cross-model
artifact remains required quality evidence, but the exact-SHA human PH decision
receipt is the sole approval authority. Immediately before integration, PH
must re-observe and prove:

1. the PR is open, non-draft, targets `stage`, and its head equals the submitted
   and human-approved SHA;
2. all five pinned checks were produced by `github-actions` for that exact SHA
   and concluded `success`;
3. the independent review artifact addresses that SHA and has no blocker;
4. the human integration decision names the attempt, config digest, submitted
   SHA, and expiry;
5. the `stage` tip still equals the recorded expected baseline;
6. `ph-v1 integrate --decision <owner-only-receipt>` sends a SHA-guarded squash
   merge request, then reconciles the merged PR and new `stage` tip.

No manual `gh pr merge`, web merge, branch update, or post-approval commit is
allowed. A new commit invalidates the approval and decision and returns the
attempt to review.

## Local verification contract

The worker runs and records digests for:

```bash
set -euo pipefail
git diff --check HEAD -- apps/data-api/tests/perf/perf-ops.test.ts
test "$(git diff --name-only HEAD --)" = "apps/data-api/tests/perf/perf-ops.test.ts"
test -z "$(git ls-files --others --exclude-standard)"
MATCHSTICK_LOG="<attempt-artifact-dir>/matchstick-perf.log"
cd apps/data-api
/data/state/pilot-house/ets-shadow-pilot-no-mail-r2/runtime/tools/matchstick-0.6.0 -r perf 2>&1 | tee "$MATCHSTICK_LOG"
node scripts/verify-matchstick-results.cjs "$MATCHSTICK_LOG" --expected-tests 3 --expected-suite perf/perf-ops
```

Root `biome.json` excludes `apps/data-api/tests/**`; therefore a direct Biome
invocation on this file processes zero files and is not a valid check. The
first command checks the exact candidate diff against `HEAD`, so staging cannot
make the check vacuous. The second proves that the diff is non-empty and names
exactly the authorized path. The third rejects untracked, non-ignored files
that the diff proof cannot see. PH must execute the commands as one fail-closed check
sequence; failure of any command fails the handoff.

The pinned direct Matchstick binary replaces the Graph CLI wrapper only as the
execution path for the same narrow `perf/perf-ops` suite. Preflight copies it
from the pinned source path into the R2 runtime, makes the copy non-writable,
and verifies both its version and SHA-256 before the worker receives the
assignment. The worker executes only that copy and does not need access to the
live checkout. Because Matchstick 0.6.0 can exit zero after reporting failed
tests, the reusable parser merged by `ets-l6n9.10` must verify exactly one
nonzero result summary, no failures, the expected suite, and exactly three
passing tests; process exit alone is insufficient. The same parser must make
the repository Data API CI path fail closed for reported failures and
zero-test/vacuous runs before this contract is eligible to execute.

No repository lint command currently owns this ignored test path. This pilot
does not broaden scope by changing Biome configuration or adding a new linter;
the exact diff checks, narrow Matchstick result, and full CI are the deliberate
verification boundary.

## Run sequence and checkpoints

1. **Publish plan:** `ets-l6n9.1`, `ets-l6n9.6`, and the prior truth refresh
   remain historical inputs. Merge the `ets-l6n9.8` verification amendment to
   `stage`, then record its merge commit on the epic and corrected retry human
   gate before execution.
2. **Repair Matchstick and confirm remediation:** merge `ets-l6n9.10` with its
   fixture, result-parser regression, direct 3/3 perf evidence, and fail-closed
   Data API CI evidence. Verify `ets-l6n9.4` and `bd-1tm.4.2` remain closed,
   `bd-1tm.4.3` identifies the no-Mail correction, the accepted PH
   implementation source is pinned above, and the recorded negative-path
   evidence still passes. Earlier green CI is not accepted as Matchstick
   behavioral evidence because the old path trusted its zero exit status.
3. **Corrected retry human gate:** present the merged plan, stopped-attempt
   evidence, and remediation evidence. Record an explicit go/no-go on
   `ets-l6n9.9`; a go names the merged runbook source, PH source and binary
   digest, and fresh R2 roots,
   and explicitly accepts the temporary OAuth and absent-branch-protection
   exceptions if they are still applicable.
4. **Preflight:** prove both controller checkouts are clean and current, record
   SHAs and tool hashes, create the isolated clone and roots, initialize the
   one-issue `bd` graph, create owner-only configuration, and capture a native
   tracker backup plus verified restore receipt. Copy the pinned Matchstick
   source binary to the R2 execution path, make it non-writable, and record its
   matching version and SHA-256.
5. **Provider probe:** validate repository identity, the recorded credential
   exception, pinned checks/apps, PR permissions, and merge capability without
   mutating product state.
6. **Doctor:** launch the pinned binary without an Agent Mail endpoint or
   credential, run `ph-v1 doctor`, and persist the passing L00 receipt. The
   report must contain no Agent Mail check. Any warning that weakens a required
   control is a failure, not a waiver.
7. **Start:** confirm live `ets-opg2.4` remains `in_progress` and read-only,
   then run
   `ph-v1 start --bead <shadow-id>`. Record attempt, branch, worktree, baseline,
   config, tool, `bd` claim expiry, assignment-artifact path and digest, and
   resource identities. The journal must record exactly the four start effects
   named in the historical-attempt section and no Agent Mail resource.
8. **Controlled interruption:** end the controller process after the durable
   start receipt and before any product edit. From a fresh invocation, run
   `status` and `resume --attempt <id>`. It must recover exactly the same
   attempt and resources without a second claim, assignment artifact, branch,
   worktree, or PR. Run `heartbeat`; it must renew only the `bd` claim.
9. **Implement:** edit only the allowed diagnostic string, run the complete
   local verification command block above, commit locally, and emit the v1
   handoff with exact head SHA, intended assigned ref, changed path, check
   digests, and no uncommitted work. The worker does not push.
10. **Submit:** run `ph-v1 submit --attempt <id> --handoff <owner-readable-json>`.
   Confirm the controller journals the publication intent, pushes exactly
   `<submitted SHA>:<assigned ref>` without force, independently verifies the
   remote ref, and records the immutable submission receipt and draft PR
   identity.
11. **Review:** run an independent cross-model review of the submitted SHA.
   Any blocker stops integration; a fix creates a new submission generation and
   requires checks and approval again.
12. **Human merge gate:** after exact-SHA checks and the review artifact, create
    the owner-only integration decision. The sponsor explicitly approves that
    SHA; no GitHub self-approval is requested or counted.
13. **Integrate and close:** run `integrate`, verify the pre-merge snapshot and
    redacted GitHub request/response plus the post-merge receipt,
    then run `close` on the synthetic shadow bead. Do not close the live bead
    yet.
14. **Cleanup:** run `cleanup`, prove only owned resources were removed or
    retained by policy, verify the controller checkout remains clean, and seal
    the audit bundle.
15. **Reconcile:** perform `ets-l6n9.3`: attach the PR and evidence digests,
    close live `ets-opg2.4` with the merge reason, and record Phase 3 results on
    `bd-1tm.4`. The broader pilot epic closes only after its own merged-PR rule
    is satisfied.

## Failure injection and resume acceptance

The only deliberate failure is controller disappearance after `start`. It is
safe because no product file or remote PR has changed yet, while still testing
the real journal, claim lease, assignment artifact, branch, and worktree
recovery boundary.

Resume passes only if:

- attempt ID, bead ID, baseline SHA, branch, worktree, config digest, and tool
  digest are unchanged;
- exactly one live shadow claim, one immutable journal-bound assignment
  artifact, and one owned worktree exist;
- heartbeat changes only the `bd` claim expiry and emits no Agent Mail call,
  effect, receipt field, or resource;
- no duplicate branch or PR exists;
- the controller checkout is still clean on `stage`;
- audit history contains the interruption and recovery checkpoints.

Ambiguous evidence fails closed. Do not repair the journal, recreate resources
manually, or retry a mutation until external state proves whether it happened.

## Stop conditions

Stop before the next mutation if any of these is true:

- `ets-l6n9.9` lacks explicit human approval for the exact merged amendment,
  PH source, binary digest, and retry roots;
- `ets-l6n9.10` is not merged with fail-closed parser evidence, or the pinned
  Matchstick copy is missing, writable, has the wrong version/digest, does not
  run `perf/perf-ops`, or does not explicitly report all three tests passed;
- `ets-l6n9.4` is not complete, `bd-1tm.4.3` lacks its source evidence, or the
  running PH source/binary differs from the accepted identities;
- the GitHub credential is invalid, its scope/custody differs from the approved
  exception, or it cannot observe and enforce the exact-SHA gates;
- the worker can read or invoke an ambient GitHub/SSH credential or bypass the
  assigned-ref non-force push operation;
- `doctor` is not fully passing or its receipt does not match current config,
  tool, repository, and baseline identities;
- `<ets-checkout>` is dirty, not on `stage`, or diverges from
  `origin/stage`;
- the shadow controller is dirty or its sparse/stealth boundary exposes live
  `.beads` data;
- the candidate string was already fixed, its file moved, or the intended diff
  exceeds the one allowed file and one diagnostic statement;
- the assignment artifact is missing or its digest changes, the `bd` claim is
  lost, or its lease expires;
- doctor or any new-attempt journal, effect, resource, assignment, heartbeat,
  submission, close, or cleanup artifact contains an Agent Mail dependency;
- local verification fails or a pinned CI check is absent, produced by another
  app, skipped, neutral, stale, pending, or failing;
- review findings require code beyond the bounded candidate;
- PR head, submitted SHA, human-approved SHA, and proposed merge SHA differ;
- `stage` moves after the recorded preflight or pre-merge baseline observation;
- resume observes duplicate or ambiguous external state;
- any command requests a deployment, chain/RPC secret, live tracker migration,
  destructive repository permission, or v0 retirement.

When stopped, preserve work and evidence, leave the live ETS bead open, and
ask the sponsor for a new decision. Do not reinterpret the existing gate.

## Cleanup and rollback

Before merge, cancellation uses a time-bounded owner-only receipt. Preserve the
candidate branch and worktree when they contain unique work; otherwise let v1
remove only resources whose ownership receipt matches the attempt. The two
historical stopped attempts and their retained evidence are never R2 cleanup
targets. The normal ETS checkout, live `br` store, PH v0 checkout/plugin, and
PH v1 source controller are never cleanup targets.

Cleanup must resolve each target from the R2 attempt's exact ownership receipt
and compare the full path, branch ref, or resource ID before removal. Prefix,
substring, wildcard, or glob matching is forbidden; in particular, the shared
`*-no-mail` prefix must never select either historical attempt.

After merge, rollback is a normal reviewed revert PR of the single diagnostic
change. There is no deployment rollback. The disposable shadow clone and its
`bd` graph may be removed only after the audit archive and restore proof are
verified and `ets-l6n9.3` is complete. If removal is deferred, owner-only
permissions and an expiry note are required.

## Required audit bundle

The redacted Phase 3 artifact bundle must include:

- this plan, amendment record, and human gate comments;
- the merged `ets-l6n9.10` receipt and its fixture/parser regression evidence;
- the terminal cancellation receipt for `att-1ce4ef43105f814cffabee87`, its
  owner-only authorization digest, and retained/released resource inventory;
- ETS and PH source SHAs; `ph-v1` and `bd` versions and SHA-256 hashes;
- canonicalized project/local configuration digests, with secret references
  but no values;
- the credential type and scopes, approved exception, owner-only custody proof,
  PH source pin, endpoint allowlist, and post-run removal/revocation receipt;
- disposable graph creation receipt, single-issue inventory, backup identity,
  and verified restore receipt;
- doctor, start, interruption, status, resume, heartbeat, submit, integrate,
  close, and cleanup JSON receipts;
- branch/worktree/resource inventory, branch-ref history, assignment-artifact
  identity, and `bd` claim/lease identities;
- proof that the PH process had no Agent Mail endpoint or credential, doctor
  had no Agent Mail check, start emitted exactly four effects, heartbeat
  renewed only the `bd` claim, and no Agent Mail resource appeared anywhere in
  the new attempt;
- worker handoff, changed-path/non-empty-diff proof, local check names and
  artifact digests, the Matchstick execution binary's source/path/version/hash,
  and the captured log proving `perf/perf-ops` passed all three tests;
- PR number/URL, submitted SHA, provider check-run IDs/names/app identities,
  independent-review artifact digest, human decision ID, immediate pre-merge
  snapshot, redacted SHA-guarded merge request/response, merge commit SHA, and
  final diff;
- proof that the live controller checkout is intact and that no deployment,
  contract, RPC, or live-tracker migration occurred;
- live `br` reconciliation comment and final statuses for `ets-opg2.4`,
  `ets-l6n9.3`, `ets-l6n9`, and PH Phase 3.

Artifacts containing secrets, raw inherited environments, or tokens fail the
pilot and must be quarantined rather than committed.

## Phase 3 exit and what it does not prove

Phase 3 passes only with a merged candidate PR, an intact live ETS controller,
a terminal and cleaned v1 attempt, a reconciled live ETS bead, and a complete
redacted audit bundle. Failure leaves `ets-l6n9` open and Pilot House v0 as the
operational path.

Passing Phase 3 proves one serial ETS delivery through v1. It does not approve
parallel/stacked work, GitHub-governance expansion, release promotion, live
tracker migration, or v0 retirement; those remain later program gates.
