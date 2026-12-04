#!/usr/bin/env bash
# Contract, CLI, and subgraph address checks for fresh-stack smoke tests.

smoke_check_tools() {
    local missing=0
    for tool in bash curl node pnpm cast; do
        if ! command -v "$tool" > /dev/null 2>&1; then
            echo "Missing required tool: $tool"
            missing=1
        fi
    done
    [[ $missing -eq 0 ]] || return 1
}

smoke_check_local_anvil() {
    fresh_assert_anvil_rpc "$RPC_URL" "$ANVIL_TARGET" "fresh stack smoke" || return 1
    fresh_print_context "$RPC_URL"
}

smoke_contract_exports() {
    ROOT_DIR="$ROOT_DIR" SMOKE_CONTRACTS_TSV="$SMOKE_CONTRACTS_TSV" node <<'NODE' || return 1
const fs = require("fs");
const path = require("path");

process.env.ANVIL_TARGET = "baseSepolia";
process.env.BLOCKCHAIN_MODE = "anvil";

const rootDir = process.env.ROOT_DIR || process.cwd();
const deploymentsPath = path.join(rootDir, "packages/contracts/dist/deployments.cjs");
const { getDeployment } = require(deploymentsPath);
const forkDeployment = getDeployment("forkBaseSepolia");
const baseSelection = getDeployment("baseSepolia");
const stagingSelection = getDeployment("staging");

if (!forkDeployment) throw new Error("packages/contracts/dist has no forkBaseSepolia deployment");
if (!baseSelection) throw new Error("baseSepolia deployment selection returned no deployment");
if (!stagingSelection) throw new Error("staging deployment selection returned no deployment");
if (baseSelection.name !== forkDeployment.name || stagingSelection.name !== forkDeployment.name) {
  throw new Error("ANVIL_TARGET=baseSepolia does not select forkBaseSepolia deployment exports");
}

const required = [
  "accessControls",
  "token",
  "target",
  "core",
  "channelFactory",
  "channelApiPolicy",
  "channelApiSettlementRouter",
];
const rows = [];
for (const key of required) {
  const address = forkDeployment.contracts[key];
  if (!/^0x[a-fA-F0-9]{40}$/.test(address || "")) {
    throw new Error(`Missing or invalid forkBaseSepolia contract address: ${key}`);
  }
  rows.push(`${key}\t${address}`);
}

fs.writeFileSync(process.env.SMOKE_CONTRACTS_TSV, `${rows.join("\n")}\n`);
console.log(`Deployment: ${forkDeployment.name} chainId=${forkDeployment.chainId}`);
for (const row of rows) console.log(row.replace("\t", ": "));
NODE
}

smoke_verify_contract_code() {
    while IFS=$'\t' read -r name address; do
        [[ -n "$name" && -n "$address" ]] || continue
        local code
        if ! code=$(cast code "$address" --rpc-url "$RPC_URL" 2>&1); then
            echo "Failed to read code for $name at $address"
            echo "$code"
            return 1
        fi
        if [[ -z "$code" || "$code" == "0x" ]]; then
            echo "No code at $name address $address on $RPC_URL"
            return 1
        fi
        echo "$name: $address code_bytes=$(((${#code} - 2) / 2))"
    done < "$SMOKE_CONTRACTS_TSV"
}

smoke_verify_cli_info() {
    local info_log=$1
    local has_error=0

    if ! grep -q "Current Account:" "$info_log"; then
        echo "CLI info did not report a configured current account"
        has_error=1
    fi

    local balance
    balance=$(sed -n 's/.*Account Balance: \([0-9.][0-9.]*\) ETH.*/\1/p' "$info_log" | head -1)
    if [[ -z "$balance" ]]; then
        echo "CLI info did not report an account balance"
        has_error=1
    elif ! node -e 'process.exit(Number(process.argv[1]) > 0 ? 0 : 1)' "$balance"; then
        echo "CLI account balance is not positive: $balance ETH"
        has_error=1
    else
        echo "CLI account balance: $balance ETH"
    fi

    while IFS=$'\t' read -r name address; do
        case "$name" in
            accessControls|token|target|core|channelFactory)
                if ! grep -qi "$address" "$info_log"; then
                    echo "CLI info output missing $name address from dist exports: $address"
                    has_error=1
                fi
                ;;
        esac
    done < "$SMOKE_CONTRACTS_TSV"

    [[ $has_error -eq 0 ]] || return 1
}

smoke_verify_address_coherence() {
    local cli_info_log=$1
    local manifest="$ROOT_DIR/apps/data-api/subgraph.yaml"
    local has_error=0

    [[ -f "$manifest" ]] || {
        echo "Subgraph manifest not found: $manifest"
        return 1
    }

    while IFS=$'\t' read -r name address; do
        [[ -n "$name" && -n "$address" ]] || continue
        case "$name" in
            accessControls|token|target|core|channelFactory)
                if ! grep -qi "$address" "$cli_info_log"; then
                    echo "CLI info missing $name address: $address"
                    has_error=1
                fi
                ;;
        esac

        case "$name" in
            accessControls|token|target|core|channelApiSettlementRouter)
                if ! grep -qi "$address" "$manifest"; then
                    echo "Subgraph manifest missing static $name address: $address"
                    has_error=1
                fi
                ;;
            channelApiPolicy)
                if ! grep -q "name: ChannelApiPolicyPlugin" "$manifest"; then
                    echo "Subgraph manifest missing ChannelApiPolicyPlugin dynamic template"
                    has_error=1
                fi
                ;;
        esac
    done < "$SMOKE_CONTRACTS_TSV"

    [[ $has_error -eq 0 ]] || return 1
    echo "CLI, dist exports, subgraph manifest, and onchain code agree for fresh fork addresses."
}
