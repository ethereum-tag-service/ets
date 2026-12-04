# Issue #557.1: Delete Cruft & Empty Directories

```yaml
id: #557.1
parent: #557
status: NOT_STARTED
priority: HIGH
estimated: "1-2 hours"
dependencies: []
```

## Objective

Remove empty directories, deprecated files, and obsolete documentation that add noise to the repository.

## Deliverables

### Empty Directories
- [ ] Delete `library/` (empty, no purpose)
- [ ] Delete `tasks/` (empty, no purpose)

### Deprecated Configuration
- [ ] Delete `packages/contracts/.openzeppelin/polygon-mumbai.json` (Polygon Mumbai sunset)

### Obsolete Documentation
- [ ] Delete `DECISIONS.md` (root) - superseded by ROADMAP epics
- [ ] Delete `docs/session/DECISIONS.md` - superseded by ROADMAP epics
- [ ] Delete `docs/claude/DECISIONS.md` - superseded by ROADMAP epics
- [ ] Delete `docs/session/SESSION-STATUS-2025-09-12.md` - stale snapshot
- [ ] Delete `docs/session/CHANGELOG.md` - duplicate of root CHANGELOG

### Logs Cleanup
- [ ] Delete committed log files in `logs/`
- [ ] Verify `logs/` is properly gitignored

## Verification

```bash
# Verify deletions
[ ! -d library ] && echo "✓ library/ removed"
[ ! -d tasks ] && echo "✓ tasks/ removed"
[ ! -f packages/contracts/.openzeppelin/polygon-mumbai.json ] && echo "✓ polygon-mumbai.json removed"
find . -name "DECISIONS.md" -not -path "./node_modules/*" | wc -l  # Should output: 0
[ ! -f docs/session/SESSION-STATUS-2025-09-12.md ] && echo "✓ stale session file removed"
[ ! -f docs/session/CHANGELOG.md ] && echo "✓ duplicate changelog removed"
```

## Notes

- Create backup branch before starting: `git checkout -b backup/pre-cleanup-$(date +%Y%m%d)`
- Single commit for all deletions is fine (atomic cleanup)
