#!/bin/bash

# Network-aware Graph Node starter script
# Usage: ./start-graph-node-with-network.sh [network]
# Networks: localhost (default), base (staging/production)

set -e

# Colors for output
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
RED='\033[0;31m'
NC='\033[0m' # No Color

# Get network argument (default to localhost)
NETWORK=${1:-localhost}

# Get the script directory
SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" &> /dev/null && pwd )"
GRAPH_NODE_DIR="$SCRIPT_DIR/../graph-node"

echo -e "${BLUE}Starting Graph Node for network: $NETWORK${NC}"

# Load environment variables from root .env if it exists
# Need to go up 3 levels: scripts -> data-api -> apps -> root
ROOT_DIR="$(dirname "$(dirname "$(dirname "$SCRIPT_DIR")")")"
if [ -f "$ROOT_DIR/.env" ]; then
  echo -e "${BLUE}Loading environment from $ROOT_DIR/.env${NC}"
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

# Configure ethereum network based on selection
case $NETWORK in
  localhost)
    export GRAPH_ETHEREUM_NETWORK="mainnet:http://host.docker.internal:8545"
    echo -e "${GREEN}Configured for localhost (Hardhat/Anvil fork)${NC}"
    echo "  Network ID: mainnet"
    echo "  RPC URL: http://host.docker.internal:8545"
    ;;

  staging|base-staging)
    if [ -z "$INFURA_API_KEY" ]; then
      echo -e "${RED}Error: INFURA_API_KEY not found in environment${NC}"
      echo "Please add INFURA_API_KEY to your .env file"
      exit 1
    fi

    # Use Infura RPC for Base Mainnet staging deployment
    RPC_URL="https://base-mainnet.infura.io/v3/$INFURA_API_KEY"
    export GRAPH_ETHEREUM_NETWORK="base:$RPC_URL"
    echo -e "${GREEN}Configured for Base Mainnet (Staging deployment)${NC}"
    echo "  Network ID: base"
    echo "  RPC URL: Infura Base Mainnet"
    echo "  Chain ID: 8453"
    ;;

  base|production|base-production)
    if [ -z "$INFURA_API_KEY" ]; then
      echo -e "${RED}Error: INFURA_API_KEY not found in environment${NC}"
      echo "Please add INFURA_API_KEY to your .env file"
      exit 1
    fi

    # Use Infura RPC for Base Mainnet production deployment
    RPC_URL="https://base-mainnet.infura.io/v3/$INFURA_API_KEY"
    export GRAPH_ETHEREUM_NETWORK="base:$RPC_URL"
    echo -e "${YELLOW}⚠️  Configured for Base Mainnet (Production deployment)${NC}"
    echo "  Network ID: base"
    echo "  RPC URL: Infura Base Mainnet"
    echo "  Chain ID: 8453"
    ;;

  *)
    echo -e "${RED}Unknown network: $NETWORK${NC}"
    echo "Valid options: localhost, staging (or base-staging), base/production (or base-production)"
    exit 1
    ;;
esac

# Change to graph-node directory
cd "$GRAPH_NODE_DIR"

# Stop any existing containers
echo -e "${BLUE}Stopping any existing Graph Node containers...${NC}"
docker compose down 2>/dev/null || true

# Start the containers
echo -e "${BLUE}Starting Graph Node with docker-compose...${NC}"
docker compose up -d

# Wait for Graph Node to be ready
echo -e "${BLUE}Waiting for Graph Node to be ready...${NC}"
MAX_WAIT=60
WAITED=0

while [ $WAITED -lt $MAX_WAIT ]; do
  if curl -s http://localhost:8000 >/dev/null 2>&1; then
    echo -e "${GREEN}✓ Graph Node is ready!${NC}"
    echo ""
    echo "Services available at:"
    echo "  GraphQL:    http://localhost:8000"
    echo "  WebSocket:  ws://localhost:8001"
    echo "  Admin:      http://localhost:8020"
    echo "  IPFS:       http://localhost:5001"
    echo ""

    if [ "$NETWORK" != "localhost" ]; then
      echo -e "${YELLOW}Note: When deploying the subgraph, make sure to generate the correct YAML:${NC}"
      case $NETWORK in
        staging|base-staging)
          echo "  pnpm generate-yaml:staging:base"
          ;;
        base|production|base-production)
          echo "  pnpm generate-yaml:production:base"
          ;;
      esac
    fi

    exit 0
  fi

  sleep 2
  WAITED=$((WAITED + 2))
  echo -n "."
done

echo ""
echo -e "${RED}Graph Node failed to start within ${MAX_WAIT} seconds${NC}"
echo "Check logs with: docker compose logs graph-node"
exit 1