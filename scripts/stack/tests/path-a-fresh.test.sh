#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$STACK_DIR/../.." && pwd)"
STACK_MANAGER="$STACK_DIR/stack-manager.sh"
TMP_DIR="$(mktemp -d)"

failures=0
RUN_OUTPUT=""
RUN_EXIT_CODE=0

cleanup() {
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

# Run a command or test function and record its result in RUN_EXIT_CODE and
# RUN_OUTPUT. The subshell has errexit in force, so a failed assertion in the
# middle of a test fails the test.
#
# Call this as a plain command, never from `if`, `&&`, or `||`: bash ignores
# `set -e` for everything called from one of those, including subshells, and a
# mid-test failure would then pass silently. That is why this always returns 0
# and reports through RUN_EXIT_CODE.
run_capture() {
    local output_file="$TMP_DIR/cmd-output.log"

    set +e
    (
        set -euo pipefail
        "$@"
    ) > "$output_file" 2>&1
    RUN_EXIT_CODE=$?
    set -e
    RUN_OUTPUT="$(cat "$output_file")"
}

assert_success() {
    local name=$1
    shift
    run_capture "$@"
    if [[ $RUN_EXIT_CODE -eq 0 ]]; then
        echo "ok - $name"
    else
        echo "not ok - $name"
        printf '%s\n' "$RUN_OUTPUT" | sed 's/^/  /'
        failures=$((failures + 1))
    fi
}

assert_failure() {
    local name=$1
    shift
    run_capture "$@"
    if [[ $RUN_EXIT_CODE -eq 0 ]]; then
        echo "not ok - $name"
        printf '%s\n' "$RUN_OUTPUT" | sed 's/^/  /'
        failures=$((failures + 1))
    else
        echo "ok - $name"
    fi
}

assert_output_contains() {
    local name=$1
    local needle=$2
    if [[ "$RUN_OUTPUT" == *"$needle"* ]]; then
        echo "ok - $name"
    else
        echo "not ok - $name"
        echo "  expected output to contain: $needle"
        printf '%s\n' "$RUN_OUTPUT" | sed 's/^/  /'
        failures=$((failures + 1))
    fi
}

assert_output_not_contains() {
    local name=$1
    local needle=$2
    if [[ "$RUN_OUTPUT" == *"$needle"* ]]; then
        echo "not ok - $name"
        echo "  did not expect output to contain: $needle"
        printf '%s\n' "$RUN_OUTPUT" | sed 's/^/  /'
        failures=$((failures + 1))
    else
        echo "ok - $name"
    fi
}

# Canary for the harness: a test whose assertion fails in the middle, and whose
# last command succeeds, must be reported as failed.
path_a_harness_canary_mid_body_failure() {
    (
        set -euo pipefail
        false
        true
    )
    true
}

path_a_graph_config_uses_local_fork() {
    local capture="$TMP_DIR/graph-config.log"
    : > "$capture"
    (
        set -euo pipefail
        ROOT_DIR="$ROOT_DIR"
        STACK_DIR="$STACK_DIR"
        LOGS_DIR="$TMP_DIR/logs"
        PIDS_DIR="$TMP_DIR/pids"
        RED=""
        GREEN=""
        YELLOW=""
        NC=""
        mkdir -p "$LOGS_DIR" "$PIDS_DIR"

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
        remove_service_pid() { :; }

        # shellcheck source=../services/graph-node.sh
        source "$STACK_DIR/services/graph-node.sh"

        run_step() {
            printf 'run_step\t%s\t%s\n' "$1" "$*" >> "$capture"
            return 0
        }
        fresh_assert_anvil_rpc() {
            printf 'fresh_assert\t%s\t%s\t%s\n' "$1" "$2" "$3" >> "$capture"
            return 0
        }
        bootstrap_fork_entities() {
            printf 'bootstrap_fork_entities\n' >> "$capture"
        }

        NETWORK="baseSepolia"
        BLOCKCHAIN_MODE="anvil"
        ANVIL_TARGET="baseSepolia"
        RPC_URL="http://127.0.0.1:8545"
        ETS_DEPLOYER_KEY="0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        ETS_PLATFORM_KEY="0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

        # Without stack-manager's Node 22 selector the configuration must
        # fail the start, never degrade to a non-critical warning.
        if run_post_deployment_config > /dev/null 2>&1; then
            echo "post config ran without fresh_use_node22"
            exit 1
        fi
        fresh_use_node22() { :; }
        run_post_deployment_config
    )

    grep -Fq $'fresh_assert\thttp://127.0.0.1:8545\tbaseSepolia\tpost-subgraph ETS configuration' "$capture"
    grep -Fq "configure-ets-fork.sh" "$capture"
    [[ $(grep -c "npx hardhat run scripts/deployment/configure-ets.ts" "$capture") -eq 1 ]]
    grep -Fq "fresh_use_node22 && HARDHAT_NETWORK=forkBaseSepolia ORIGINATING_CHAIN_ID=84532 npx hardhat run scripts/deployment/configure-ets.ts --network forkBaseSepolia" "$capture"
}

path_a_funding_dry_run_derives_and_redacts() {
    command -v pnpm >/dev/null 2>&1

    local key1="0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    local key2="0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
    local key3="0xcccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc"
    local output

    output=$(env \
        HOME="$TMP_DIR/home" \
        XDG_CONFIG_HOME="$TMP_DIR/config" \
        ETS_DEPLOYER_KEY="$key1" \
        ETS_PLATFORM_KEY="$key1" \
        PRIVATE_KEY="$key3" \
        RPC_URL="http://127.0.0.1:8545" \
        pnpm --dir "$ROOT_DIR/packages/contracts" exec tsx scripts/deployment/fund-local-operators.ts \
            --dry-run --chain-id 84532 --target-eth 100 2>&1)

    grep -Fq "Unique targets: 2" <<< "$output"
    grep -Fq "ETS deployer, ETS platform" <<< "$output"
    grep -Fq "CLI PRIVATE_KEY (env)" <<< "$output"

    if [[ "$output" == *"$key1"* || "$output" == *"$key2"* || "$output" == *"$key3"* ]]; then
        echo "funding dry run leaked secret material"
        return 1
    fi

    local live_output
    if live_output=$(env \
        ETS_DEPLOYER_KEY="$key1" \
        ETS_PLATFORM_KEY="$key1" \
        pnpm --dir "$ROOT_DIR/packages/contracts" exec tsx scripts/deployment/fund-local-operators.ts \
            --dry-run --rpc "https://base-sepolia.g.alchemy.com/v2/test-secret" --chain-id 84532 2>&1); then
        echo "$live_output"
        return 1
    fi
    grep -Fq "Refusing to fund accounts against non-loopback RPC host" <<< "$live_output"
}

path_a_deploy_rebuild_static_check() {
    node - "$ROOT_DIR/packages/contracts/scripts/deployment/deploy.ts" <<'NODE'
const fs = require("fs");
const source = fs.readFileSync(process.argv[2], "utf8");

const deployComplete = source.indexOf("Deployment complete");
const rebuildCall = source.indexOf("rebuildContractsPackageExports();");
const buildCommand = source.indexOf('execSync("pnpm build"');
const visibleFailure = source.indexOf("Fresh deployment addresses were not compiled into package exports.");
const throwsOnFailure = source.indexOf("throw error;", visibleFailure);

if (deployComplete === -1) throw new Error("deployment completion marker missing");
if (rebuildCall === -1 || rebuildCall < deployComplete) {
  throw new Error("contracts package rebuild is not called after deployment completes");
}
if (buildCommand === -1) throw new Error("contracts package rebuild does not run pnpm build");
if (visibleFailure === -1 || throwsOnFailure === -1) {
  throw new Error("contracts package rebuild failures are not visible/fatal");
}
NODE
}

path_a_fresh_helpers_static_check() {
    grep -Fq "fresh_use_node22 && pnpm --filter @ethereum-tag-service/contracts deploy:fork:baseSepolia" "$STACK_MANAGER"
    grep -Fq "Node 22 is required for Hardhat 3 fork deployments" "$STACK_MANAGER"
    grep -Fq "fresh_export_channel_api_log_floor" "$STACK_MANAGER"
    grep -Fq "CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK" "$STACK_MANAGER"
    grep -Fq 'mv "$STACK_STATE_DIR/evidence"' "$STACK_MANAGER"
    grep -Fq '((count += 1))' "$STACK_DIR/lib/pid-manager.sh"
}

path_a_smoke_contract_exports_uses_root_dir() {
    (
        set -euo pipefail
        local fixture_root="$TMP_DIR/smoke-contract-root"
        mkdir -p "$fixture_root/packages/contracts/dist"
        cat > "$fixture_root/packages/contracts/dist/deployments.cjs" <<'NODE'
const forkDeployment = {
  chainId: 84532,
  name: "forkBaseSepolia",
  contracts: {
    accessControls: "0x0000000000000000000000000000000000000001",
    token: "0x0000000000000000000000000000000000000002",
    target: "0x0000000000000000000000000000000000000003",
    core: "0x0000000000000000000000000000000000000004",
    channelFactory: "0x0000000000000000000000000000000000000006",
    channelApiPolicy: "0x0000000000000000000000000000000000000007",
    channelApiSettlementRouter: "0x0000000000000000000000000000000000000008",
  },
};

exports.getDeployment = (name) => {
  if (name === "forkBaseSepolia") return forkDeployment;
  if (
    process.env.ANVIL_TARGET === "baseSepolia" &&
    process.env.BLOCKCHAIN_MODE === "anvil" &&
    (name === "baseSepolia" || name === "staging")
  ) {
    return forkDeployment;
  }
};
NODE

        ROOT_DIR="$fixture_root"
        STACK_DIR="$STACK_DIR"
        SMOKE_CONTRACTS_TSV="$TMP_DIR/contracts.tsv"
        # shellcheck source=../lib/smoke-contracts.sh
        source "$STACK_DIR/lib/smoke-contracts.sh"
        cd "$fixture_root/packages/contracts"
        smoke_contract_exports >/dev/null
        grep -Fq $'accessControls\t' "$SMOKE_CONTRACTS_TSV"
    )
}

path_a_long_lived_services_static_check() {
    grep -Fq 'nohup setsid node --import tsx src/index.ts' "$STACK_DIR/services/channel-api.sh"
    grep -Fq 'channel_api_prepare_fork_env' "$STACK_DIR/services/channel-api.sh"
    grep -Fq 'CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK' "$STACK_DIR/services/channel-api.sh"
    grep -Fq 'CHANNEL_API_ENV="${CHANNEL_API_ENV:-baseSepolia}"' "$STACK_DIR/services/channel-api.sh"
}

path_a_smoke_sanitizer_fails_closed() {
    (
        set -euo pipefail
        ROOT_DIR="$ROOT_DIR"
        STACK_DIR="$STACK_DIR"
        LOGS_DIR="$TMP_DIR/logs"
        SMOKE_EVIDENCE_DIR="$TMP_DIR/smoke"
        mkdir -p "$LOGS_DIR" "$SMOKE_EVIDENCE_DIR"

        # shellcheck source=../lib/smoke-runner.sh
        source "$STACK_DIR/lib/smoke-runner.sh"
        fresh_sanitize_stream() {
            return 1
        }

        local raw_file="$SMOKE_EVIDENCE_DIR/redaction.log.raw"
        local sanitized_file="$SMOKE_EVIDENCE_DIR/redaction.log"
        local error_file="$SMOKE_EVIDENCE_DIR/redaction.err"
        printf 'PRIVATE_KEY=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n' > "$raw_file"

        if smoke_sanitize_file "$raw_file" "$sanitized_file" 2> "$error_file"; then
            echo "smoke_sanitize_file unexpectedly succeeded"
            return 1
        fi

        [[ ! -e "$sanitized_file" ]]
        [[ ! -e "$raw_file" ]]
        grep -Fq "Smoke log sanitizer failed" "$error_file"
    )
}

path_a_smoke_http_get_sanitizes_evidence() {
    (
        set -euo pipefail
        ROOT_DIR="$ROOT_DIR"
        STACK_DIR="$STACK_DIR"
        LOGS_DIR="$TMP_DIR/logs"
        SMOKE_EVIDENCE_DIR="$TMP_DIR/smoke-http"
        mkdir -p "$LOGS_DIR" "$SMOKE_EVIDENCE_DIR"

        # shellcheck source=../lib/fresh-guard.sh
        source "$STACK_DIR/lib/fresh-guard.sh"
        # shellcheck source=../lib/smoke-runner.sh
        source "$STACK_DIR/lib/smoke-runner.sh"

        curl() {
            local output_file=""
            while [[ $# -gt 0 ]]; do
                case "$1" in
                    -o)
                        output_file=$2
                        shift 2
                        ;;
                    -w)
                        shift 2
                        ;;
                    *)
                        shift
                        ;;
                esac
            done
            printf 'PRIVATE_KEY=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\n' > "$output_file"
            printf '200'
        }

        local sanitized_file="$SMOKE_EVIDENCE_DIR/http.json"
        smoke_http_get "http://127.0.0.1:3001/healthz" "$sanitized_file" "200" >/dev/null
        grep -Fq "PRIVATE_KEY=<redacted>" "$sanitized_file"
        [[ ! -e "$sanitized_file.raw" ]]
        ! grep -Fq "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" "$sanitized_file"
    )
}

