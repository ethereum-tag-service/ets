#!/usr/bin/env bash
#
# Configure ETS contracts on Anvil fork
# This script re-emits the PlatformSet event so the subgraph can index it
#
# Usage: ./scripts/deployment/configure-ets-fork.sh
#
# Environment variables:
#   ETS_DEPLOYER_KEY  - Deployer private key (admin)
#   ETS_PLATFORM_KEY  - Platform private key (platform address)
#   ANVIL_TARGET      - "baseSepolia" for Base Sepolia fork, otherwise Base Mainnet fork
#   RPC_URL           - Optional local Anvil RPC (default: http://127.0.0.1:8545)
#

set -e

# Colors for output
GREEN='\033[0;32m'
BLUE='\033[0;34m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTRACTS_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"

redact_rpc_url() {
  local url="${1%%\?*}"
  if [[ "$url" == *"/v2/"* ]]; then
    echo "${url%%/v2/*}/v2/..."
  elif [[ "$url" == *"/v3/"* ]]; then
    echo "${url%%/v3/*}/v3/..."
  else
    echo "$url"
  fi
}

echo -e "${BLUE}📋 Configuring ETS contracts on Anvil fork...${NC}"
echo "===================================="
echo ""

# Check for required environment variables
if [ -z "$ETS_DEPLOYER_KEY" ]; then
  echo "❌ Error: ETS_DEPLOYER_KEY environment variable is required"
  exit 1
fi

if [ -z "$ETS_PLATFORM_KEY" ]; then
  echo "❌ Error: ETS_PLATFORM_KEY environment variable is required"
  exit 1
fi

RPC_URL="${RPC_URL:-http://127.0.0.1:8545}"

case "$RPC_URL" in
  http://127.0.0.1:*|http://localhost:*)
    ;;
  *)
    echo "❌ Error: Refusing to configure fork contracts against non-local RPC: $(redact_rpc_url "$RPC_URL")"
    exit 1
    ;;
esac

# Resolve addresses from the fresh fork deployment, never from live network artifacts.
if [ "$ANVIL_TARGET" = "baseSepolia" ]; then
  HARDHAT_NETWORK_NAME="forkBaseSepolia"
  DEPLOYMENT_DIR="fork-baseSepolia"
  EXPECTED_CHAIN_ID="84532"
else
  HARDHAT_NETWORK_NAME="forkBase"
  DEPLOYMENT_DIR="fork-base"
  EXPECTED_CHAIN_ID="8453"
fi

DEPLOYMENT_PATH="$CONTRACTS_DIR/ignition/deployments/$DEPLOYMENT_DIR/deployed_addresses.json"

if [ ! -f "$DEPLOYMENT_PATH" ]; then
  echo "❌ Error: Fresh fork deployment not found: $DEPLOYMENT_PATH"
  echo "   Run the fork deployment first; refusing to fall back to live network addresses."
  exit 1
fi

RPC_CHAIN_ID="$(cast chain-id --rpc-url "$RPC_URL" 2>/dev/null || true)"
if [ "$RPC_CHAIN_ID" != "$EXPECTED_CHAIN_ID" ]; then
  echo "❌ Error: Local RPC chainId mismatch for $HARDHAT_NETWORK_NAME"
  echo "   RPC: $RPC_URL"
  echo "   Expected: $EXPECTED_CHAIN_ID"
  echo "   Actual: ${RPC_CHAIN_ID:-unreachable}"
  exit 1
fi

ETS_ACCESS_CONTROLS="$(
  DEPLOYMENT_PATH="$DEPLOYMENT_PATH" node -e '
const fs = require("node:fs");
const path = process.env.DEPLOYMENT_PATH;
const deployed = JSON.parse(fs.readFileSync(path, "utf8"));
const address = deployed["ETSAccessControls#ETSAccessControlsProxy"];
if (!/^0x[0-9a-fA-F]{40}$/.test(address || "")) {
  console.error(`Missing ETSAccessControls#ETSAccessControlsProxy in ${path}`);
  process.exit(1);
}
console.log(address);
'
)"

ETS_PLATFORM_ADDRESS="$(cast wallet address --private-key "$ETS_PLATFORM_KEY")"

echo "Setting Platform address..."
echo "  Network: $HARDHAT_NETWORK_NAME"
echo "  RPC: $RPC_URL"
echo "  Deployment: $DEPLOYMENT_PATH"
echo "  ETSAccessControls: $ETS_ACCESS_CONTROLS"
echo "  Platform address: $ETS_PLATFORM_ADDRESS"
echo ""

# Call setPlatform to emit PlatformSet event
# This ensures the subgraph can index the Platform entity
cast send "$ETS_ACCESS_CONTROLS" \
  "setPlatform(address)" \
  "$ETS_PLATFORM_ADDRESS" \
  --rpc-url "$RPC_URL" \
  --private-key "$ETS_DEPLOYER_KEY"

echo ""
echo -e "${GREEN}✅ Platform configuration complete!${NC}"
echo "   Fresh PlatformSet event emitted for subgraph indexing"
