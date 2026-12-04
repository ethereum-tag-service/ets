#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
STACK_DIR="$ROOT_DIR/scripts/stack"
STACK_MANAGER="$STACK_DIR/stack-manager.sh"
STACK_STATE_DIR="$ROOT_DIR/.stack"
LOGS_DIR="$STACK_STATE_DIR/logs"
EVIDENCE_BASE="${PATH_A_E2E_EVIDENCE_DIR:-$STACK_STATE_DIR/evidence/path-a-fresh/$(date -u +%Y%m%dT%H%M%SZ)}"
PATH_A_E2E_ALLOW_SKIP="${PATH_A_E2E_ALLOW_SKIP:-0}"
PATH_A_E2E_LEAVE_RUNNING="${PATH_A_E2E_LEAVE_RUNNING:-0}"
PATH_A_E2E_SLA_SECONDS="${PATH_A_E2E_SLA_SECONDS:-180}"
PATH_A_E2E_POLL_SECONDS="${PATH_A_E2E_POLL_SECONDS:-3}"

SCENARIO_SUMMARY_FILES=()

# shellcheck source=../stack/lib/fresh-guard.sh
source "$STACK_DIR/lib/fresh-guard.sh"

usage() {
    cat << EOF
Usage: $(basename "$0") [--check]

Opt-in Path A fresh-stack e2e harness. It runs:
  ./scripts/stack/stack-manager.sh start all --profile dev-full --fresh

Evidence is written to:
  $EVIDENCE_BASE

Environment:
  PATH_A_E2E_ALLOW_SKIP=1       Exit 0 with machine-readable skip when local deps/secrets are missing
  PATH_A_E2E_EVIDENCE_DIR=path  Override evidence directory
  PATH_A_E2E_LEAVE_RUNNING=1    Leave the stack running and record that choice
  PATH_A_E2E_SLA_SECONDS=180    Smoke wait budget for subgraph visibility
  PATH_A_E2E_POLL_SECONDS=3     Smoke polling interval
EOF
}

load_e2e_env() {
    for env_file in "$ROOT_DIR/.env.local" "$ROOT_DIR/.env"; do
        if [[ -f "$env_file" ]]; then
            set -a
            # shellcheck source=/dev/null
            source "$env_file"
            set +a
        fi
    done
}

has_cli_private_key() {
    if [[ -n "${PRIVATE_KEY:-}" ]]; then
        return 0
    fi

    local config_paths=()
    [[ -n "${XDG_CONFIG_HOME:-}" ]] && config_paths+=("$XDG_CONFIG_HOME/ets/.env")
    [[ -n "${HOME:-}" ]] && config_paths+=("$HOME/.config/ets/.env")

    for config_path in "${config_paths[@]}"; do
        if [[ -f "$config_path" ]] && grep -Eq '^PRIVATE_KEY="?0x?[0-9a-fA-F]{64}"?$' "$config_path"; then
            return 0
        fi
    done

    return 1
}

