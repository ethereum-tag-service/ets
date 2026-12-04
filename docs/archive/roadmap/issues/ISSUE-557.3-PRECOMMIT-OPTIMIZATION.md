# Issue #557.3: Optimize Pre-commit Hook Performance

```yaml
id: #557.3
parent: #557
status: NOT_STARTED
priority: MEDIUM
estimated: "2-3 hours"
dependencies: []
```

## Objective

Reduce pre-commit hook execution time from 30-60 seconds to under 5 seconds by linting only staged files.

## Problem

Current pre-commit runs full `pnpm lint` on entire codebase, causing:
- 30-60 second delay on every commit
- Developers tempted to use `--no-verify`
- Friction in rapid iteration workflows

## Deliverables

### Install lint-staged
- [ ] Add `lint-staged` as devDependency
- [ ] Configure lint-staged in package.json

### Update Pre-commit Hook
- [ ] Modify simple-git-hooks to use lint-staged
- [ ] Keep `pnpm lint:repo` (sherif) as it's fast enough

### Configuration

```json
// package.json additions
{
  "devDependencies": {
    "lint-staged": "^15.0.0"
  },
  "lint-staged": {
    "*.{ts,tsx,js,jsx}": ["biome check --fix"],
    "*.{json,md}": ["biome format --write"]
  },
  "simple-git-hooks": {
    "pre-commit": "pnpm lint-staged && pnpm lint:repo"
  }
}
```

### Reinstall Hooks
- [ ] Run `pnpm simple-git-hooks` to update hooks

## Verification

```bash
# Test commit performance
echo "// test" >> /tmp/test.ts
git add /tmp/test.ts
time git commit --dry-run -m "test"
# Should complete in <5 seconds
```

## Notes

- Keep `lint:repo` (sherif) - it's fast and catches dependency issues
- Full `pnpm lint` can still be run manually or in CI
- This is a DX improvement, not a quality reduction
