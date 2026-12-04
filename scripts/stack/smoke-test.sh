#!/usr/bin/env bash
# Path A fresh-stack smoke verification.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
STACK_STATE_DIR="$ROOT_DIR/.stack"
LOGS_DIR="${LOGS_DIR:-$STACK_STATE_DIR/logs}"
SMOKE_EVIDENCE_DIR="${SMOKE_EVIDENCE_DIR:-$LOGS_DIR/smoke}"
SMOKE_INDEX_SLA_SECONDS="${SMOKE_INDEX_SLA_SECONDS:-180}"
SMOKE_POLL_SECONDS="${SMOKE_POLL_SECONDS:-3}"
SMOKE_CONTRACTS_TSV="$SMOKE_EVIDENCE_DIR/contracts.tsv"
SMOKE_TAG_FILE="$SMOKE_EVIDENCE_DIR/tag.txt"

# shellcheck source=./lib/fresh-guard.sh
source "$SCRIPT_DIR/lib/fresh-guard.sh"
# shellcheck source=./lib/smoke-runner.sh
source "$SCRIPT_DIR/lib/smoke-runner.sh"
# shellcheck source=./lib/smoke-contracts.sh
source "$SCRIPT_DIR/lib/smoke-contracts.sh"
# shellcheck source=./lib/smoke-services.sh
source "$SCRIPT_DIR/lib/smoke-services.sh"

usage() {
    cat << EOF
Usage: $(basename "$0")

Runs the Path A local fresh-stack smoke verification against:
  RPC: http://127.0.0.1:8545
  CLI network: anvilFork
  Subgraph: http://localhost:8000/subgraphs/name/ets-local

Environment:
  SMOKE_INDEX_SLA_SECONDS  Maximum wait for subgraph indexing (default: 180)
  SMOKE_POLL_SECONDS       Poll interval while waiting for indexing (default: 3)
EOF
}

main() {
    case "${1:-}" in
        --help|-h)
            usage
            return 0
            ;;
        "")
            ;;
        *)
            echo "Unknown option: $1" >&2
            usage >&2
            return 1
            ;;
    esac

    smoke_load_env
    smoke_prepare_context

    echo "Path A fresh-stack smoke verification"
    echo "  Evidence: $SMOKE_EVIDENCE_DIR"
    echo "  Indexing SLA: ${SMOKE_INDEX_SLA_SECONDS}s"

    smoke_step_func "Check required local tools" smoke_check_tools
    smoke_step_func "Verify local Anvil RPC" smoke_check_local_anvil
    smoke_step_func "Verify contract deployment exports" smoke_contract_exports
    smoke_step_func "Verify onchain code for fresh contracts" smoke_verify_contract_code

    smoke_step_func "Run ets info on anvilFork" smoke_cli --network anvilFork info --detailed
    local cli_info_log="$SMOKE_LAST_LOG"
    smoke_step_func "Verify CLI account and exported addresses" smoke_verify_cli_info "$cli_info_log"
    smoke_step_func "Verify address coherence" smoke_verify_address_coherence "$cli_info_log"

    smoke_step_func "Read ETSChannel via CLI" smoke_cli --network anvilFork --output json channel info ETSChannel
    local channel_info_log="$SMOKE_LAST_LOG"
    smoke_step_func "Verify ETSChannel CLI payload" smoke_verify_channel_info_json "$channel_info_log"
    smoke_step_func "Read ETSChannel policy via CLI" smoke_cli --network anvilFork --output json channel policy info ETSChannel
    local channel_policy_log="$SMOKE_LAST_LOG"
    smoke_step_func "Verify ETSChannel policy payload" smoke_verify_channel_policy_json "$channel_policy_log"
    smoke_step_func "Wait for ETSChannel in subgraph list" smoke_wait_for_channel_list

    smoke_step_func "Create smoke tag through CLI" smoke_create_tag
    smoke_step_func "Wait for smoke tag in subgraph list" smoke_wait_for_tag_list

    smoke_step_func "Smoke Channel API when enabled" smoke_channel_api

    echo "OK Path A fresh-stack smoke verification passed"
}

main "$@"
