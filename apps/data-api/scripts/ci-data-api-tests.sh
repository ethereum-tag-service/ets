#!/usr/bin/env bash
set -uo pipefail
FAIL=0
trap 'echo "EXIT TRAP: exit code=$? line=$LINENO FAIL=$FAIL"' EXIT

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DATA_API_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$DATA_API_DIR/../.." && pwd)"

ARTIFACT_DIR="${ARTIFACT_DIR:-$DATA_API_DIR/tests/.ci-artifacts}"
MATCHSTICK_FLAGS="${MATCHSTICK_FLAGS:---recompile}"
RUN_GRAPH_NODE="${RUN_GRAPH_NODE:-false}"
read -r -a MATCHSTICK_FLAG_ARGS <<< "$MATCHSTICK_FLAGS"
VERIFY_MATCHSTICK_RESULTS=true
for matchstick_flag in "${MATCHSTICK_FLAG_ARGS[@]}"; do
  if [ "$matchstick_flag" = "--coverage" ]; then
    VERIFY_MATCHSTICK_RESULTS=false
  fi
done

mkdir -p "$ARTIFACT_DIR"

cat <<EOF_REPRO > "$ARTIFACT_DIR/repro-commands.txt"
# Data API CI parity (run from repo root)
cd $ROOT_DIR
pnpm --filter @ethereum-tag-service/data-api generate-yaml:local
pnpm --filter @ethereum-tag-service/data-api codegen
pnpm --filter @ethereum-tag-service/data-api build
pnpm --filter @ethereum-tag-service/data-api exec graph test $MATCHSTICK_FLAGS
pnpm --filter @ethereum-tag-service/data-api test:graph-node
EOF_REPRO

{
  echo "node: $(node --version 2>/dev/null || echo unknown)"
  echo "pnpm: $(pnpm --version 2>/dev/null || echo unknown)"
  echo "graph: $(pnpm --filter @ethereum-tag-service/data-api exec graph --version 2>/dev/null || echo unknown)"
} > "$ARTIFACT_DIR/environment.txt"

run_step() {
  local name="$1"
  shift
  local log_file="$ARTIFACT_DIR/${name}.log"

  echo "==> $name" | tee "$log_file"
  "$@" 2>&1 | tee -a "$log_file"
  local pipeline_status=("${PIPESTATUS[@]}")
  local status=${pipeline_status[0]}

  if [ "${pipeline_status[1]}" -ne 0 ]; then
    status=${pipeline_status[1]}
  fi

  if [ "$status" -ne 0 ]; then
    echo "Step $name failed with exit code $status" | tee -a "$log_file"
    FAIL=1
  fi
}

verify_matchstick_log() {
  local step_name="$1"
  local log_file="$ARTIFACT_DIR/${step_name}.log"

  node "$SCRIPT_DIR/verify-matchstick-results.cjs" "$log_file" 2>&1 | tee -a "$log_file"
  local pipeline_status=("${PIPESTATUS[@]}")

  if [ "${pipeline_status[0]}" -ne 0 ] || [ "${pipeline_status[1]}" -ne 0 ]; then
    echo "Step $step_name produced invalid Matchstick results" | tee -a "$log_file"
    FAIL=1
  fi
}

collect_artifacts() {
  if [ -f "$DATA_API_DIR/tests/.latest.json" ]; then
    cp "$DATA_API_DIR/tests/.latest.json" "$ARTIFACT_DIR/matchstick.latest.json"
  fi

  if [ -d "$DATA_API_DIR/tests/.docker" ]; then
    rm -rf "$ARTIFACT_DIR/matchstick.docker"
    cp -R "$DATA_API_DIR/tests/.docker" "$ARTIFACT_DIR/matchstick.docker"
  fi

  if [ -f "$DATA_API_DIR/tests/failed-queries.json" ]; then
    cp "$DATA_API_DIR/tests/failed-queries.json" "$ARTIFACT_DIR/failed-queries.json"
  elif [ -f "$DATA_API_DIR/tests/.graph-node/failed-queries.json" ]; then
    cp "$DATA_API_DIR/tests/.graph-node/failed-queries.json" "$ARTIFACT_DIR/failed-queries.json"
  else
    echo "[]" > "$ARTIFACT_DIR/failed-queries.json"
  fi

  if command -v docker >/dev/null 2>&1; then
    docker ps -a --format '{{.Names}}' > "$ARTIFACT_DIR/docker-containers.txt" || true
    docker ps -a --format '{{.Names}}' | grep -E '(graph-node|ipfs|postgres|graph)' | while read -r name; do
      [ -z "$name" ] && continue
      docker logs "$name" > "$ARTIFACT_DIR/docker-${name}.log" 2>&1 || true
    done
  fi
}

cd "$ROOT_DIR" || exit 1