check_prereqs() {
    local missing=()
    for tool in bash curl node pnpm cast docker; do
        command -v "$tool" >/dev/null 2>&1 || missing+=("tool:$tool")
    done

    if command -v docker >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then
        missing+=("docker:daemon-unavailable")
    fi

    for env_key in ETS_DEPLOYER_KEY ETS_PLATFORM_KEY; do
        [[ -n "${!env_key:-}" ]] || missing+=("env:$env_key")
    done

    has_cli_private_key || missing+=("env-or-config:PRIVATE_KEY")

    if [[ ${#missing[@]} -gt 0 ]]; then
        printf '%s\n' "${missing[@]}"
        return 1
    fi
}

sanitize_file() {
    local raw_file=$1
    local sanitized_file=$2

    if [[ -f "$raw_file" ]]; then
        fresh_sanitize_stream < "$raw_file" > "$sanitized_file"
        rm -f "$raw_file"
    fi
}

stat_mtime_seconds() {
    stat -c %Y "$1" 2>/dev/null || stat -f %m "$1"
}

write_prereq_summary() {
    local status=$1
    local reasons_file=$2
    mkdir -p "$EVIDENCE_BASE"

    STATUS="$status" EVIDENCE_DIR="$EVIDENCE_BASE" REASONS_FILE="$reasons_file" node - "$EVIDENCE_BASE/summary.json" <<'NODE'
const fs = require("fs");
const output = process.argv[2];
const reasons = fs.readFileSync(process.env.REASONS_FILE, "utf8").trim().split(/\n/).filter(Boolean);
const summary = {
  status: process.env.STATUS,
  reason: "missing local prerequisites",
  missing: reasons,
  evidenceDir: process.env.EVIDENCE_DIR,
  startedAt: new Date().toISOString(),
  finishedAt: new Date().toISOString(),
};
fs.writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary));
NODE
}

collect_runtime_metadata() {
    local scenario_dir=$1
    local chain_id="unknown"
    local fork_block="unknown"
    local subgraph_block="unknown"
    local smoke_tag=""

    chain_id=$(fresh_chain_id_decimal "http://127.0.0.1:8545" 2>/dev/null || echo "unknown")
    [[ -f "$ROOT_DIR/apps/data-api/.fork-block" ]] && fork_block="$(cat "$ROOT_DIR/apps/data-api/.fork-block")"
    [[ -f "$scenario_dir/smoke/tag.txt" ]] && smoke_tag="$(cat "$scenario_dir/smoke/tag.txt")"

    local subgraph_response="$scenario_dir/subgraph-meta.raw.json"
    if curl -sS --max-time 10 \
        -H "content-type: application/json" \
        -d '{"query":"{ _meta { block { number } } }"}' \
        "http://localhost:8000/subgraphs/name/ets-local" > "$subgraph_response" 2>/dev/null; then
        subgraph_block=$(node - "$subgraph_response" <<'NODE' 2>/dev/null || echo "unknown"
const fs = require("fs");
const payload = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
console.log(payload.data?._meta?.block?.number ?? "unknown");
NODE
)
    fi
    sanitize_file "$subgraph_response" "$scenario_dir/subgraph-meta.json"

    CHAIN_ID_VALUE="$chain_id" \
    FORK_BLOCK="$fork_block" \
    SUBGRAPH_BLOCK="$subgraph_block" \
    SMOKE_TAG="$smoke_tag" \
    node - "$scenario_dir/runtime.json" <<'NODE'
const fs = require("fs");
const output = process.argv[2];
const runtime = {
  chainId: process.env.CHAIN_ID_VALUE,
  forkBlock: process.env.FORK_BLOCK,
  subgraphBlock: process.env.SUBGRAPH_BLOCK,
  smokeTag: process.env.SMOKE_TAG,
  healthUrls: {
    anvilRpc: "http://127.0.0.1:8545",
    subgraph: "http://localhost:8000/subgraphs/name/ets-local",
    channelApiHealth: "http://127.0.0.1:3001/healthz",
    channelApiCapabilities: "http://127.0.0.1:3001/channels/ETSChannel/capabilities",
  },
};
fs.writeFileSync(output, `${JSON.stringify(runtime, null, 2)}\n`);
NODE
}

collect_smoke_timings() {
    local scenario_dir=$1
    local smoke_log="$LOGS_DIR/smoke.log"
    local sanitized_log="$scenario_dir/smoke-runner.log"

    if [[ -f "$smoke_log" ]]; then
        fresh_sanitize_stream < "$smoke_log" > "$sanitized_log"
        node - "$sanitized_log" "$scenario_dir/smoke-step-timings.tsv" <<'NODE' || true
const fs = require("fs");
const input = process.argv[2];
const output = process.argv[3];
const lines = fs.readFileSync(input, "utf8").split(/\n/);
const rows = ["step\tduration_seconds"];
let current = null;
for (const line of lines) {
  const stepMatch = line.match(/^->\s+(.+)$/);
  if (stepMatch) {
    current = stepMatch[1];
    continue;
  }
  const durationMatch = line.match(/^\s+Duration:\s+(\d+)s$/);
  if (current && durationMatch) {
    rows.push(`${current}\t${durationMatch[1]}`);
    current = null;
  }
}
fs.writeFileSync(output, `${rows.join("\n")}\n`);
NODE
    fi
}

collect_log_tails() {
    local scenario_dir=$1
    local tails_dir="$scenario_dir/log-tails"
    mkdir -p "$tails_dir"

    for log_name in anvil graph-node channel-api; do
        local log_file="$LOGS_DIR/$log_name.log"
        local output_file="$tails_dir/$log_name.tail.log"
        if [[ -f "$log_file" ]]; then
            tail -n 120 "$log_file" | fresh_sanitize_stream > "$output_file"
        else
            echo "No log file found: $log_file" > "$output_file"
        fi
    done
}

stop_stack_for_scenario() {
    local scenario_dir=$1

    if [[ "$PATH_A_E2E_LEAVE_RUNNING" == "1" ]]; then
        cat > "$scenario_dir/stop.json" << EOF
{"leftRunning":true,"reason":"PATH_A_E2E_LEAVE_RUNNING=1"}
EOF
        return 0
    fi

    local raw_stdout="$scenario_dir/stop.stdout.raw.log"
    local raw_stderr="$scenario_dir/stop.stderr.raw.log"
    set +e
    "$STACK_MANAGER" stop all > "$raw_stdout" 2> "$raw_stderr"
    local stop_code=$?
    set -e
    sanitize_file "$raw_stdout" "$scenario_dir/stop.stdout.log"
    sanitize_file "$raw_stderr" "$scenario_dir/stop.stderr.log"
    echo "$stop_code" > "$scenario_dir/stop.exit-code"
}

write_scenario_summary() {
    local scenario=$1
    local scenario_dir=$2
    local status=$3
    local exit_code=$4
    local started_at=$5
    local duration_seconds=$6
    local tags_create_seconds=$7
    local tags_list_visible_seconds=$8
    local summary_file="$scenario_dir/summary.json"

    SCENARIO="$scenario" \
    STATUS="$status" \
    EXIT_CODE="$exit_code" \
    STARTED_AT="$started_at" \
    DURATION_SECONDS="$duration_seconds" \
    TAGS_CREATE_SECONDS="$tags_create_seconds" \
    TAGS_LIST_VISIBLE_SECONDS="$tags_list_visible_seconds" \
    EVIDENCE_DIR="$scenario_dir" \
    LEFT_RUNNING="$PATH_A_E2E_LEAVE_RUNNING" \
    node - "$summary_file" <<'NODE'
const fs = require("fs");
const output = process.argv[2];
const numberOrNull = (value) => value === "" ? null : Number(value);
const summary = {
  scenario: process.env.SCENARIO,
  status: process.env.STATUS,
  exitCode: Number(process.env.EXIT_CODE),
  evidenceDir: process.env.EVIDENCE_DIR,
  startedAt: process.env.STARTED_AT,
  finishedAt: new Date().toISOString(),
  durationSeconds: Number(process.env.DURATION_SECONDS),
  stopToTagsCreateSeconds: numberOrNull(process.env.TAGS_CREATE_SECONDS),
  stopToTagsListVisibleSeconds: numberOrNull(process.env.TAGS_LIST_VISIBLE_SECONDS),
  leftRunning: process.env.LEFT_RUNNING === "1",
};
fs.writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary));
NODE
    SCENARIO_SUMMARY_FILES+=("$summary_file")
}

