# Multi-Agent Workflow Architecture

**Date**: 2026-02-04 (updated 2026-02-23)
**Context**: Architecture design for parallel agent execution using Claude Code, Beads, and Agent Mail
**Status**: Coordination-first model — no worktrees, shared checkout with file reservations
**Tracking**: Epic [ets-4v4](../../.beads/issues.jsonl)

## Problem Statement

Claude Code sessions are inherently serial. When a multi-part issue requires work across several files or subsystems, today's workflow looks like:

1. **Serial bottleneck** — One agent works through streams sequentially, each waiting for the last to finish.
2. **Context bloat** — Verbose output from tests, builds, and file reads accumulates in a single conversation, consuming the context window.
3. **Lost context across sessions** — When a session compacts or a new session starts, prior decisions and in-flight state are gone unless explicitly persisted.

These constraints slow down complex work and make multi-part issues fragile.

---

## Architecture: Coordination-First (No Worktrees)

All agents work in the **same directory** on the **same branch**. Conflicts are prevented through **file reservations and messaging** (Agent Mail), not filesystem isolation.

```
┌─────────────────────────────────────────────────────┐
│  Layer 1: Beads          Coordination & Shared State │
│  ─────────────────────────────────────────────────── │
│  What needs doing? What's blocked? What's done?      │
├─────────────────────────────────────────────────────┤
│  Layer 2: Agent Mail     File Reservations & Comms   │
│  ─────────────────────────────────────────────────── │
│  Who owns which files? Advisory locks + messaging    │
├─────────────────────────────────────────────────────┤
│  Layer 3: NTM + Claude   Agent Execution             │
│  ─────────────────────────────────────────────────── │
│  Pilot orchestrates, workers implement via tmux      │
└─────────────────────────────────────────────────────┘
```

### Why Not Worktrees?

The original architecture (Phase 1) used git worktrees for filesystem isolation. In practice:
- Worktree setup cost (`pnpm install`, env init) added friction
- Multiple branches for the same epic complicated PR/merge flow
- Agent Mail file reservations provide sufficient conflict prevention without isolation overhead
- Single-branch model simplifies git history and PR lifecycle

### Layer 1: Beads — Coordination & Shared State

Beads is the single source of truth for what needs doing. Because it's git-backed (JSONL + SQLite), multiple agents can read the same issue state.

| Operation | Purpose |
| --------- | ------- |
| `br ready` | Find unblocked work for agents to claim |
| `br dep add A B` | Define execution order between streams |
| `br update X --status=in_progress` | Claim work, signal to other agents |
| `br close X` | Signal completion, unblock dependents |
| `br sync --flush-only` | Export beads to JSONL (no git ops) |

### Layer 2: Agent Mail — File Reservations & Communication

Agent Mail provides the coordination layer that replaces filesystem isolation:

| Feature | Purpose |
| ------- | ------- |
| File reservations | Advisory locks — agents reserve files before editing |
| Pre-commit guard | Git hook (once installed) blocks commits touching files reserved by others |
| Messaging/threads | Agents communicate status, blockers, completion |
| Inbox polling | Agents check for messages at task boundaries |

**Server**: `http://127.0.0.1:8765` | **Web UI**: `http://127.0.0.1:8765/mail`

### Layer 3: NTM + Claude Code — Agent Execution

NTM (Named Tmux Manager) provides the session infrastructure:

| Component | Role |
| --------- | ---- |
| Pane 0 (pilot) | Orchestrates, reviews, manages git |
| Pane 1+ (workers) | Implement tasks, reserve files, message pilot |
| `ntm send` | Route tasks to specific agents |
| `ntm activity` | Monitor agent states |

---

## Branch & Parallelism Model

**Epic-as-Branch**: The epic defines the branch scope. Child beads are the parallelizable work units.

```
Epic: ets-abc "Refactor processor error handling"
  Branch: feature/ets-abc-processor-errors

  Child beads (parallel work units):
    ets-def: "Add retry logic"        → Agent 1 (reserves src/workflows/*)
    ets-ghi: "Add dead letter queue"  → Agent 2 (reserves src/activities/*)
    ets-jkl: "Update health checks"   → Agent 3 (reserves src/health/*)

  All agents: same branch, same checkout
  Agent Mail: file reservations keyed by child bead ID
  PR(s): one or more from the epic branch → main
```

**Rules:**
- One epic = one feature branch = one checkout. No parallel branches.
- Parallelism happens at the child bead level (different agents, different files, same branch).
- Multiple PRs can be cut from the epic branch as logical chunks complete.
- For simple tasks (no parallelism needed), a regular bead = a regular branch. No epic required.
- Dependencies between children: `br dep add ets-ghi ets-def --type blocks` — Agent 2 waits until Agent 1 closes `ets-def`.

---

## Responsibility Boundaries

