# Shack Multi-Agent Skill Suite — Validation Plan (v2)

**Date**: 2026-02-24
**Context**: End-to-end validation of shack skills for multi-agent workflows
**Status**: Re-run required — architecture updated (agents commit+push, PR-at-branch-time, mid-epic flush)
**Tracking**: ets-3ls (test epic), ets-2bb (architecture change epic)

## Architecture Changes Since v1

1. **Agents commit + push** their own work (reserve → edit → commit → pull --rebase → push → release → message)
2. **Draft PR created at branch time** during `epic-start` — agent pushes accumulate automatically
3. **`epic-pr` is now a "mid-epic flush"**: merge current PR → rebase → create new draft PR for remaining work
4. **`epic-finish`** merges the final PR (or closes directly if all work landed via flushes)
5. **Non-blocking dispatch** — pilot doesn't wait for agents; checks Agent Mail inbox at task boundaries

## Skills Under Test

| Category | Skills | Key Changes |
|----------|--------|-------------|
| **Epic lifecycle** | `epic-start`, `assign-bead`, `assign-beads`, `epic-pr`, `epic-finish` | All updated |
| **Bead lifecycle** | `bead-start`, `bead-finish` | Previously validated |
| **Support** | `stash` | Previously validated |

## Agent Coverage

Each of the 3 agent types gets one child bead:

| Child | Agent | Pane | Rationale |
|-------|-------|------|-----------|
| child-A (alpha) | Claude | 2 | First assignment — validates basic flow |
| child-C (charlie) | Codex | 3 | Batch assign — tests Codex Agent Mail integration |
| child-B (bravo) | Gemini | 4 | Dependency unblock — tests Gemini after gating |

## Phase 0: Create Test Fixtures

**Pilot does this directly.**

1. Create the test epic:
   ```bash
   br create "Validate shack epic skill suite" -t epic -p P3 --silent
   ```
   Store the epic ID as `$EPIC`.

2. Create 3 child beads:
   ```bash
   br create "Test: add marker file alpha" -t task -p P3 --parent $EPIC --silent
   br create "Test: add marker file bravo" -t task -p P3 --parent $EPIC --silent
   br create "Test: add marker file charlie" -t task -p P3 --parent $EPIC --silent
   ```
   Store IDs as `$CHILD_A`, `$CHILD_B`, `$CHILD_C`.

3. Add blocking dependency — B is blocked by A:
   ```bash
   br dep add $CHILD_B $CHILD_A --type blocks
   ```

4. Verify fixture:
   ```bash
   br epic status --json   # confirm epic with 3 children
   br dep list $CHILD_B    # confirm blocked by A
   ```

**Result**: Epic with 3 children. A and C are parallelizable. B is blocked by A.

## Phase 1: Epic Start

### 1a. `/ph:epic-start $EPIC`

| Check | Expected |
|-------|----------|
| Branch created | `feature/$EPIC-<desc>` exists, HEAD matches stage |
| Beads synced | `.beads/` committed before branch creation |
| Branch pushed | `git push origin feature/$EPIC-<desc>` (no `-u`) |
| Draft PR created | `gh pr create --draft`, title `[$EPIC] <title>`, base stage |
| PR recorded on bead | `br comments add` with PR URL |
| Epic status | `in_progress` |
| Agent Mail | Pilot registered, identity stored, pre-commit guard installed |
| Summary output | Shows PR link, children count, workflow hints, Agent Mail status |

## Phase 2: Single Assignment (child-A → Claude)

### 2a. `/ph:assign-bead $CHILD_A` → Claude (pane 2)

| Check | Expected |
|-------|----------|
| Bead status | `$CHILD_A` set to `in_progress` before send |
| Prompt sent | Self-contained: bead context, file scope, **git commit+push instructions** |
| Agent registers | Agent Mail identity created |
| Agent reserves | File reservation acquired for `test/validation/marker-alpha.txt` |
| Agent creates file | Marker file with expected content |
| **Agent commits** | `git commit -m "[$CHILD_A] ..."` |
| **Agent pushes** | `git pull --rebase && git push` — commit appears in draft PR |
| Agent releases | File reservations released after push |
| Agent messages | Pilot notified via Agent Mail |
| **Non-blocking** | Pilot returns immediately after dispatch, checks inbox later |

### 2b. Pilot verifies

- Check Agent Mail inbox for completion message from agent
- Check draft PR on GitHub — agent's commit should be visible
- `git pull --rebase` to get agent's commit locally
- Close child-A: `br close $CHILD_A`

### 2c. File reservation cross-check

**Before** the agent releases its reservation (may need to time this or instruct agent to hold):

1. **Conflict**: Pilot attempts to reserve `test/validation/marker-alpha.txt` — verify conflict response
2. **Pre-commit guard**: Pilot stages a dummy edit to a reserved file and attempts `git commit` — verify guard blocks it

**Note**: In v1 validation, the agent released too early and the pre-commit guard didn't install. Verify both are fixed.

## Phase 3: Batch Assignment + Dependency Gating

### 3a. `/ph:assign-beads $EPIC` — first round

| Check | Expected |
|-------|----------|
| child-C proposed → Codex (pane 3) | Assignable (open, no blockers) |
| child-B blocked | Correctly identified as blocked by child-A |
| child-A skipped | Already closed |
| Proposal table | Shows assignment plan with pane targets and file scopes |
| User confirmation | Required before dispatching |

Approve the assignment. Verify Codex agent on pane 3:
- Registers with Agent Mail
- Reserves files for `test/validation/marker-charlie.txt`
- Creates marker file
- **Commits and pushes** — commit visible in draft PR
- Releases reservations
- Messages pilot on completion

