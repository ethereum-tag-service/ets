# Issue #557.7: Add CODEOWNERS

```yaml
id: #557.7
parent: #557
status: NOT_STARTED
priority: LOW
estimated: "30 minutes"
dependencies: []
```

## Objective

Establish clear code ownership for PR review routing.

## Deliverables

### CODEOWNERS File
- [ ] Create `.github/CODEOWNERS`

```
# Default owner for everything
* @mhpaler

# Specific ownership
/packages/contracts/           @mhpaler
/apps/temporal-processor/      @mhpaler
/docs/                         @mhpaler
CLAUDE.md                      @mhpaler
```

## Verification

```bash
# Verify CODEOWNERS syntax
cat .github/CODEOWNERS
```

## Notes

- CODEOWNERS requires branch protection to be enforced
- Start simple, expand ownership as team grows
- Existing GH workflows handle CI - no new doc-lint workflow needed
