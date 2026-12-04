# Issue #557.4: Reorganize docs/ Folder Structure

```yaml
id: #557.4
parent: #557
status: NOT_STARTED
priority: MEDIUM
estimated: "3-4 hours"
dependencies: ["#557.1"]
```

## Objective

Reorganize the docs/ folder into a logical structure with clear categories and single sources of truth.

## Current State

```
docs/
├── backlog/              # 2 speculative analyses
├── claude/               # AI context (5 files)
├── deployment/           # Empty or minimal
├── epics/                # Epic specs
├── issues/               # Issue tracking ✓ KEEP AS-IS
├── marketing/            # Old content + archives
├── sequences/            # Architecture diagrams ✓ SOLID
├── session/              # Mixed: roadmap + stale status files
└── tagging-record-inspector/  # Spec docs
```

## Target State

```
docs/
├── architecture/         # Technical specs
│   ├── sequences/        # Move from docs/architecture/sequences/
│   ├── TARGET-ENRICHMENT-FRAMEWORK.md
│   └── METADATA-EXTRACTION-SPEC.md
├── claude/               # AI context (keep as-is)
├── deployment/           # Deployment guides
│   ├── BASE-MAINNET-DEPLOYMENT-CHECKLIST.md
│   ├── BASE-MAINNET-DUAL-DEPLOYMENT.md
│   └── STAGING-RUNSHEET.md
├── epics/                # Epic specs (keep as-is)
├── issues/               # Issue tracking (keep as-is)
│   └── archive/          # Completed issues
├── marketing/            # Active marketing only (after #557.5)
└── roadmap/              # Consolidated roadmap
    ├── ROADMAP.md        # Primary (from session/)
    ├── ARCHIVE.md        # Historical (from session/ROADMAP-ARCHIVE.md)
    └── BACKLOG.md        # Future work (from session/)
```

## Deliverables

### Create New Directories
- [ ] Create `docs/architecture/`
- [ ] Create `docs/roadmap/`

### Move Files - Roadmap
- [ ] Move `docs/roadmap/ROADMAP.md` → `docs/roadmap/ROADMAP.md`
- [ ] Move `docs/roadmap/ARCHIVE.md` → `docs/roadmap/ARCHIVE.md`
- [ ] Move `docs/roadmap/BACKLOG.md` → `docs/roadmap/BACKLOG.md`
- [ ] Delete `docs/session/STAGING-ROADMAP.md` (stale, superseded by ROADMAP.md)

### Move Files - Architecture
- [ ] Move `docs/architecture/sequences/` → `docs/architecture/sequences/`
- [ ] Move `docs/session/TARGET-ENRICHMENT-FRAMEWORK.md` → `docs/architecture/`
- [ ] Move `docs/session/METADATA-EXTRACTION-SPEC.md` → `docs/architecture/`
- [ ] Move `docs/session/ARCHITECTURE-DISCUSSION.md` → `docs/architecture/`

### Move Files - Deployment
- [ ] Move `docs/session/BASE-MAINNET-DEPLOYMENT-CHECKLIST.md` → `docs/deployment/`
- [ ] Move `docs/session/BASE-MAINNET-DUAL-DEPLOYMENT.md` → `docs/deployment/`
- [ ] Move `docs/STAGING-RUNSHEET.md` → `docs/deployment/`

### Cleanup
- [ ] Delete empty `docs/session/` after moves complete
- [ ] Delete or archive `docs/backlog/` (speculative analyses)
- [ ] Delete or archive `docs/tagging-record-inspector/` (evaluate if still relevant)

### Update References
- [ ] Update CLAUDE.md navigation links
- [ ] Update any cross-references in moved files
- [ ] Update ROADMAP.md if it references old paths

## Verification

```bash
# Verify new structure
ls docs/roadmap/ROADMAP.md
ls docs/architecture/sequences/
ls docs/deployment/

# Verify old locations cleaned up
[ ! -d docs/session ] && echo "✓ session/ cleaned up"
```

## Notes

- Use `git mv` to preserve history
- Update references in same commit as moves
- CLAUDE.md Quick Navigation table needs updating after this
