#!/usr/bin/env bash
# Anvil Service Module - Docker-based ephemeral fork

# Anvil configuration
ANVIL_PORT=$(get_service_config "anvil" "port")
ANVIL_FORK_URL=$(get_service_config "anvil" "fork_url")
ANVIL_CHAIN_ID=$(get_service_config "anvil" "chain_id")
ANVIL_LOG_FILE="$LOGS_DIR/anvil.log"
FORK_BLOCK_FILE="$ROOT_DIR/apps/data-api/.fork-block"
ANVIL_COMPOSE_FILE="$ROOT_DIR/infrastructure/anvil/docker-compose.yml"

# Start Anvil
anvil_start() {
    # Check if should start based on profile
    if ! should_start_service "anvil"; then
        echo "  Skipping Anvil (not needed for profile)"
        return 0
    fi

    if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
        echo "  Starting Anvil fork of Base Sepolia (Docker)..."
    else
        echo "  Starting Anvil fork of Base Mainnet (Docker)..."
    fi

    # Create state directory
    mkdir -p "$STATE_DIR/anvil"

    if ! docker info >/dev/null 2>&1; then
        echo -e "${RED}  Cannot start Anvil: Docker is not running${NC}"
        return 1
    fi

    # Always start from a clean fork timeline. Anvil --state persistence is
    # incompatible with graph-node historical reads after stack restarts.
    local target_chain="Base Mainnet"
    if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
        target_chain="Base Sepolia"
    fi

    echo "  Fresh fork - fetching current $target_chain block height..."
    local current_block=$(curl -s -X POST "$ANVIL_FORK_URL" \
        -H "Content-Type: application/json" \
        -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
        2>/dev/null | grep -o '"result":"[^"]*"' | cut -d'"' -f4 || echo "")

    if [[ -z "$current_block" ]]; then
        echo -e "${RED}  Error: Cannot fetch block height from $ANVIL_FORK_URL${NC}"
        echo -e "${RED}  Check your RPC URL and network connectivity${NC}"
        return 1
    fi

    local fork_block=$((16#${current_block#0x} - 10))
    echo "  Forking from block: $fork_block"
    echo "$fork_block" > "$FORK_BLOCK_FILE"

    export ANVIL_FORK_BLOCK_NUMBER="$fork_block"

    # Export env vars for docker compose
    export ANVIL_FORK_URL
    export ANVIL_CHAIN_ID

    # Kill any native processes on port 8545 (cleanup leftover from pre-Docker era)
    kill_processes_on_port "$ANVIL_PORT"

    # Start Docker container
    echo "  Starting Anvil Docker container..."
    if ! docker compose -f "$ANVIL_COMPOSE_FILE" up -d >> "$ANVIL_LOG_FILE" 2>&1; then
        echo -e "${RED}  Error: Failed to start Anvil Docker container${NC}"
        echo -e "${RED}  Check logs: $ANVIL_LOG_FILE${NC}"
        return 1
    fi

    # Save PID marker as "docker"
    save_service_pid "anvil" "docker"

    # Wait a moment for startup
    sleep 3

    # Show startup info
    echo "  Anvil started on port $ANVIL_PORT (Docker container: ets-anvil)"
    echo "  RPC URL: http://localhost:$ANVIL_PORT"

    # Build contracts package now that chain is ready
    echo "  Building contracts package..."
    if ! (cd "$ROOT_DIR/packages/contracts" && pnpm build >> "$ANVIL_LOG_FILE" 2>&1); then
        echo -e "${RED}  Error: Anvil is running, but the contracts package build failed${NC}"
        echo -e "${RED}  Later services need its exports. Check logs: $ANVIL_LOG_FILE${NC}"
        return 1
    fi

    return 0
}

# Stop Anvil
anvil_stop() {
    echo "  Stopping Anvil (Docker)..."

    # Graceful stop; chain state is intentionally not persisted across starts.
    if ! docker compose -f "$ANVIL_COMPOSE_FILE" stop 2>/dev/null; then
        echo -e "${YELLOW}  Graceful stop failed, forcing...${NC}"
        docker compose -f "$ANVIL_COMPOSE_FILE" kill 2>/dev/null || true
    fi

    remove_service_pid "anvil"

    return 0
}

# Get Anvil info for status display
anvil_info() {
    if check_anvil_health; then
        # Get block number
        local block=$(curl -s --max-time 3 -X POST "http://localhost:$ANVIL_PORT" \
            -H "Content-Type: application/json" \
            -d '{"jsonrpc":"2.0","method":"eth_blockNumber","params":[],"id":1}' \
            2>/dev/null | grep -o '"result":"[^"]*"' | cut -d'"' -f4 || echo "0x0")

        # Convert hex to decimal
        local block_num=$((16#${block#0x}))

        # Get fork block if available
        local fork_info=""
        if [[ -f "$FORK_BLOCK_FILE" ]]; then
            local fork_block=$(cat "$FORK_BLOCK_FILE")
            fork_info="Fork: $fork_block | "
        fi

        echo "    ${fork_info}Block: $block_num | Port: $ANVIL_PORT"
        echo "    State: ephemeral fork (no saved Anvil state)"
        echo -e "    RPC: ${LAVENDER}http://localhost:$ANVIL_PORT${NC}"
    fi
}