### 3b. Dependency unblock → second round

1. Verify child-A is closed (from Phase 2)
2. Re-run `/ph:assign-beads $EPIC`
3. Verify child-B now appears as assignable → targets Gemini (pane 4)
4. Approve and verify Gemini agent on pane 4:
   - Registers, reserves, creates file, **commits, pushes**, releases, messages pilot

### 3c. Pilot syncs and closes

- `git pull --rebase` to get all agent commits locally
- Close remaining children: `br close $CHILD_B`, `br close $CHILD_C`
- Verify draft PR now contains commits from all 3 agents

## Phase 4: Mid-Epic Flush

### 4a. `/ph:epic-pr`

| Check | Expected |
|-------|----------|
| Existing PR found | Draft PR from epic-start is detected |
| Reservations released | All agents' file reservations cleared |
| PR updated | Title and body updated with completed children |
| PR marked ready | Draft status removed |
| **PR merged** | `gh pr merge --squash --delete-branch=false` |
| Branch rebased | Checkout stage → pull → checkout epic branch → rebase → force-push-with-lease |
| **New draft PR created** | For remaining work (if any) |
| Bead comment | New PR URL recorded via `br comments add` |

### 4b. Verify post-flush state

- Epic branch rebased onto stage (clean history)
- New draft PR exists and is empty (no commits ahead)
- Old PR is merged and closed
- Epic bead still `in_progress`

## Phase 5: Epic Finish

### 5a. Verify all children closed

All three children should be closed from Phase 3c.

### 5b. `/ph:epic-finish`

| Check | Expected |
|-------|----------|
| Open children warning | None (all closed) |
| Existing PR check | New draft PR from Phase 4 exists |
| No commits ahead | All work landed via mid-epic flush |
| Epic closed directly | `br close $EPIC` (no PR needed) |
| Reservations released | All agents across all panes |
| Checkout stage | `git checkout stage && git pull` |
| Cleanup prompt | Shows branch delete commands |

**Alternative path** (if commits remain after flush):
- Final PR updated, marked ready, merged
- PR URL recorded on bead
- Then epic closed

## Phase 6: Error Path Spot-Checks

Run **after** the epic flow completes (Phases 0-5).

| # | Test | How | Expected |
|---|------|-----|----------|
| E1 | Wrong branch | Run `epic-start` while on a feature branch | Abort: "Switch to stage first" |
| E2 | Dirty tree | Stage a random edit, run `epic-start` | Abort: "Commit or stash changes first" |
| E3 | Non-epic bead | Run `epic-start` on a task bead | Abort: "not an epic, use bead-start" |
| E4 | No idle agents | Run `assign-bead` when all agents busy | Warn: "No idle agents" |
| E5 | Blocked bead | Run `assign-bead` on child-B before A closed | Abort: "blocked by" |
| E6 | No commits | Run `epic-pr` with nothing ahead of stage | Abort: "Nothing to flush" |
| E7 | No open PR | Run `epic-pr` with no PR for branch | Abort: "No open PR found" |
| E8 | Push conflict | Two agents push simultaneously | Agent pull --rebase and retry succeeds |

## Cleanup

After all phases pass:

1. Close and delete test beads: `br delete $EPIC`, `br delete $CHILD_A`, etc.
2. Delete feature branch: `git branch -d feature/$EPIC-<desc>`
3. Delete remote branch if pushed: `git push origin --delete feature/$EPIC-<desc>`
4. Remove marker files (if merged to stage): commit their removal

## Decisions

| Decision | Choice | Rationale |
|----------|--------|-----------|
| Real PRs | Yes, against `stage` | Need to validate the full merge+rebase cycle; marker files are trivial to clean up |
| Fixture scope | 3 children, 1 dependency | Minimum viable to test parallelism + dependency gating |
| Error paths | Spot-check, not exhaustive | Focus on the most likely failure modes per skill |
| Agent tasks | Marker files in `test/validation/` | Validates coordination flow without risking real code; easy cleanup |
| Error path timing | After epic flow | Happy path first end-to-end, then spot-check error handling |

## Completion Criteria

All 5 epic-lifecycle skills validated end-to-end:
- `epic-start`: branch + **draft PR** + Agent Mail + summary
- `assign-bead`: single agent dispatch + **agent commits+pushes** + messaging
- `assign-beads`: batch dispatch + dependency gating + re-assignment
- `epic-pr`: **merge current PR** + rebase + **create new draft PR**
- `epic-finish`: merge final PR (or close) + cleanup

Cross-cutting validation:
- **All 3 agent types** (Claude, Codex, Gemini) each completed a child bead independently
- **Agent autonomy**: each agent committed and pushed their own work to the draft PR
- **Agent Mail integration** verified for each agent type: register, reserve, message, release
- **File reservations**: cross-agent visibility, conflict detection, pre-commit guard enforcement
- **Mid-epic flush**: PR merge → rebase → new PR cycle works cleanly

## Known Issues from v1 Validation

| Issue | Status | Notes |
|-------|--------|-------|
| Pre-commit guard didn't install | To verify | `install_precommit_guard` returned empty when existing NTM hook present |
| Agent released reservations before pilot committed | Fixed by design | Agents now commit before releasing |
| Pilot blocked 2+ minutes on `ntm wait` | Fixed | Non-blocking dispatch; inbox polling at boundaries |
| `ntm logs` wrong flags (`--pane` vs `--panes`) | Fixed | Corrected in skill |
| Notification pattern (ets-3q0) | Open | Background polling vs boundary checks — deferred |