| Responsibility | Owner |
| -------------- | ----- |
| Beads state transitions (`br update`, `br close`) | Pilot only |
| Branch creation, deletion, checkout | Pilot only |
| Merge, rebase, force-push | Pilot only |
| PR review, approval, merge | Pilot only |
| Commit own work (`git commit`) | Workers |
| Push to epic branch (`git push`, with `pull --rebase` first) | Workers |
| File editing and implementation | Workers |
| File reservation management | Each agent (own files) |
| Agent Mail messaging | All agents |

**Workers commit and push their own work** — like real developers on a shared branch.
Workers NEVER: force-push, create/delete branches, merge, rebase, or checkout other branches.
The pilot manages branch lifecycle, PR reviews, and merges.

---

## Execution Flow

### Single-Agent (default)

Standard bead workflow — `/ph:bead-start`, implement, `/ph:bead-finish`. Agent Mail registers on start and releases reservations on completion, but no coordination is needed.

### Multi-Agent Epic

1. **Epic start** — Pilot runs `/ph:epic-start <epic-id>`: creates feature branch, creates draft PR, registers with Agent Mail, installs pre-commit guard.

2. **Assignment** — Pilot runs `/ph:assign-beads <epic-id>`: identifies unblocked children, matches to available agent panes, sends self-contained prompts with file scope and Agent Mail instructions.

3. **Parallel work** — Each agent reserves its file scope, implements the child bead, commits, pulls --rebase, pushes, releases reservations, and messages the pilot. The PR accumulates all agent commits automatically.

4. **Mid-epic flush** (optional) — When the PR gets too large, pilot runs `/ph:epic-pr`: merges the current PR, rebases the epic branch onto the base branch, creates a new draft PR for remaining work.

5. **Re-assignment** — Pilot runs `/ph:assign-beads <epic-id>` again to pick up newly unblocked children.

6. **Epic finish** — Pilot runs `/ph:epic-finish`: merges the final PR (or closes directly if all work already landed via mid-epic flushes), closes epic, cleans up.

---

## Failure Handling

| Failure mode | Recovery |
| ------------ | -------- |
| Agent crashes mid-task | Reservations expire via TTL (default 1h). Pilot can force-release. Uncommitted work is lost; pilot re-assigns. |
| Agent Mail unreachable | Single-agent mode only. Never run multiple agents without coordination. |
| File reservation conflict | Agent STOPS and messages pilot for resolution. |
| Pre-commit guard blocks commit | Agent checks reservation ownership, coordinates with holder or waits. |
| Push rejected (another agent pushed) | Agent runs `git pull --rebase` and retries push once. File reservations ensure no conflicts on rebase. |
| Agent becomes unresponsive | Pilot uses `ntm interrupt` + `ntm respawn`, force-releases reservations. |

---

## Key Constraints

### Agent Mail dependency

The coordination model requires Agent Mail to be running. Without it, file reservations and messaging are unavailable. **Degraded-mode rule**: if Agent Mail is unreachable, operate in single-agent mode only.

### Context isolation

Workers start with **fresh context** — no pilot conversation history. The pilot must pass all necessary context in the prompt (bead ID, description, file scope, acceptance criteria).

### Pre-commit guard scope

The pre-commit guard checks reservations at commit time — the natural enforcement point since agents now commit their own work. It does not prevent editing — only committing conflicting changes. The advisory nature means agents should always reserve first, but the guard is the safety net.

### Push coordination

Multiple agents may push to the same epic branch concurrently. Because file reservations ensure non-overlapping file edits, `git pull --rebase` before push should always resolve cleanly (no merge conflicts). Agents should retry once if push is rejected.

---

## Multi-Agent Patterns

| Pattern | Description | When to use |
| ------- | ----------- | ----------- |
| **Epic fan-out** | Pilot assigns children to agents in parallel | Multi-part features with independent sub-tasks |
| **Sequential delegation** | Pilot sends tasks one at a time | Dependent work requiring ordered execution |
| **Writer/reviewer** | Agent A implements, Agent B reviews | Code quality through context separation |
| **Verbose isolation** | Agent runs tests/builds, returns summary only | Keeping noisy output out of pilot context |

---

## Skills Reference

These commands are provided by the [Pilot House](https://github.com/mhpaler/pilot-house) plugin (`ph`). They are project-agnostic — each detects `$PROJECT_ROOT` via `git rev-parse --show-toplevel`.

| Skill | Purpose |
| ----- | ------- |
| `/ph:epic-start <epic-id>` | Start epic: create branch, register Agent Mail, install guard |
| `/ph:epic-pr` | Cut incremental PR from epic branch |
| `/ph:epic-finish` | Final PR and close epic |
| `/ph:assign-bead <bead-id>` | Assign one child bead to an agent pane |
| `/ph:assign-beads <epic-id>` | Batch-assign unblocked children to available agents |

---

## Related Documentation

- [Protocol Constitution](ETS-PROTOCOL-CONSTITUTION.md) — Decision framework for protocol-level changes
- [ETS Architecture](ETS-ARCHITECTURE.md) — System containers and how they connect
- [Agent Mail README](https://github.com/Dicklesworthstone/mcp_agent_mail) — MCP Agent Mail documentation
