#!/usr/bin/env bash
# Regression tests for stack failure paths: a failed service start, deploy,
# migration, or funding check must surface as a non-zero result instead of
# falling through to a later, harder-to-attribute failure.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$STACK_DIR/../.." && pwd)"
STACK_MANAGER="$STACK_DIR/stack-manager.sh"
TMP_DIR="$(mktemp -d)"

failures=0

cleanup() {
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

# Run one test in a subshell with errexit in force. The subshell must not be
# started from an `if`, `&&`, or `||` context: bash ignores `set -e` for
# everything called from one, and a failed assertion in the middle of a test
# would then pass silently.
assert_success() {
    local name=$1
    shift
    local output_file="$TMP_DIR/cmd-output.log"
    local exit_code

    set +e
    (
        set -euo pipefail
        "$@"
    ) > "$output_file" 2>&1
    exit_code=$?
    set -e

    if [[ $exit_code -eq 0 ]]; then
        echo "ok - $name"
    else
        echo "not ok - $name"
        sed 's/^/  /' "$output_file"
        failures=$((failures + 1))
    fi
}

# Load one function definition from a script without executing the script.
load_function() {
    local file=$1
    local name=$2
    local body
    body=$(sed -n "/^${name}() {/,/^}/p" "$file")
    if [[ -z "$body" ]]; then
        echo "function $name not found in $file"
        return 1
    fi
    eval "$body"
}

# start_service must report a failed <service>_start even when it runs inside
# `if`, where errexit is off. The fresh path calls it that way.
start_service_propagates_start_failure_under_if() {
    (
        set -euo pipefail
        RED="" GREEN="" YELLOW="" NC=""
        LOGS_DIR="$TMP_DIR/logs"
        mkdir -p "$LOGS_DIR"
        : > "$LOGS_DIR/fake.log"

        # shellcheck source=../lib/fresh-guard.sh
        source "$STACK_DIR/lib/fresh-guard.sh"
        load_function "$STACK_MANAGER" start_service

        load_service() { :; }
        should_start_service() { return 0; }
        is_service_running() { return 1; }
        wait_for_health() { echo "HEALTH-CHECK-REACHED"; return 0; }
        fake_service_start() { echo "fake start failing"; return 1; }

        local output_file="$TMP_DIR/start-service.out"
        if fresh_run_inline_step "Start fake" "$LOGS_DIR/fake.log" start_service "fake-service" > "$output_file" 2>&1; then
            echo "start_service reported success for a failed start"
            cat "$output_file"
            return 1
        fi

        if grep -Fq "HEALTH-CHECK-REACHED" "$output_file"; then
            echo "health check ran after a failed start"
            return 1
        fi
        if grep -Fq "started successfully" "$output_file"; then
            echo "failed start was reported as started"
            return 1
        fi
        grep -Fq "fake-service failed to start" "$output_file"

        # A successful start still reaches the health check and succeeds.
        fake_service_start() { return 0; }
        fresh_run_inline_step "Start fake" "$LOGS_DIR/fake.log" start_service "fake-service" > "$output_file" 2>&1
        grep -Fq "HEALTH-CHECK-REACHED" "$output_file"
        grep -Fq "started successfully" "$output_file"
    )
}

# Shared setup for tests that source services/graph-node.sh against a fake repo
# root, with docker, pnpm, and curl stubbed.
graph_stub_env() {
    ROOT_DIR="$TMP_DIR/root"
    LOGS_DIR="$TMP_DIR/logs"
    PIDS_DIR="$TMP_DIR/pids"
    RED="" GREEN="" YELLOW="" NC=""
    GRAPH_VERBOSE="0"
    mkdir -p "$ROOT_DIR/apps/data-api/graph-node" "$LOGS_DIR" "$PIDS_DIR" "$TMP_DIR/bin"
    echo "123" > "$ROOT_DIR/apps/data-api/.fork-block"
    : > "$TMP_DIR/graph-calls.log"

    for tool in docker pnpm; do
        cat > "$TMP_DIR/bin/$tool" <<SH
#!/usr/bin/env bash
echo "$tool \$*" >> "$TMP_DIR/graph-calls.log"
exit 0
SH
        chmod +x "$TMP_DIR/bin/$tool"
    done
    cat > "$TMP_DIR/bin/curl" <<'SH'
#!/usr/bin/env bash
exit 0
SH
    chmod +x "$TMP_DIR/bin/curl"
    PATH="$TMP_DIR/bin:$PATH"

    get_service_config() {
        case "$2" in
            http_port) echo "8000" ;;
            admin_port) echo "8020" ;;
            postgres_port) echo "5432" ;;
            ipfs_port) echo "5001" ;;
            *) echo "" ;;
        esac
    }
    should_start_service() { return 0; }
    save_service_pid() { :; }
    remove_service_pid() { echo "remove_service_pid $1" >> "$TMP_DIR/graph-calls.log"; }

    # shellcheck source=../services/graph-node.sh
    source "$STACK_DIR/services/graph-node.sh"
}

