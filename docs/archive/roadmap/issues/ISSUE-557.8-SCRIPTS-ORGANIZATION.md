# Issue #557.8: Organize scripts/ Directory

```yaml
id: #557.8
parent: #557
status: NOT_STARTED
priority: MEDIUM
estimated: "2-3 hours"
dependencies: []
```

## Objective

Audit and organize the scripts/ directory for clarity, discoverability, and maintainability.

## Current State

```
scripts/
├── stack/                          # ✓ Well-organized subdirectory
├── temporal/                       # ✓ Well-organized subdirectory
├── check-temporal-infrastructure.sh
├── debug-relayer.js
├── force-cleanup-local-stack.sh
├── formatPackageJson.ts
├── manage-temporal-workers.sh
├── post-release-sync.ts
├── README-post-release-sync.md
├── redeploy-subgraph.sh
├── restart-temporal-processor.sh
├── safe-commit.sh
├── setup-temporal-infrastructure.sh
├── setupFork.ts
├── start-stack.sh
├── start-temporal-infrastructure.sh
├── stop-temporal-infrastructure.sh
├── temp_log_viewer.sh
├── test-tag-creation.js
├── testRenderBuild.sh
├── updateVersion.ts
├── validateUpstreamBranch.ts
└── view-logs.sh
```

**Issues:**
- 22 files at root level (should be organized into subdirs)
- Mixed file extensions (.sh, .ts, .js) with no clear pattern
- Some scripts may be obsolete or duplicated
- Inconsistent naming (camelCase vs kebab-case)
- README only exists for one script

## Target State

```
scripts/
├── build/                    # Build-related scripts
│   └── formatPackageJson.ts
├── deployment/               # Deployment scripts
│   ├── redeploy-subgraph.sh
│   └── setupFork.ts
├── dev/                      # Development utilities
│   ├── debug-relayer.js
│   ├── safe-commit.sh
│   ├── test-tag-creation.js
│   ├── validateUpstreamBranch.ts
│   └── view-logs.sh
├── release/                  # Release management
│   ├── post-release-sync.ts
│   ├── README.md
│   └── updateVersion.ts
├── stack/                    # ✓ Keep as-is
├── temporal/                 # ✓ Keep as-is (merge loose temporal scripts)
└── README.md                 # Directory overview
```

## Deliverables

### Audit Phase
- [ ] List all scripts and their purpose
- [ ] Identify obsolete scripts (candidates for deletion)
- [ ] Identify duplicates or overlapping functionality
- [ ] Check which scripts are referenced in package.json or docs

### Organization Phase
- [ ] Create subdirectories: `build/`, `deployment/`, `dev/`, `release/`
- [ ] Move scripts to appropriate subdirectories using `git mv`
- [ ] Merge loose temporal-* scripts into `temporal/` subdir
- [ ] Standardize naming to kebab-case

### Cleanup Phase
- [ ] Delete obsolete scripts
- [ ] Add README.md with script directory overview
- [ ] Update package.json script references
- [ ] Update documentation references

## Scripts to Evaluate

| Script | Purpose | Action |
|--------|---------|--------|
| `start-stack.sh` | Deprecated? | Likely delete (replaced by stack-manager.sh) |
| `force-cleanup-local-stack.sh` | Force cleanup | Keep or merge into stack/ |
| `temp_log_viewer.sh` | Temporary utility | Likely delete |
| `testRenderBuild.sh` | Test builds | Evaluate if still used |
| `check-temporal-infrastructure.sh` | Temporal check | Move to temporal/ |
| `manage-temporal-workers.sh` | Temporal workers | Move to temporal/ |
| `setup-temporal-infrastructure.sh` | Temporal setup | Move to temporal/ |
| `start-temporal-infrastructure.sh` | Temporal start | Move to temporal/ |
| `stop-temporal-infrastructure.sh` | Temporal stop | Move to temporal/ |
| `restart-temporal-processor.sh` | Temporal restart | Move to temporal/ |

## Verification

```bash
# Verify structure
ls -la scripts/*/

# Verify no broken references
grep -r "scripts/" package.json DEVELOPER.md CLAUDE.md | grep -v node_modules

# Verify scripts still work
./scripts/stack/stack-manager.sh status
```

## Notes

- Use `git mv` to preserve history
- Update all references in same commit as moves
- `stack/` and `temporal/` subdirs are already well-organized - use as model
- Consider adding a `scripts/README.md` as directory documentation
