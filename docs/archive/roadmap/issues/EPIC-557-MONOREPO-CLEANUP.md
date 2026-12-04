# EPIC #557: Monorepo Cleanup & Organization

```yaml
id: #557
status: IN_PROGRESS
priority: HIGH
branch: 557-monorepo-cleanup
started_date: 2026-01-18
objective: "Clean, organized monorepo with enforceable rules, clear ownership, and fast developer workflows"
estimated: "2-4 weeks (quick wins + mid-term)"
sub_issues:
  - "#557.1: Delete Cruft & Empty Directories"
  - "#557.2: Fix Broken Developer Documentation"
  - "#557.3: Optimize Pre-commit Hook Performance"
  - "#557.4: Reorganize docs/ Folder Structure"
  - "#557.5: Archive Marketing Content to Separate Repository"
  - "#557.6: Delete Legacy Tests Package"
  - "#557.7: Add CODEOWNERS and Documentation CI"
  - "#557.8: Organize scripts/ Directory"
```

## Working Agreement

**Collaborative Approach**: Each change in this epic requires explicit user approval before execution. Claude will:
1. Explain the proposed change and rationale
2. Show what will be modified
3. Wait for user confirmation before proceeding
4. Commit only after approval

This ensures no unexpected changes to the monorepo structure.

---

## Problem Statement

After 2+ months of intensive development, the ETS monorepo has accumulated:
- **15MB+ of cruft** (archived marketing content, logs, deprecated files)
- **Documentation fragmentation** (DECISIONS.md in 3 places, duplicate session files)
- **DX pain points** (49 scripts with no discoverability, 30-60s pre-commit hooks)
- **Broken references** (DEVELOPER.md points to non-existent scripts)

## Scope

### ✅ In Scope
- Delete cruft and empty directories
- Reorganize docs/ folder structure
- Fix broken documentation
- Improve pre-commit performance
- Create CODEOWNERS

### ❌ Out of Scope (Protected - DO NOT TOUCH)
- `docs/roadmap/ROADMAP.md` and `docs/issues/` - Working well
- `scripts/stack/` - Well-designed stack manager
- `docs/architecture/sequences/` - Architecture diagrams
- Modularized CLAUDE.md structure

---

## Current State Assessment

### Critical Cruft (15MB+ recoverable)

| Category | Path | Size | Action |
|----------|------|------|--------|
| Marketing archive | `docs/marketing/artifacts/site-v1-archive/` | 3.5MB | Archive to separate repo |
| Content archive | `docs/marketing/content-archive/` | 3.5MB | Archive to separate repo |
| Log files | `logs/` | 7.6MB | Delete + gitignore |
| Empty dirs | `library/`, `tasks/` | 0 | Delete |
| Deprecated chain | `.openzeppelin/polygon-mumbai.json` | ~10KB | Delete |
| Legacy tests | `packages/legacy-tests/` | ~80KB | Delete |
| DECISIONS files | Root + docs/session + docs/claude | ~20KB | Delete all 3 |

### Documentation Fragmentation

| Issue | Files | Action |
|-------|-------|--------|
| DECISIONS.md x3 | Root, docs/session/, docs/claude/ | Delete all (superseded by ROADMAP) |
| SESSION-STATUS x3 | 3 variants in docs/session/ | Delete stale versions |
| Stale staging roadmap | STAGING-ROADMAP.md | Delete (superseded by ROADMAP.md) |
| Broken dev guide | DEVELOPER.md | Fix script references |

### DX Pain Points

| Issue | Impact | Fix |
|-------|--------|-----|
| 49 npm scripts | Developers must memorize | Add discoverability (future) |
| Pre-commit full lint | 30-60s per commit | Switch to lint-staged |

---

## Target State

### Target Directory Structure

```
docs/
├── architecture/           # Technical specs + sequences
│   └── sequences/          # Move from root docs/
├── deployment/             # Deployment guides (move from session/)
├── development/            # Developer guides
├── epics/                  # Epic planning docs
├── issues/                 # Issue tracking (keep as-is)
│   └── archive/            # Completed issues
├── roadmap/                # CONSOLIDATED
│   ├── ROADMAP.md          # Move from session/
│   ├── ARCHIVE.md          # Move ROADMAP-ARCHIVE.md
│   └── BACKLOG.md          # Move from session/
└── claude/                 # Keep (AI context)
```

### Single Source of Truth

| Content Type | Canonical Location |
|--------------|-------------------|
| Roadmap | `docs/roadmap/ROADMAP.md` |
| Issue tracking | `docs/issues/ISSUE-XXX.md` |
| Deployment guides | `docs/deployment/` |
| Claude context | `CLAUDE.md` + `docs/claude/` |
| Architecture decisions | Captured in ROADMAP epics (not separate file) |