# A failed deploy step must fail the deployment, and the create step must be
# retryable: a name registered by an earlier failed attempt is removed first.
graph_deploy_fails_closed_and_is_retryable() {
    (
        set -euo pipefail
        graph_stub_env
        run_step() {
            echo "run_step $1" >> "$TMP_DIR/graph-calls.log"
            [[ "$1" != "Deploying subgraph to Graph Node" ]]
        }

        if graph_node_deploy_subgraph "false" > /dev/null 2>&1; then
            echo "deployment reported success although the deploy step failed"
            return 1
        fi

        local remove_line create_line
        remove_line=$(grep -n -F "pnpm graph remove --node http://localhost:8020/ ets-local" "$TMP_DIR/graph-calls.log" | head -1 | cut -d: -f1)
        create_line=$(grep -n -F "run_step Creating subgraph in Graph Node" "$TMP_DIR/graph-calls.log" | head -1 | cut -d: -f1)
        [[ -n "$remove_line" && -n "$create_line" && "$remove_line" -lt "$create_line" ]]
    )
}

# graph_node_start must fail, and must not leave the containers "running", when
# the subgraph deployment fails or the post-deployment configuration cannot
# run. Otherwise the next start reports "already running" and never retries.
graph_start_fails_and_stops_containers_when_deploy_or_config_fails() {
    (
        set -euo pipefail
        graph_stub_env
        touch "$ROOT_DIR/apps/data-api/graph-node/docker-compose.yml"
        cat > "$TMP_DIR/bin/docker" <<SH
#!/usr/bin/env bash
echo "docker \$*" >> "$TMP_DIR/graph-calls.log"
[[ "\$*" == *" ps ipfs"* ]] && echo "ipfs Up"
exit 0
SH
        sleep() { :; }
        kill() { :; }
        last_compose_action() {
            grep -E '^docker compose -f .*/docker-compose.yml (up -d|down)$' "$TMP_DIR/graph-calls.log" | tail -1
        }
        local output_file="$TMP_DIR/graph-start.out"

        # The post-deployment configuration cannot run.
        graph_node_deploy_subgraph() { return 0; }
        run_post_deployment_config() { return 1; }
        if graph_node_start > "$output_file" 2>&1; then
            echo "graph_node_start succeeded although post-deployment configuration failed"
            return 1
        fi
        grep -Fq "Post-subgraph ETS configuration could not run" "$output_file"
        [[ "$(last_compose_action)" == *" down" ]]
        grep -Fq "remove_service_pid graph-node" "$TMP_DIR/graph-calls.log"
        [[ ! -f "$PIDS_DIR/graph-node-docker-logs.pid" ]]

        # The subgraph deployment fails: configuration must not run after it.
        : > "$TMP_DIR/graph-calls.log"
        graph_node_deploy_subgraph() { return 1; }
        run_post_deployment_config() { echo "CONFIG-REACHED"; return 0; }
        if graph_node_start > "$output_file" 2>&1; then
            echo "graph_node_start succeeded although the subgraph deployment failed"
            return 1
        fi
        grep -Fq "Subgraph deployment failed during startup" "$output_file"
        if grep -Fq "CONFIG-REACHED" "$output_file"; then
            echo "post-deployment configuration ran after a failed deployment"
            return 1
        fi
        [[ "$(last_compose_action)" == *" down" ]]
        grep -Fq "remove_service_pid graph-node" "$TMP_DIR/graph-calls.log"

        # Both succeed: the start succeeds and the containers stay up.
        : > "$TMP_DIR/graph-calls.log"
        graph_node_deploy_subgraph() { return 0; }
        if ! graph_node_start > "$output_file" 2>&1; then
            echo "graph_node_start failed although deployment and configuration succeeded"
            cat "$output_file"
            return 1
        fi
        [[ "$(last_compose_action)" == *" up -d" ]]
    )
}