path_a_channel_api_discovery_smoke_static_check() {
    grep -Fq 'smoke_http_get "$base_url/llms.txt" "$llms_file" "200"' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'npx @agentcash/discovery discover "$base_url"' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'npx @agentcash/discovery check "$check_url"' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'channel-api-agentcash-discovery-check.log' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'Discovery smoke missing x-payment-info on POST ${path}' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'validator: "npx @agentcash/discovery discover + check"' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'PAYMENT-SIGNATURE' "$STACK_DIR/lib/smoke-services.sh"
    grep -Fq 'Machine-readable x402 v1 discovery must not emit MPP or Tempo' "$STACK_DIR/lib/smoke-services.sh"
}

assert_failure "harness fails a test whose mid-body assertion fails" path_a_harness_canary_mid_body_failure

assert_success "stack-manager accepts fresh dev-full dry run" env STACK_FRESH_DRY_RUN=1 "$STACK_MANAGER" start all --profile dev-full --fresh
assert_output_contains "fresh dry run validates accepted argument shape" "Fresh dry run: validated start all --profile dev-full --fresh"
assert_output_contains "fresh dry run lists stack state cleanup target" "State directory: $ROOT_DIR/.stack"
assert_output_contains "fresh dry run lists intended docker volumes" "Docker volumes: ets-core-postgres-data, ets-anvil-state"
assert_output_contains "fresh dry run includes package export rebuild" "Deploy fresh fork contracts and rebuild package exports"
assert_output_contains "fresh dry run includes smoke verification" "Run Path A smoke verification"

