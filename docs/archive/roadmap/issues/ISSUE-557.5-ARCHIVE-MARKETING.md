# Issue #557.5: Archive Marketing Content to Separate Repository

```yaml
id: #557.5
parent: #557
status: NOT_STARTED
priority: MEDIUM
estimated: "2-3 hours"
dependencies: []
```

## Objective

Move 7MB of archived marketing content to a separate `ets-archive` repository to reduce main repo size while preserving history.

## Content to Archive

| Path | Size | Description |
|------|------|-------------|
| `docs/marketing/artifacts/site-v1-archive/` | 3.5MB | Old Docusaurus documentation site |
| `docs/marketing/content-archive/` | 3.5MB | Pre-TAG-Coins marketing content |

## Deliverables

### Create Archive Repository
- [ ] Create `ets-archive` repository on GitHub
- [ ] Add README explaining purpose (historical artifacts)
- [ ] Set up as private or public (your preference)

### Move Content
- [ ] Copy `docs/marketing/artifacts/site-v1-archive/` to ets-archive
- [ ] Copy `docs/marketing/content-archive/` to ets-archive
- [ ] Commit and push to ets-archive
- [ ] Add reference in ets-archive README to original repo

### Cleanup Main Repo
- [ ] Delete `docs/marketing/artifacts/site-v1-archive/`
- [ ] Delete `docs/marketing/content-archive/`
- [ ] Evaluate remaining `docs/marketing/` content:
  - `voices/` - Old persona documents
  - `campaigns/` - Campaign docs
  - `MARKETING-ROADMAP.md`
  - `MASTER-DOCUMENT.md`

### Update References
- [ ] Add note in `docs/marketing/README.md` pointing to archive repo
- [ ] Update any docs that reference archived content

## Verification

```bash
# Verify size reduction
du -sh docs/marketing/
# Should be significantly smaller (< 500KB)

# Verify archive repo accessible
gh repo view ets-archive
```

## Notes

- This is about repo hygiene, not losing history
- Archive repo can be private if content is sensitive
- Consider whether remaining marketing docs are still relevant