# Shared setup for the start-function tests below: a fake repo root and stub
# tools, so nothing real is built, started, or signalled. The pnpm stub fails
# when its arguments contain $FAKE_PNPM_FAIL.
start_stub_env() {
    ROOT_DIR="$TMP_DIR/start-root"
    LOGS_DIR="$TMP_DIR/logs"
    PIDS_DIR="$TMP_DIR/pids"
    STATE_DIR="$TMP_DIR/state"
    RED="" GREEN="" YELLOW="" NC=""
    mkdir -p "$ROOT_DIR/apps/channel-api" \
        "$ROOT_DIR/apps/data-api" "$ROOT_DIR/packages/contracts" "$ROOT_DIR/packages/channel-api-types" \
        "$LOGS_DIR" "$PIDS_DIR" "$STATE_DIR" "$TMP_DIR/bin"
    : > "$TMP_DIR/start-calls.log"

    cat > "$TMP_DIR/bin/pnpm" <<SH
#!/usr/bin/env bash
echo "pnpm \$*" >> "$TMP_DIR/start-calls.log"
if [[ -n "\${FAKE_PNPM_FAIL:-}" && "\$*" == *"\$FAKE_PNPM_FAIL"* ]]; then
    echo "stub pnpm: simulated failure for: \$*"
    exit 1
fi
exit 0
SH
    for tool in docker node; do
        cat > "$TMP_DIR/bin/$tool" <<SH
#!/usr/bin/env bash
echo "$tool \$*" >> "$TMP_DIR/start-calls.log"
exit 0
SH
    done
    chmod +x "$TMP_DIR/bin/pnpm" "$TMP_DIR/bin/docker" "$TMP_DIR/bin/node"
    PATH="$TMP_DIR/bin:$PATH"

    should_start_service() { return 0; }
    save_service_pid() { :; }
    remove_service_pid() { :; }
    sleep() { :; }
}

# A start function runs with errexit off (start_service checks its result), so
# an unchecked build or install failure would be ignored and the service would
# be launched anyway. Each one must fail the start before the launch.
channel_api_start_fails_when_types_build_fails() {
    (
        set -euo pipefail
        start_stub_env
        # The health probe must fail, or the start is skipped as already running.
        cat > "$TMP_DIR/bin/curl" <<'SH'
#!/usr/bin/env bash
exit 1
SH
        chmod +x "$TMP_DIR/bin/curl"
        # shellcheck source=../services/channel-api.sh
        source "$STACK_DIR/services/channel-api.sh"
        ensure_ets_core_postgres() { return 0; }
        channel_api_wait_for_postgres() { return 0; }
        channel_api_run_migrations() { return 0; }
        unset BLOCKCHAIN_MODE
        local output_file="$TMP_DIR/channel-api-start.out"

        export FAKE_PNPM_FAIL="channel-api-types build"
        if channel_api_start > "$output_file" 2>&1; then
            echo "channel_api_start succeeded although the types build failed"
            return 1
        fi
        grep -Fq "failed to build @ethereum-tag-service/channel-api-types" "$output_file"
        if grep -q "^node " "$TMP_DIR/start-calls.log"; then
            echo "the Channel API was launched after a failed types build"
            return 1
        fi
    )
}

anvil_start_fails_when_contracts_build_fails() {
    (
        set -euo pipefail
        start_stub_env
        cat > "$TMP_DIR/bin/curl" <<'SH'
#!/usr/bin/env bash
echo '{"jsonrpc":"2.0","id":1,"result":"0x100"}'
SH
        chmod +x "$TMP_DIR/bin/curl"
        get_service_config() {
            case "$2" in
                port) echo "8545" ;;
                fork_url) echo "http://fork.invalid" ;;
                chain_id) echo "84532" ;;
                *) echo "" ;;
            esac
        }
        kill_processes_on_port() { :; }
        # shellcheck source=../services/anvil.sh
        source "$STACK_DIR/services/anvil.sh"
        local output_file="$TMP_DIR/anvil-start.out"

        export FAKE_PNPM_FAIL="build"
        if anvil_start > "$output_file" 2>&1; then
            echo "anvil_start succeeded although the contracts build failed"
            return 1
        fi
        grep -Fq "contracts package build failed" "$output_file"

        unset FAKE_PNPM_FAIL
        if ! anvil_start > "$output_file" 2>&1; then
            echo "anvil_start failed although the contracts build succeeded"
            cat "$output_file"
            return 1
        fi
    )
}

assert_success "start_service propagates a failed start when called under if" start_service_propagates_start_failure_under_if
assert_success "subgraph deployment fails closed and can be retried" graph_deploy_fails_closed_and_is_retryable
assert_success "graph-node start fails and stops its containers when deploy or config fails" graph_start_fails_and_stops_containers_when_deploy_or_config_fails
assert_success "Channel API start fails when the types build fails" channel_api_start_fails_when_types_build_fails
assert_success "Anvil start fails when the contracts build fails" anvil_start_fails_when_contracts_build_fails

if [[ $failures -ne 0 ]]; then
    echo "$failures stack service failure test(s) failed"
    exit 1
fi

echo "Stack service failure tests passed"
