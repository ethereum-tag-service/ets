# Issue #557.2: Fix Broken Developer Documentation

```yaml
id: #557.2
parent: #557
status: NOT_STARTED
priority: HIGH
estimated: "1-2 hours"
dependencies: []
```

## Objective

Fix broken references and outdated content in developer-facing documentation.

## Deliverables

### DEVELOPER.md Fixes
- [ ] Replace `./scripts/start-local-stack.sh` with `./scripts/stack/stack-manager.sh start all --profile dev-full`
- [ ] Update Node.js version reference (currently says v20.15.0, should be v20.19.4)
- [ ] Verify all script references actually exist
- [ ] Update architecture diagram if outdated

### ENVIRONMENT-SETUP.md
- [ ] Evaluate: merge into DEVELOPER.md or keep separate?
- [ ] Fix any broken references

### Cross-Reference Audit
- [ ] Check all `./scripts/` references in docs/ folder
- [ ] Verify linked files exist

## Verification

```bash
# Check that referenced scripts exist
grep -rh "scripts/" DEVELOPER.md | grep -oE '\./scripts/[^ ]+' | while read script; do
  [ -f "$script" ] || echo "Missing: $script"
done
```

## Notes

- DEVELOPER.md is a public-facing document - quality matters
- Consider whether ENVIRONMENT-SETUP.md adds value or creates duplication