assert_failure "stack-manager rejects --fresh without all target" "$STACK_MANAGER" start anvil --profile dev-full --fresh
assert_output_contains "service-target rejection is explicit" "--fresh is only supported with: start all --profile dev-full --fresh"
assert_output_not_contains "service-target rejection does not clean state" "Fresh cleanup targets:"

assert_failure "stack-manager rejects --fresh without explicit profile" "$STACK_MANAGER" start all --fresh
assert_output_contains "missing-profile rejection is explicit" "--fresh requires an explicit profile: --profile dev-full"
assert_output_not_contains "missing-profile rejection does not clean state" "Fresh cleanup targets:"

assert_failure "stack-manager rejects --fresh for live profile" "$STACK_MANAGER" start all --profile testnet-local --fresh
assert_output_contains "live-profile rejection is explicit" "--fresh currently supports only --profile dev-full"
assert_output_not_contains "live-profile rejection does not clean state" "Fresh cleanup targets:"

assert_failure "stack-manager rejects unknown fresh option" "$STACK_MANAGER" start all --profile dev-full --fresh --unknown
assert_output_contains "unknown option rejection is explicit" "Unknown option: --unknown"

assert_success "graph-node post config uses fresh local fork RPC and fork deployment network" path_a_graph_config_uses_local_fork
assert_success "funding dry run derives, dedupes, and redacts operator targets" path_a_funding_dry_run_derives_and_redacts
assert_success "deploy.ts rebuilds package exports after successful local/fork deployment" path_a_deploy_rebuild_static_check
assert_success "fresh helpers preserve evidence, use Node 22, and stop safely under errexit" path_a_fresh_helpers_static_check
assert_success "smoke contract export check resolves from repo root regardless of cwd" path_a_smoke_contract_exports_uses_root_dir
assert_success "long-lived services save tsx entrypoint pids instead of pnpm wrapper pids" path_a_long_lived_services_static_check
assert_success "smoke sanitizer failure does not copy raw evidence to sanitized log" path_a_smoke_sanitizer_fails_closed
assert_success "smoke http evidence is sanitized before it is saved" path_a_smoke_http_get_sanitizes_evidence
assert_success "Channel API smoke includes AgentCash discovery validation" path_a_channel_api_discovery_smoke_static_check

if [[ $failures -ne 0 ]]; then
    echo "$failures Path A fresh test(s) failed"
    exit 1
fi

echo "Path A fresh tests passed"
