# Issue #557.6: Delete Legacy Tests Package

```yaml
id: #557.6
parent: #557
status: NOT_STARTED
priority: LOW
estimated: "30 minutes"
dependencies: []
```

## Objective

Remove the `packages/legacy-tests/` package which contains Hardhat 2 era tests that are no longer maintained or relevant.

## Background

The `legacy-tests` package contains:
- `ETS.test.ts` (64KB) - Large legacy test suite
- `setup.ts` - Test setup
- `index.disabled.js` - Disabled test entry
- `debug-tests-archive/` - 7 archived test files

These tests were written for Hardhat 2 and are not compatible with the current Hardhat 3 setup. They serve no purpose beyond historical reference, which isn't valuable enough to justify keeping in the repo.

## Deliverables

- [ ] Verify no other packages depend on `legacy-tests`
- [ ] Delete `packages/legacy-tests/` directory
- [ ] Remove from pnpm-workspace.yaml if listed
- [ ] Run `pnpm install` to update lockfile

## Verification

```bash
# Verify no dependencies
grep -r "legacy-tests" packages/*/package.json apps/*/package.json

# Verify deletion
[ ! -d packages/legacy-tests ] && echo "✓ legacy-tests removed"

# Verify build still works
pnpm build
```

## Notes

- User confirmed: delete entirely (no archive needed)
- Content is from Hardhat 2 era and patterns have evolved significantly
