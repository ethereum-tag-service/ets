#!/usr/bin/env bash
# Shared smoke-test runner utilities.

SMOKE_STEP_INDEX=0
SMOKE_LAST_LOG=""

smoke_load_env() {
    for env_file in "$ROOT_DIR/.env.local" "$ROOT_DIR/.env"; do
        if [[ -f "$env_file" ]]; then
            set -a
            # shellcheck source=/dev/null
            source "$env_file"
            set +a
        fi
    done
}

smoke_prepare_context() {
    rm -rf "$SMOKE_EVIDENCE_DIR"
    mkdir -p "$SMOKE_EVIDENCE_DIR"

    export NO_COLOR=1
    export CI=1
    export STACK_PROFILE="${STACK_PROFILE:-dev-full}"
    export STACK_FRESH="${STACK_FRESH:-1}"
    export BLOCKCHAIN_MODE="anvil"
    export ANVIL_TARGET="baseSepolia"
    export CHAIN_ID="84532"
    export RPC_URL="${SMOKE_RPC_URL:-http://127.0.0.1:8545}"
    export RPC_URL_ANVIL_FORK="$RPC_URL"
    export ETS_SUBGRAPH_URL="${ETS_SUBGRAPH_URL:-http://localhost:8000/subgraphs/name/ets-local}"
}

smoke_sanitize_file() {
    local raw_file=$1
    local sanitized_file=$2

    if ! fresh_sanitize_stream < "$raw_file" > "$sanitized_file"; then
        rm -f "$sanitized_file" "$raw_file"
        echo "Smoke log sanitizer failed; removed unsanitized evidence for $sanitized_file" >&2
        return 1
    fi
    rm -f "$raw_file"
}

smoke_safe_name() {
    printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | tr -cs 'a-z0-9' '-' | sed 's/^-//; s/-$//'
}

smoke_tail_related_logs() {
    echo
    echo "  Related sanitized log tails:"
    for log_file in \
        "$LOGS_DIR/graph-node.log" \
        "$LOGS_DIR/channel-api.log" \
        "$LOGS_DIR/anvil.log"; do
        echo "  --- $log_file ---"
        fresh_tail_log "$log_file" 15
    done
}

smoke_report_failure() {
    local step_name=$1
    local command_text=$2
    local log_file=$3
    local exit_code=$4
    local duration=$5

    echo "FAIL Smoke failed: $step_name"
    echo "  Command: $(fresh_redact_text "$command_text")"
    echo "  Duration: ${duration}s"
    echo "  Exit code: $exit_code"
    echo "  Step log: $log_file"
    smoke_tail_related_logs
    echo
    echo "  Sanitized stdout/stderr tail:"
    fresh_tail_log "$log_file" 80
}

smoke_step_func() {
    local step_name=$1
    shift

    SMOKE_STEP_INDEX=$((SMOKE_STEP_INDEX + 1))
    local safe_name
    safe_name=$(smoke_safe_name "$step_name")
    local log_file
    log_file=$(printf '%s/%02d-%s.log' "$SMOKE_EVIDENCE_DIR" "$SMOKE_STEP_INDEX" "$safe_name")
    local raw_log="$log_file.raw"
    local command_text="$*"
    local start_seconds=$SECONDS
    local exit_code=0

    echo "-> $step_name"
    echo "  Command: $(fresh_redact_text "$command_text")"
    echo "  Log: $log_file"

    if "$@" > "$raw_log" 2>&1; then
        exit_code=0
    else
        exit_code=$?
    fi
    local duration=$((SECONDS - start_seconds))
    if ! smoke_sanitize_file "$raw_log" "$log_file"; then
        echo "FAIL Smoke failed: sanitizer error while recording $step_name"
        echo "  Command: $(fresh_redact_text "$command_text")"
        echo "  Duration: ${duration}s"
        echo "  Step log: $log_file"
        exit 1
    fi

    echo "  Duration: ${duration}s"

    SMOKE_LAST_LOG="$log_file"
    if [[ $exit_code -ne 0 ]]; then
        smoke_report_failure "$step_name" "$command_text" "$log_file" "$exit_code" "$duration"
        exit "$exit_code"
    fi

    echo "  ok"
}

smoke_cli_capture() {
    local output_file=$1
    shift

    local raw_file="$output_file.raw"
    local exit_code=0

    if (cd "$ROOT_DIR" && pnpm --dir packages/ets-cli ets "$@") > "$raw_file" 2>&1; then
        exit_code=0
    else
        exit_code=$?
    fi
    smoke_sanitize_file "$raw_file" "$output_file" || return 1
    return "$exit_code"
}

smoke_cli() {
    local output_file="$SMOKE_EVIDENCE_DIR/cli-command.log"
    local exit_code=0
    if smoke_cli_capture "$output_file" "$@"; then
        exit_code=0
    else
        exit_code=$?
    fi
    [[ -f "$output_file" ]] && cat "$output_file"
    return "$exit_code"
}

smoke_http_get() {
    local url=$1
    local output_file=$2
    local expected_status=${3:-200}
    local raw_file="$output_file.raw"
    local http_code

    rm -f "$output_file" "$raw_file"

    if ! http_code=$(curl -sS --max-time 20 -w "%{http_code}" -o "$raw_file" "$url"); then
        echo "GET $url failed"
        if [[ -s "$raw_file" ]]; then
            cat "$raw_file"
            smoke_sanitize_file "$raw_file" "$output_file" || return 1
        else
            rm -f "$raw_file"
        fi
        return 1
    fi

    echo "GET $url -> HTTP $http_code"
    if [[ -s "$raw_file" ]]; then
        cat "$raw_file"
        echo
    fi

    smoke_sanitize_file "$raw_file" "$output_file" || return 1

    if [[ "$http_code" != "$expected_status" ]]; then
        echo "Expected HTTP $expected_status, got HTTP $http_code"
        return 1
    fi
}