---

## Migration Plan

### Phase 1: Quick Wins (1-2 days)

| # | Task | Risk | Notes |
|---|------|------|-------|
| 1.1 | Delete `library/` and `tasks/` | None | Empty dirs |
| 1.2 | Delete `polygon-mumbai.json` | None | Deprecated network |
| 1.3 | Delete all 3 DECISIONS.md files | None | Superseded by ROADMAP |
| 1.4 | Delete `docs/session/SESSION-STATUS-2025-09-12.md` | None | Stale |
| 1.5 | Delete `docs/session/CHANGELOG.md` | None | Duplicate |
| 1.6 | Fix DEVELOPER.md script references | None | Broken docs |
| 1.7 | Ensure `logs/` fully gitignored | None | Prevent future commits |
| 1.8 | Install lint-staged for faster pre-commit | Low | DX improvement |

### Phase 2: Mid-term (1-2 weeks)

| # | Task | Risk | Notes |
|---|------|------|-------|
| 2.1 | Move deployment docs from session/ | Low | File moves |
| 2.2 | Archive SESSION-STATUS.md | Low | Move to archive |
| 2.3 | Delete STAGING-ROADMAP.md | None | Stale, superseded |
| 2.4 | Create CODEOWNERS | None | New file |
| 2.5 | Delete `packages/legacy-tests/` | Low | Confirmed: delete entirely |
| 2.6 | Archive marketing to `ets-archive` repo | Medium | 7MB savings |
| 2.7 | Reorganize docs/ folder structure | Medium | Per target state |

### Phase 3: Big Rocks (Future - not this epic)

| # | Task | Notes |
|---|------|-------|
| 3.1 | Centralize TypeScript configs | 14 tsconfigs - high risk |
| 3.2 | Research dir cleanup | 1.7GB - evaluate first |
| 3.3 | Script discoverability system | `pnpm help` command |

---

## Rule Set (Post-Cleanup)

### Documentation Rules

1. **No duplicate docs** - Each concept documented once
2. **Session docs expire** - Archive or delete after 30 days inactive
3. **Issue docs track issues** - `docs/issues/` for active, `archive/` for complete
4. **No standalone DECISIONS files** - Capture decisions in ROADMAP epics

### File Organization Rules

1. **No root-level implementation docs** - Move to appropriate `docs/` subdirectory
2. **Logs are never committed** - Always gitignored
3. **Empty directories deleted immediately** - No placeholders

---

## Verification

### After Phase 1
```bash
# Verify deletions
[ ! -d library ] && [ ! -d tasks ] && echo "Empty dirs removed"
[ ! -f packages/contracts/.openzeppelin/polygon-mumbai.json ] && echo "Polygon Mumbai removed"
find . -name "DECISIONS.md" -not -path "./node_modules/*" | wc -l  # Should be 0

# Verify lint-staged works
git commit --dry-run  # Should be fast (<5s)
```

### After Phase 2
```bash
# Verify doc structure
ls docs/deployment/*.md
ls docs/roadmap/ROADMAP.md
[ ! -d packages/legacy-tests ] && echo "Legacy tests removed"
```

---

## Risk Mitigation

### Before Starting
```bash
git checkout -b backup/pre-cleanup-$(date +%Y%m%d)
git push origin backup/pre-cleanup-$(date +%Y%m%d)
```

### During Migration
- One logical change per commit
- Update imports/references immediately when moving files
- Run `pnpm build` after each major change
- Keep CLAUDE.md updated with structural changes

---

## Files to Delete

```
library/
tasks/
logs/*.log
DECISIONS.md
docs/session/DECISIONS.md
docs/claude/DECISIONS.md
docs/session/SESSION-STATUS-2025-09-12.md
docs/session/CHANGELOG.md
packages/contracts/.openzeppelin/polygon-mumbai.json
packages/legacy-tests/
docs/marketing/artifacts/site-v1-archive/  → archive to ets-archive repo
docs/marketing/content-archive/            → archive to ets-archive repo
```

## Files to Move

```
docs/roadmap/ROADMAP.md           → docs/roadmap/ROADMAP.md
docs/roadmap/ARCHIVE.md   → docs/roadmap/ARCHIVE.md
docs/roadmap/BACKLOG.md           → docs/roadmap/BACKLOG.md
docs/session/*-DEPLOYMENT*.md     → docs/deployment/
docs/architecture/sequences/                   → docs/architecture/sequences/
```

## Files to Create

```
.github/CODEOWNERS
CONTRIBUTING.md (future)
```
