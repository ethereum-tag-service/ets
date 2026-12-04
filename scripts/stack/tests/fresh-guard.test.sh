#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ROOT_DIR="$(cd "$STACK_DIR/../.." && pwd)"

source "$STACK_DIR/lib/fresh-guard.sh"

failures=0
TMP_DIR="$(mktemp -d)"
FAKE_RPC_PID=""

cleanup() {
    if [[ -n "$FAKE_RPC_PID" ]]; then
        kill "$FAKE_RPC_PID" 2>/dev/null || true
        wait "$FAKE_RPC_PID" 2>/dev/null || true
    fi
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

assert_pass() {
    local name=$1
    shift
    if "$@" >/dev/null 2>&1; then
        echo "ok - $name"
    else
        echo "not ok - $name"
        failures=$((failures + 1))
    fi
}

assert_fail() {
    local name=$1
    shift
    if "$@" >/dev/null 2>&1; then
        echo "not ok - $name"
        failures=$((failures + 1))
    else
        echo "ok - $name"
    fi
}

start_fake_rpc() {
    local chain_id_hex=$1
    local anvil_mode=$2
    local port_file="$TMP_DIR/rpc-port"
    rm -f "$port_file"

    node - "$chain_id_hex" "$anvil_mode" "$port_file" <<'NODE' &
const fs = require("fs");
const http = require("http");

const chainIdHex = process.argv[2];
const anvilMode = process.argv[3];
const portFile = process.argv[4];

const server = http.createServer((req, res) => {
  let body = "";
  req.setEncoding("utf8");
  req.on("data", (chunk) => {
    body += chunk;
  });
  req.on("end", () => {
    let payload = {};
    try {
      payload = JSON.parse(body || "{}");
    } catch {
      payload = {};
    }

    let response;
    if (payload.method === "eth_chainId") {
      response = { jsonrpc: "2.0", id: payload.id ?? 1, result: chainIdHex };
    } else if (payload.method === "anvil_nodeInfo" && anvilMode === "anvil") {
      response = { jsonrpc: "2.0", id: payload.id ?? 1, result: { currentBlockNumber: 1 } };
    } else {
      response = {
        jsonrpc: "2.0",
        id: payload.id ?? 1,
        error: { code: -32601, message: "Method not found" },
      };
    }

    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(response));
  });
});

server.listen(0, "127.0.0.1", () => {
  fs.writeFileSync(portFile, String(server.address().port));
});

process.on("SIGTERM", () => {
  server.close(() => process.exit(0));
});
NODE
    FAKE_RPC_PID=$!

    for _ in {1..50}; do
        [[ -s "$port_file" ]] && break
        sleep 0.1
    done
    if [[ ! -s "$port_file" ]]; then
        echo "not ok - fake RPC server started"
        failures=$((failures + 1))
        return 1
    fi

    FAKE_RPC_URL="http://127.0.0.1:$(cat "$port_file")"
}

stop_fake_rpc() {
    if [[ -n "$FAKE_RPC_PID" ]]; then
        kill "$FAKE_RPC_PID" 2>/dev/null || true
        wait "$FAKE_RPC_PID" 2>/dev/null || true
        FAKE_RPC_PID=""
    fi
}

assert_pass "accepts 127.0.0.1 RPC" fresh_assert_loopback_rpc_url "http://127.0.0.1:8545" "test"
assert_pass "accepts localhost RPC" fresh_assert_loopback_rpc_url "http://localhost:8545" "test"
assert_pass "accepts IPv6 loopback RPC" fresh_assert_loopback_rpc_url "http://[::1]:8545" "test"
assert_fail "rejects live Base Sepolia RPC" fresh_assert_loopback_rpc_url "https://base-sepolia.g.alchemy.com/v2/test-secret" "test"
assert_fail "rejects live Base Mainnet RPC" fresh_assert_loopback_rpc_url "https://base-mainnet.infura.io/v3/test-secret" "test"

start_fake_rpc "0x1" "anvil"
assert_fail "rejects local RPC chain mismatch" fresh_assert_anvil_rpc "$FAKE_RPC_URL" "baseSepolia" "test"
stop_fake_rpc

start_fake_rpc "0x14a34" "generic"
assert_fail "rejects local RPC without Anvil methods" fresh_assert_anvil_rpc "$FAKE_RPC_URL" "baseSepolia" "test"
stop_fake_rpc

private_key="0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
long_payload="0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
sample="PRIVATE_KEY=$private_key ALCHEMY_API_KEY=test-secret Authorization: Bearer abc.def PAYER_INTENT=$long_payload AUTHORIZATION_PAYLOAD=$long_payload https://base-sepolia.g.alchemy.com/v2/test-secret"
sanitized="$(printf '%s' "$sample" | fresh_sanitize_stream)"

if [[ "$sanitized" == *"$private_key"* || "$sanitized" == *"$long_payload"* || "$sanitized" == *"test-secret"* || "$sanitized" == *"abc.def"* ]]; then
    echo "not ok - redacts secrets"
    failures=$((failures + 1))
else
    echo "ok - redacts secrets"
fi

if [[ $failures -ne 0 ]]; then
    echo "$failures fresh guard test(s) failed"
    exit 1
fi

echo "fresh guard tests passed"
