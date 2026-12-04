#!/usr/bin/env bash
# Fresh path safety guards and diagnostics.

fresh_rpc_host() {
    local rpc_url=$1
    node -e '
const input = process.argv[1];
try {
  const parsed = new URL(input);
  console.log(parsed.hostname);
} catch {
  process.exit(1);
}
' "$rpc_url"
}

fresh_is_loopback_rpc_url() {
    local rpc_url=$1
    local host
    host=$(fresh_rpc_host "$rpc_url") || return 1

    case "$host" in
        127.0.0.1|localhost|::1|\[::1\])
            return 0
            ;;
        *)
            return 1
            ;;
    esac
}

fresh_redact_text() {
    printf '%s\n' "$*" | fresh_sanitize_stream
}

fresh_sanitize_stream() {
    node -e '
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  const replacements = [
    [/0x[0-9a-fA-F]{96,}/g, "<redacted-hex-payload>"],
    [/0x[0-9a-fA-F]{64}\b/g, "<redacted-64-byte-secret>"],
    [/(https?:\/\/[^/\s"'\''`]+\/(?:v2|v3)\/)[^/\s"'\''`]+/g, "$1..."],
    [/\b(X-Payment|Payment-Signature|Payment-Authorization|Payment-Payload):\s*[A-Za-z0-9._~+/=-]+/gi, "$1: <redacted>"],
    [/\bAuthorization:\s*(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "Authorization: $1 <redacted>"],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 <redacted>"],
    [/\b([A-Z0-9_]*(?:PRIVATE_KEY|MNEMONIC|API_KEY|AUTHORIZATION|SIGNATURE|PAYER_INTENT|AUTHORIZATION_PAYLOAD|RAW_AUTHORIZATION|RAW_BODY)[A-Z0-9_]*)(=|:)\s*("[^"]*"|'\''[^'\'']*'\''|[^,\s]+)/g, "$1$2<redacted>"],
  ];

  let output = input;
  for (const [pattern, replacement] of replacements) {
    output = output.replace(pattern, replacement);
  }
  process.stdout.write(output);
});
'
}

fresh_assert_loopback_rpc_url() {
    local rpc_url=$1
    local context=${2:-fresh path}

    if fresh_is_loopback_rpc_url "$rpc_url"; then
        return 0
    fi

    echo -e "${RED:-}  Error: Refusing $context against non-loopback RPC: $(fresh_redact_text "$rpc_url")${NC:-}" >&2
    echo "    Expected host: 127.0.0.1, localhost, or ::1" >&2
    return 1
}

fresh_expected_chain_id() {
    local anvil_target=${1:-baseSepolia}

    case "$anvil_target" in
        baseSepolia)
            echo "84532"
            ;;
        base)
            echo "8453"
            ;;
        *)
            echo -e "${RED:-}  Error: Unsupported Anvil target for fresh path: $anvil_target${NC:-}" >&2
            return 1
            ;;
    esac
}

fresh_rpc_call() {
    local rpc_url=$1
    local method=$2
    local params=${3:-[]}

    curl -sS --max-time "${FRESH_RPC_TIMEOUT_SECONDS:-5}" \
        -X POST "$rpc_url" \
        -H "Content-Type: application/json" \
        -d "{\"jsonrpc\":\"2.0\",\"method\":\"$method\",\"params\":$params,\"id\":1}"
}

fresh_rpc_result() {
    node -e '
let input = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => {
  input += chunk;
});
process.stdin.on("end", () => {
  try {
    const payload = JSON.parse(input);
    if (payload.error) {
      console.error(payload.error.message || JSON.stringify(payload.error));
      process.exit(2);
    }
    if (payload.result === undefined || payload.result === null) {
      process.exit(3);
    }
    if (typeof payload.result === "string") {
      console.log(payload.result);
    } else {
      console.log(JSON.stringify(payload.result));
    }
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
});
'
}

fresh_chain_id_decimal() {
    local rpc_url=$1
    local response
    local result

    response=$(fresh_rpc_call "$rpc_url" "eth_chainId" "[]") || return 1
    result=$(printf '%s' "$response" | fresh_rpc_result) || return 1

    if [[ "$result" == 0x* ]]; then
        echo "$((16#${result#0x}))"
    else
        echo "$result"
    fi
}

fresh_assert_anvil_rpc() {
    local rpc_url=${1:-${RPC_URL:-http://127.0.0.1:8545}}
    local anvil_target=${2:-${ANVIL_TARGET:-baseSepolia}}
    local context=${3:-fresh path}
    local expected_chain_id
    local actual_chain_id
    local node_info

    fresh_assert_loopback_rpc_url "$rpc_url" "$context" || return 1

    expected_chain_id=$(fresh_expected_chain_id "$anvil_target") || return 1
    actual_chain_id=$(fresh_chain_id_decimal "$rpc_url" 2>/dev/null || true)
    if [[ -z "$actual_chain_id" ]]; then
        echo -e "${RED:-}  Error: Cannot reach local Anvil RPC for $context: $rpc_url${NC:-}" >&2
        return 1
    fi
    if [[ "$actual_chain_id" != "$expected_chain_id" ]]; then
        echo -e "${RED:-}  Error: Local Anvil chainId mismatch for $context${NC:-}" >&2
        echo "    Expected: $expected_chain_id ($anvil_target)" >&2
        echo "    Actual:   $actual_chain_id" >&2
        return 1
    fi

    node_info=$(fresh_rpc_call "$rpc_url" "anvil_nodeInfo" "[]" 2>/dev/null || true)
    if ! printf '%s' "$node_info" | fresh_rpc_result >/dev/null 2>&1; then
        echo -e "${RED:-}  Error: RPC at $rpc_url does not expose Anvil-only methods for $context${NC:-}" >&2
        echo "    Start the local Anvil fork before running fresh-path mutations." >&2
        return 1
    fi

    return 0
}

fresh_assert_profile() {
    local rpc_url=${1:-${RPC_URL:-http://127.0.0.1:8545}}
    local context=${2:-fresh path}

    fresh_assert_profile_config "$rpc_url" "$context" || return 1
    fresh_assert_anvil_rpc "$rpc_url" "${ANVIL_TARGET:-baseSepolia}" "$context"
}

fresh_assert_profile_config() {
    local rpc_url=${1:-${RPC_URL:-http://127.0.0.1:8545}}
    local context=${2:-fresh path}

    if [[ "${BLOCKCHAIN_MODE:-}" != "anvil" ]]; then
        echo -e "${RED:-}  Error: $context requires BLOCKCHAIN_MODE=anvil, got ${BLOCKCHAIN_MODE:-unset}${NC:-}" >&2
        return 1
    fi
    if [[ "${ANVIL_TARGET:-}" != "baseSepolia" ]]; then
        echo -e "${RED:-}  Error: $context requires ANVIL_TARGET=baseSepolia, got ${ANVIL_TARGET:-unset}${NC:-}" >&2
        return 1
    fi

    fresh_assert_loopback_rpc_url "$rpc_url" "$context"
}

fresh_print_context() {
    local rpc_url=${1:-${RPC_URL:-http://127.0.0.1:8545}}
    local deployment_id=${DEPLOYMENT_ID:-fork-baseSepolia}
    local fork_block_file="$ROOT_DIR/apps/data-api/.fork-block"
    local fork_block="unknown"
    local chain_id="unknown"

    [[ -f "$fork_block_file" ]] && fork_block=$(cat "$fork_block_file")
    chain_id=$(fresh_chain_id_decimal "$rpc_url" 2>/dev/null || echo "unknown")

    echo "  Fresh context:"
    echo "    Profile: ${STACK_PROFILE:-unset}"
    echo "    Blockchain: ${BLOCKCHAIN_MODE:-unset}"
    echo "    Anvil target: ${ANVIL_TARGET:-unset}"
    echo "    RPC: $(fresh_redact_text "$rpc_url")"
    echo "    Chain ID: $chain_id"
    echo "    Fork block: $fork_block"
    echo "    Deployment ID: $deployment_id"
    echo "    GraphQL: http://localhost:8000/subgraphs/name/ets-local"
    echo "    Graph Admin: http://localhost:8020"
}

fresh_tail_log() {
    local log_file=$1
    local lines=${2:-40}

    if [[ ! -f "$log_file" ]]; then
        echo "    No log file found: $log_file"
        return 0
    fi

    tail -n "$lines" "$log_file" | fresh_sanitize_stream | sed 's/^/    /'
}

fresh_run_step() {
    local step_name=$1
    local log_file=$2
    shift 2

    mkdir -p "$(dirname "$log_file")"

    local start_seconds=$SECONDS
    local exit_code=0
    local command_text
    command_text=$(fresh_redact_text "$*")

    echo "▶ $step_name"
    echo "  Command: $command_text"
    echo "  Log: $log_file"

    if "$@" >> "$log_file" 2>&1; then
        exit_code=0
    else
        exit_code=$?
    fi

    local duration=$((SECONDS - start_seconds))
    echo "  Duration: ${duration}s"
    echo "  Exit code: $exit_code"

    if [[ $exit_code -ne 0 ]]; then
        echo -e "${RED:-}  Failed step: $step_name${NC:-}"
        echo "  Sanitized log tail:"
        fresh_tail_log "$log_file" 40
        echo "  Inspect full sanitized context with:"
        echo "    ./scripts/stack/stack-manager.sh logs all --truncate"
        return "$exit_code"
    fi

    return 0
}

fresh_run_inline_step() {
    local step_name=$1
    local log_file=$2
    shift 2

    local start_seconds=$SECONDS
    local exit_code=0
    local command_text
    command_text=$(fresh_redact_text "$*")

    echo "▶ $step_name"
    echo "  Command: $command_text"
    echo "  Log: $log_file"

    if "$@"; then
        exit_code=0
    else
        exit_code=$?
    fi

    local duration=$((SECONDS - start_seconds))
    echo "  Duration: ${duration}s"
    echo "  Exit code: $exit_code"

    if [[ $exit_code -ne 0 ]]; then
        echo -e "${RED:-}  Failed step: $step_name${NC:-}"
        echo "  Sanitized log tail:"
        fresh_tail_log "$log_file" 40
        return "$exit_code"
    fi

    return 0
}
