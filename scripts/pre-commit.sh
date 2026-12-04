#!/usr/bin/env sh
# Pre-commit hook: validates branch, runs linters with auto-fix, re-stages fixes.
# Uses stash to preserve partial staging (lint-staged style).
set -eu

# Capture staged file paths (NUL-delimited for safe handling of spaces)
STAGED_TMP="$(mktemp)"
trap 'rm -f "$STAGED_TMP"' EXIT
git diff --cached --name-only -z --diff-filter=ACMR > "$STAGED_TMP"

# Nothing staged? Exit early.
if [ ! -s "$STAGED_TMP" ]; then
  exit 0
fi

# Stash unstaged changes while keeping the index intact.
# This prevents linters from seeing (or staging) unrelated working tree changes.
STASHED=0
if ! git diff --quiet; then
  if git stash push --keep-index -u -m "pre-commit: unstaged changes" >/dev/null 2>&1; then
    STASHED=1
  fi
fi

# Restore stash on exit (success or failure)
restore_stash() {
  if [ "$STASHED" -eq 1 ]; then
    git stash pop >/dev/null 2>&1 || {
      echo "WARNING: pre-commit stash pop had conflicts. Run 'git stash pop' manually." >&2
    }
  fi
}
trap 'rm -f "$STAGED_TMP"; restore_stash' EXIT

# 1. Validate branch
pnpm bun run ./scripts/validateUpstreamBranch.ts pre-commit

# 2. Markdownlint with auto-fix, then re-stage only originally staged files
pnpm markdownlint-cli2 --fix
xargs -0 git add -- < "$STAGED_TMP"

# 3. Biome: fix staged files by explicit path (avoids --staged flag restaging bugs)
#    See: https://github.com/biomejs/biome/issues/3608
xargs -0 pnpm exec biome check --fix --no-errors-on-unmatched --files-ignore-unknown=true -- < "$STAGED_TMP"
xargs -0 git add -- < "$STAGED_TMP"

# 4. Biome verify: re-check staged files to catch any restaging failures early
#    Without this, formatting issues only surface in CI.
xargs -0 pnpm exec biome check --no-errors-on-unmatched --files-ignore-unknown=true -- < "$STAGED_TMP"

# 5. Final lint check (sherif)
pnpm lint:repo