run_scenario() {
    local scenario=$1
    local scenario_dir="$EVIDENCE_BASE/$scenario"
    mkdir -p "$scenario_dir"

    local started_at
    local start_epoch
    local end_epoch
    local exit_code=0
    local raw_stdout="$scenario_dir/start-all-fresh.stdout.raw.log"
    local raw_stderr="$scenario_dir/start-all-fresh.stderr.raw.log"
    local env_args=(
        "SMOKE_EVIDENCE_DIR=$scenario_dir/smoke"
        "SMOKE_INDEX_SLA_SECONDS=$PATH_A_E2E_SLA_SECONDS"
        "SMOKE_POLL_SECONDS=$PATH_A_E2E_POLL_SECONDS"
    )

    started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    start_epoch="$(date +%s)"
    set +e
    env "${env_args[@]}" "$STACK_MANAGER" start all --profile dev-full --fresh > "$raw_stdout" 2> "$raw_stderr"
    exit_code=$?
    set -e
    end_epoch="$(date +%s)"

    sanitize_file "$raw_stdout" "$scenario_dir/start-all-fresh.stdout.log"
    sanitize_file "$raw_stderr" "$scenario_dir/start-all-fresh.stderr.log"
    echo "$exit_code" > "$scenario_dir/start-all-fresh.exit-code"

    collect_runtime_metadata "$scenario_dir"
    collect_smoke_timings "$scenario_dir"

    local tags_create_seconds=""
    local tags_list_visible_seconds=""
    if [[ -f "$scenario_dir/smoke/13-create-smoke-tag-through-cli.log" ]]; then
        tags_create_seconds=$(( $(stat_mtime_seconds "$scenario_dir/smoke/13-create-smoke-tag-through-cli.log") - start_epoch ))
    fi
    if [[ -f "$scenario_dir/smoke/14-wait-for-smoke-tag-in-subgraph-list.log" ]]; then
        tags_list_visible_seconds=$(( $(stat_mtime_seconds "$scenario_dir/smoke/14-wait-for-smoke-tag-in-subgraph-list.log") - start_epoch ))
    fi

    stop_stack_for_scenario "$scenario_dir"
    collect_log_tails "$scenario_dir"

    local status="passed"
    [[ $exit_code -eq 0 ]] || status="failed"
    write_scenario_summary "$scenario" "$scenario_dir" "$status" "$exit_code" "$started_at" "$((end_epoch - start_epoch))" "$tags_create_seconds" "$tags_list_visible_seconds"
    return "$exit_code"
}