# Verify the fail-closed result parser before trusting any Matchstick output.
run_step "matchstick-result-parser-tests" pnpm --filter @ethereum-tag-service/data-api --fail-if-no-match test:matchstick-results
if [ $FAIL -ne 0 ]; then
  echo "FATAL: Matchstick result parser tests failed, cannot continue" | tee -a "$ARTIFACT_DIR/fatal.log"
  collect_artifacts
  exit 1
fi

# Phase 1: Build pipeline — fail fast (tests against stale codegen are meaningless)
run_step "contracts-compile" pnpm --filter @ethereum-tag-service/contracts compile
if [ $FAIL -ne 0 ]; then
  echo "FATAL: contracts compile failed, cannot continue" | tee -a "$ARTIFACT_DIR/fatal.log"
  collect_artifacts
  exit 1
fi

run_step "contracts-build" pnpm --filter @ethereum-tag-service/contracts build
if [ $FAIL -ne 0 ]; then
  echo "FATAL: contracts build failed, cannot continue" | tee -a "$ARTIFACT_DIR/fatal.log"
  collect_artifacts
  exit 1
fi

# Use baseSepolia addresses for CI (local deployment has empty addresses without Anvil)
export ANVIL_TARGET="${ANVIL_TARGET:-baseSepolia}"
run_step "data-api-generate-yaml" pnpm --filter @ethereum-tag-service/data-api generate-yaml:local
if [ $FAIL -ne 0 ]; then
  echo "FATAL: generate-yaml failed, cannot continue" | tee -a "$ARTIFACT_DIR/fatal.log"
  collect_artifacts
  exit 1
fi

run_step "data-api-codegen" pnpm --filter @ethereum-tag-service/data-api codegen
if [ $FAIL -ne 0 ]; then
  echo "FATAL: codegen failed, cannot continue" | tee -a "$ARTIFACT_DIR/fatal.log"
  collect_artifacts
  exit 1
fi

run_step "data-api-build" pnpm --filter @ethereum-tag-service/data-api build
if [ $FAIL -ne 0 ]; then
  echo "FATAL: build failed, cannot continue" | tee -a "$ARTIFACT_DIR/fatal.log"
  collect_artifacts
  exit 1
fi

# Classification fixture drift guard: the AssemblyScript copy of the pinned
# channel-api-types classification rows must match the canonical export
# byte-for-byte, or the Matchstick parity tests are testing stale inputs.
run_step "data-api-classification-fixtures" pnpm --filter @ethereum-tag-service/data-api test:classification-fixtures

# Phase 2: Tests — run suites individually to avoid AS compiler crash on combined compilation
# (AS 0.19.23 internal assertion failure when compiling 20+ suites together)
MATCHSTICK_SUITES_EXECUTED=0
for suite_dir in "$DATA_API_DIR"/tests/*/; do
  suite_name=$(basename "$suite_dir")
  # Skip non-test directories
  [ -d "$suite_dir" ] || continue
  [ "$suite_name" = "shared" ] && continue || true
  [ "$suite_name" = "e2e" ] && continue || true
  [ "$suite_name" = ".docker" ] && continue || true
  [ "$suite_name" = ".ci-artifacts" ] && continue || true
  step_name="matchstick-${suite_name}"
  MATCHSTICK_SUITES_EXECUTED=$((MATCHSTICK_SUITES_EXECUTED + 1))
  run_step "$step_name" pnpm --filter @ethereum-tag-service/data-api exec graph test "$suite_name" "${MATCHSTICK_FLAG_ARGS[@]}"
  if [ "$VERIFY_MATCHSTICK_RESULTS" = "true" ]; then
    verify_matchstick_log "$step_name"
  else
    echo "Skipping result-summary verification for $step_name: coverage mode emits no summary" | tee -a "$ARTIFACT_DIR/${step_name}.log"
  fi
done

if [ "$MATCHSTICK_SUITES_EXECUTED" -eq 0 ]; then
  echo "FATAL: no Matchstick suites were executed" | tee -a "$ARTIFACT_DIR/fatal.log"
  FAIL=1
fi

if [ "$RUN_GRAPH_NODE" = "true" ]; then
  # The smoke skips (exit 0, reasons listed) when its prerequisites — Docker,
  # Foundry cast, ALCHEMY_API_KEY, deployer/platform keys, built ets-cli — are
  # absent. Set ETS_E2E_ALLOW_SKIP=0 to make missing prerequisites fail.
  export ETS_E2E_ALLOW_SKIP="${ETS_E2E_ALLOW_SKIP:-1}"
  run_step "data-api-graph-node" pnpm --filter @ethereum-tag-service/data-api test:graph-node
fi

collect_artifacts
echo "Final FAIL status: $FAIL"
exit $FAIL