write_final_summary() {
    mkdir -p "$EVIDENCE_BASE"

    EVIDENCE_DIR="$EVIDENCE_BASE" node - "$EVIDENCE_BASE/summary.json" "${SCENARIO_SUMMARY_FILES[@]}" <<'NODE'
const fs = require("fs");
const [output, ...files] = process.argv.slice(2);
const scenarios = files.map((file) => JSON.parse(fs.readFileSync(file, "utf8")));
const status = scenarios.some((scenario) => scenario.status === "failed")
  ? "failed"
  : scenarios.some((scenario) => scenario.status === "passed")
    ? "passed"
    : "skipped";
const summary = {
  status,
  evidenceDir: process.env.EVIDENCE_DIR,
  generatedAt: new Date().toISOString(),
  scenarios,
};
fs.writeFileSync(output, `${JSON.stringify(summary, null, 2)}\n`);
console.log(JSON.stringify(summary));
NODE
}

main() {
    case "${1:-}" in
        --help|-h)
            usage
            return 0
            ;;
        --check|"")
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            return 1
            ;;
    esac

    mkdir -p "$EVIDENCE_BASE"
    load_e2e_env

    local prereq_file="$EVIDENCE_BASE/prereq-missing.txt"
    if ! check_prereqs > "$prereq_file"; then
        if [[ "$PATH_A_E2E_ALLOW_SKIP" == "1" ]]; then
            write_prereq_summary "skipped" "$prereq_file"
            return 0
        fi
        write_prereq_summary "failed" "$prereq_file"
        return 1
    fi
    rm -f "$prereq_file"

    if [[ "${1:-}" == "--check" ]]; then
        EVIDENCE_DIR="$EVIDENCE_BASE" node -e 'const summary={status:"ok",evidenceDir:process.env.EVIDENCE_DIR,checkedAt:new Date().toISOString()}; console.log(JSON.stringify(summary));'
        return 0
    fi

    local failed=0
    if ! run_scenario "fresh"; then
        failed=1
    fi

    write_final_summary
    return "$failed"
}

main "$@"
