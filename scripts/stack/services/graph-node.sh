#!/usr/bin/env bash
# Graph Node Service Module

# Verbose mode: set GRAPH_VERBOSE=1 for detailed output
# Default: concise one-line summaries (noisy commands go to log only)
GRAPH_VERBOSE="${GRAPH_VERBOSE:-0}"

# Helper: run command with output routed based on verbosity
# Usage: run_step "Description" command args...
run_step() {
    local description="$1"
    shift

    if [[ "$GRAPH_VERBOSE" == "1" ]]; then
        # Verbose: show output and log it
        echo "  $description"
        "$@" 2>&1 | tee -a "$GRAPH_LOG_FILE"
        return ${PIPESTATUS[0]}
    else
        # Concise: show description, log output silently
        echo -n "  $description..."
        if "$@" >> "$GRAPH_LOG_FILE" 2>&1; then
            echo " ✓"
            return 0
        else
            echo " ✗"
            return 1
        fi
    fi
}

# Graph Node configuration
GRAPH_DIR="$ROOT_DIR/apps/data-api/graph-node"
GRAPH_HTTP_PORT=$(get_service_config "graph-node" "http_port")
GRAPH_ADMIN_PORT=$(get_service_config "graph-node" "admin_port")
POSTGRES_PORT=$(get_service_config "graph-node" "postgres_port")
IPFS_PORT=$(get_service_config "graph-node" "ipfs_port")
GRAPH_LOG_FILE="$LOGS_DIR/graph-node.log"

# Docker compose file
DOCKER_COMPOSE_FILE="$GRAPH_DIR/docker-compose.yml"

# Start Graph Node
graph_node_start() {
    # Check if should start based on profile
    if ! should_start_service "graph-node"; then
        echo "  Skipping Graph Node (not needed for profile)"
        return 0
    fi

    echo "  Starting Graph Node..."

    # Check Docker
    if ! command -v docker &> /dev/null; then
        echo -e "${RED}  Error: Docker is not installed${NC}"
        return 1
    fi

    if ! docker info &> /dev/null; then
        echo -e "${RED}  Error: Docker is not running${NC}"
        return 1
    fi

    # Ensure Graph directory exists
    if [[ ! -d "$GRAPH_DIR" ]]; then
        echo -e "${RED}  Error: Graph directory not found: $GRAPH_DIR${NC}"
        return 1
    fi

    # Change to Graph directory
    cd "$GRAPH_DIR" || return 1

    # Set environment for Graph Node
    export NETWORK="${STACK_ENV:-localhost}"

    # Set ethereum RPC based on mode (default to anvil if not set)
    # GRAPH_ETHEREUM_NETWORK must match the 'network' field in subgraph.yaml
    if [[ "${BLOCKCHAIN_MODE:-anvil}" == "anvil" ]]; then
        # Derive graph-node network name from Anvil fork target
        local graph_network="mainnet"
        if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
            graph_network="base-sepolia"
        elif [[ "${ANVIL_TARGET:-}" == "base" ]]; then
            graph_network="base"
        fi
        export GRAPH_ETHEREUM_NETWORK="${graph_network}:http://host.docker.internal:8545"
    else
        # Use staging RPC URL with proper fallbacks
        if [[ -n "${STAGING_RPC_URL:-}" ]]; then
            export GRAPH_ETHEREUM_NETWORK="base:$STAGING_RPC_URL"
        elif [[ -n "${ALCHEMY_API_KEY:-}" ]]; then
            export GRAPH_ETHEREUM_NETWORK="base:https://base-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY}"
        else
            export GRAPH_ETHEREUM_NETWORK="base:https://base.llamarpc.com"
        fi
    fi

    # Check if docker-compose file exists
    if [[ ! -f "$DOCKER_COMPOSE_FILE" ]]; then
        echo -e "${RED}  Error: Docker compose file not found: $DOCKER_COMPOSE_FILE${NC}"
        cd - > /dev/null
        return 1
    fi

    # Stop any existing containers (cleanup)
    docker compose -f "$DOCKER_COMPOSE_FILE" down > /dev/null 2>&1

    # Start containers
    echo "  Starting Docker containers..."
    docker compose -f "$DOCKER_COMPOSE_FILE" up -d > "$GRAPH_LOG_FILE" 2>&1

    if [[ $? -ne 0 ]]; then
        echo -e "${RED}  Error: Failed to start Graph Node containers${NC}"
        cat "$GRAPH_LOG_FILE"
        cd - > /dev/null
        return 1
    fi

    # Wait for IPFS to be ready (it can fail with permission errors on stale lock files)
    echo "  Waiting for IPFS..."
    local ipfs_retries=0
    while [[ $ipfs_retries -lt 3 ]]; do
        sleep 2
        # Check if IPFS container is still running (not exited)
        if ! docker compose -f "$DOCKER_COMPOSE_FILE" ps ipfs 2>/dev/null | grep -q "Up"; then
            echo "  IPFS container failed, restarting with clean volumes..."
            docker compose -f "$DOCKER_COMPOSE_FILE" down -v > /dev/null 2>&1
            docker compose -f "$DOCKER_COMPOSE_FILE" up -d >> "$GRAPH_LOG_FILE" 2>&1
            ((ipfs_retries += 1))
        else
            break
        fi
    done

    if [[ $ipfs_retries -ge 3 ]]; then
        echo -e "${RED}  Error: IPFS failed to start after 3 attempts${NC}"
        echo "  Check Docker logs: docker logs graph-node-ipfs-1"
        cd - > /dev/null
        return 1
    fi

    # Start streaming Docker logs to the log file in background
    # This ensures we capture continuous container output
    (
        docker compose -f "$DOCKER_COMPOSE_FILE" logs -f >> "$GRAPH_LOG_FILE" 2>&1 &
        echo $! > "$PIDS_DIR/graph-node-docker-logs.pid"
    ) &

    # Save a marker that graph-node is running
    save_service_pid "graph-node" "docker"

    # Wait for PostgreSQL to be ready
    echo "  Waiting for PostgreSQL..."
    local count=0
    while [[ $count -lt 30 ]]; do
        if docker compose -f "$DOCKER_COMPOSE_FILE" exec -T postgres pg_isready -U graph-node > /dev/null 2>&1; then
            break
        fi
        sleep 1
        ((count += 1))
    done

    # Wait for Graph Node admin port to be ready
    echo "  Waiting for Graph Node admin port..."
    count=0
    while [[ $count -lt 30 ]]; do
        if curl -s "http://localhost:$GRAPH_ADMIN_PORT" > /dev/null 2>&1; then
            break
        fi
        sleep 1
        ((count += 1))
    done

    if [[ $count -ge 30 ]]; then
        echo -e "${RED}  Warning: Graph Node admin port not ready after 30s${NC}"
    fi

    # Deploy subgraph for local/dev environments
    if [[ "$NETWORK" == "localhost" || "$NETWORK" == "local" || "$NETWORK" == "baseSepolia" ]]; then
        if ! graph_node_deploy_subgraph "false"; then
            echo -e "${RED}  Error: Subgraph deployment failed during startup${NC}"
            graph_node_stop_after_failed_start
            cd - > /dev/null || return 1
            return 1
        fi
    fi

    # Change back to original directory
    cd - > /dev/null

    # Run post-deployment configuration AFTER graph-node is fully started
    # This emits events for subgraph indexing and configures roles/Clanker integration.
    # It returns non-zero only when it cannot run at all: the RPC is not the
    # expected local Anvil fork, the deployer/platform keys are missing, or the
    # Node 22 selector from stack-manager.sh is not loaded. The
    # fresh contracts are then left unconfigured, so that fails the start. Its
    # individual configuration steps stay best-effort, as before.
    if ! run_post_deployment_config; then
        echo -e "${RED}  Error: Post-subgraph ETS configuration could not run${NC}"
        graph_node_stop_after_failed_start
        return 1
    fi

    return 0
}

# Stop the containers after a failed subgraph deployment or post-deployment
# configuration. is_service_running only checks that the containers are up, so
# leaving them running would make the next `start` report "already running" and
# skip the deployment and configuration for good.
# Volumes are kept; the output stays in $GRAPH_LOG_FILE.
graph_node_stop_after_failed_start() {
    echo "  Stopping Graph Node containers so the next start retries deployment and configuration"
    if [[ -f "$PIDS_DIR/graph-node-docker-logs.pid" ]]; then
        kill "$(cat "$PIDS_DIR/graph-node-docker-logs.pid")" 2>/dev/null || true
        rm -f "$PIDS_DIR/graph-node-docker-logs.pid"
    fi
    docker compose -f "$DOCKER_COMPOSE_FILE" down > /dev/null 2>&1 || true
    remove_service_pid "graph-node" 2>/dev/null || true
}

# Display Graph Node URLs after successful start (called by graph_node_info or after health check)
graph_node_show_urls() {
    echo "    GraphQL: http://localhost:$GRAPH_HTTP_PORT/subgraphs/name/ets-local"
    echo "    Admin: http://localhost:$GRAPH_ADMIN_PORT"
}

# Stop Graph Node
graph_node_stop() {
    echo "  Stopping Graph Node..."

    # Stop Docker logs streaming process if running
    if [[ -f "$PIDS_DIR/graph-node-docker-logs.pid" ]]; then
        local logs_pid=$(cat "$PIDS_DIR/graph-node-docker-logs.pid")
        kill $logs_pid 2>/dev/null || true
        rm -f "$PIDS_DIR/graph-node-docker-logs.pid"
    fi

    # Save state marker
    save_service_state "graph-node"

    # Change to Graph directory
    if [[ -d "$GRAPH_DIR" ]]; then
        cd "$GRAPH_DIR" || return 1

        # Stop and remove containers + anonymous volumes
        # Note: Named volume mounts are disabled due to Docker overlay issues on macOS,
        # so we use -v to clean up anonymous volumes and prevent accumulation
        if [[ -f "$DOCKER_COMPOSE_FILE" ]]; then
            docker compose -f "$DOCKER_COMPOSE_FILE" down -v > /dev/null 2>&1
        fi

        cd - > /dev/null
    fi

    # Remove PID marker
    remove_service_pid "graph-node"

    return 0
}

# Run post-deployment ETS configuration
# This emits events for subgraph indexing and configures roles/Clanker integration
run_post_deployment_config() {
    echo "  Running post-subgraph ETS configuration..."

    # Only run on local development (skip cloud/production)
    # Run if: network is localhost/local OR we're running an Anvil fork
    if [[ "$NETWORK" != "localhost" && "$NETWORK" != "local" && "${BLOCKCHAIN_MODE:-}" != "anvil" ]]; then
        echo "  Skipping configuration (not a local network)"
        return 0
    fi

    if [[ "${BLOCKCHAIN_MODE:-}" == "anvil" ]]; then
        local mutation_rpc="${RPC_URL:-http://127.0.0.1:8545}"
        if ! fresh_assert_anvil_rpc "$mutation_rpc" "${ANVIL_TARGET:-baseSepolia}" "post-subgraph ETS configuration"; then
            return 1
        fi
        export RPC_URL="$mutation_rpc"
    fi

    # Check for required environment variables (PK-based accounts)
    if [[ -z "${ETS_DEPLOYER_KEY:-}" || -z "${ETS_PLATFORM_KEY:-}" ]]; then
        echo -e "${RED}  ❌ ETS_DEPLOYER_KEY/ETS_PLATFORM_KEY not set — cannot configure ETS contracts${NC}"
        echo "     Set these in .env.local before running the stack."
        return 1
    fi

    # Step 1: Run configure-ets-fork.sh (emits PlatformSet event)
    local fork_config_script="$ROOT_DIR/packages/contracts/scripts/deployment/configure-ets-fork.sh"
    if [[ -f "$fork_config_script" ]]; then
        if run_step "Emitting PlatformSet event" bash "$fork_config_script"; then
            : # Success logged by run_step
        else
            echo "  ⚠ PlatformSet configuration failed (non-critical)"
        fi
    else
        echo "  ⚠ configure-ets-fork.sh not found at $fork_config_script"
    fi

    # Step 2: Run full configure-ets.ts (roles, Clanker config, ETSChannel)
    cd "$ROOT_DIR/packages/contracts" || return 0

    # Set environment based on ANVIL_TARGET
    local hardhat_network
    local originating_chain_id
    if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
        # Base Sepolia fork
        hardhat_network="forkBaseSepolia"
        originating_chain_id="84532"
    else
        # Base Mainnet fork (default)
        hardhat_network="forkBase"
        originating_chain_id="8453"
    fi

    # Hardhat 3 needs Node 22; fresh_use_node22 (exported by stack-manager.sh)
    # selects it via fnm, falls back to nvm, and fails on anything older.
    if ! declare -F fresh_use_node22 > /dev/null; then
        echo -e "${RED}  ❌ fresh_use_node22 is not defined — run graph-node through scripts/stack/stack-manager.sh${NC}"
        cd - > /dev/null
        return 1
    fi
    export -f fresh_use_node22
    if run_step "Running ETS configuration (roles, Clanker, ETSChannel)" \
        bash -c "fresh_use_node22 && HARDHAT_NETWORK=$hardhat_network ORIGINATING_CHAIN_ID=$originating_chain_id npx hardhat run scripts/deployment/configure-ets.ts --network $hardhat_network"; then
        : # Success logged by run_step
    else
        echo "  ⚠ ETS configuration had errors (non-critical)"
    fi

    cd - > /dev/null

    # Step 3: Bootstrap missing pre-fork entities in subgraph
    # On Anvil fork, entities created before the fork block don't exist in the
    # subgraph store. This inserts placeholders so queries don't fail.
    bootstrap_fork_entities

    return 0
}

# Bootstrap missing subgraph entities on Anvil fork
# When forking a live chain, the subgraph starts indexing from the fork block.
# Entities created before the fork (channels, users) don't exist in the subgraph
# store, causing null resolution errors when new events reference them.
# This function detects and inserts placeholder entities for those gaps.
bootstrap_fork_entities() {
    # Only relevant for Anvil fork mode
    if [[ "${BLOCKCHAIN_MODE:-}" != "anvil" ]]; then
        return 0
    fi

    echo "  Bootstrapping pre-fork entities in subgraph..."

    local docker_compose_file="$GRAPH_DIR/docker-compose.yml"
    local fork_block_file="$ROOT_DIR/apps/data-api/.fork-block"
    local fork_block="0"

    if [[ -f "$fork_block_file" ]]; then
        fork_block=$(cat "$fork_block_file")
    fi

    # Wait for subgraph schema to be ready (sgd1 namespace with channel table)
    local schema_retries=0
    while [[ $schema_retries -lt 30 ]]; do
        if docker compose -f "$docker_compose_file" exec -T postgres \
            psql -U graph-node -d graph-node -tAc \
            "SELECT 1 FROM information_schema.tables WHERE table_schema='sgd1' AND table_name='channel'" 2>/dev/null | grep -q "1"; then
            break
        fi
        sleep 2
        schema_retries=$((schema_retries + 1))
    done

    if [[ $schema_retries -ge 30 ]]; then
        echo "  ⚠ Subgraph schema not ready after 60s, skipping bootstrap"
        return 0
    fi

    # Wait for some tags to be indexed (indicates subgraph is processing events)
    local tag_retries=0
    while [[ $tag_retries -lt 30 ]]; do
        local tag_count
        tag_count=$(docker compose -f "$docker_compose_file" exec -T postgres \
            psql -U graph-node -d graph-node -tAc \
            "SELECT count(*) FROM sgd1.tag" 2>/dev/null || echo "0")
        tag_count=$(echo "$tag_count" | tr -d '[:space:]')
        if [[ "$tag_count" -gt 0 ]] 2>/dev/null; then
            break
        fi
        sleep 3
        tag_retries=$((tag_retries + 1))
    done

    if [[ $tag_retries -ge 30 ]]; then
        echo "  ⚠ No tags indexed after 90s, skipping bootstrap"
        return 0
    fi

    # Find channel IDs referenced by tags but missing from the channel table
    local missing_channels
    missing_channels=$(docker compose -f "$docker_compose_file" exec -T postgres \
        psql -U graph-node -d graph-node -tAc "
        SELECT DISTINCT t.channel
        FROM sgd1.tag t
        LEFT JOIN sgd1.channel c ON t.channel = c.id
        WHERE c.id IS NULL AND t.channel IS NOT NULL
        UNION
        SELECT DISTINCT tr.channel
        FROM sgd1.tagging_record tr
        LEFT JOIN sgd1.channel c ON tr.channel = c.id
        WHERE c.id IS NULL AND tr.channel IS NOT NULL
    " 2>/dev/null)

    if [[ -z "$missing_channels" ]]; then
        echo "  ✓ No missing channel entities detected"
        return 0
    fi

    # Get next available vid
    local max_vid
    max_vid=$(docker compose -f "$docker_compose_file" exec -T postgres \
        psql -U graph-node -d graph-node -tAc \
        "SELECT COALESCE(MAX(vid), 0) FROM sgd1.channel" 2>/dev/null)
    max_vid=$(echo "$max_vid" | tr -d '[:space:]')
    local next_vid=$((max_vid + 1))

    local inserted=0
    while IFS= read -r channel_id; do
        # Skip empty lines
        channel_id=$(echo "$channel_id" | tr -d '[:space:]')
        [[ -z "$channel_id" ]] && continue

        # Determine channel name
        local channel_name="Unknown"
        if [[ "$channel_id" == "0x0000000000000000000000000000000000000000" ]]; then
            channel_name="Legacy"
        fi

        # Try to get channel name from the contract via RPC
        if [[ "$channel_name" == "Unknown" ]]; then
            local rpc_name
            rpc_name=$(cast call "$channel_id" "channelName()(string)" --rpc-url http://localhost:8545 2>/dev/null || true)
            if [[ -n "$rpc_name" && "$rpc_name" != "" ]]; then
                # Remove surrounding quotes if present
                channel_name=$(echo "$rpc_name" | sed 's/^"//;s/"$//')
            fi
        fi

        # Get channel owner from contract
        local channel_owner="0x0000000000000000000000000000000000000000"
        if [[ "$channel_id" != "0x0000000000000000000000000000000000000000" ]]; then
            local rpc_owner
            rpc_owner=$(cast call "$channel_id" "owner()(address)" --rpc-url http://localhost:8545 2>/dev/null || true)
            if [[ -n "$rpc_owner" ]]; then
                channel_owner=$(echo "$rpc_owner" | tr -d '[:space:]' | tr '[:upper:]' '[:lower:]')
            fi
        fi

        # Ensure owner user entity exists
        docker compose -f "$docker_compose_file" exec -T postgres \
            psql -U graph-node -d graph-node -c "
            INSERT INTO sgd1.\"user\" (vid, block_range, id, first_seen, tags_owned, tags_created, tagging_records_created, tagging_records_created_as_publisher)
            VALUES (
                (SELECT COALESCE(MAX(vid), 0) + 1 FROM sgd1.\"user\"),
                '[$fork_block,)',
                '$channel_owner',
                $fork_block, 0, 0, 0, 0
            )
            ON CONFLICT DO NOTHING;
        " >> "$GRAPH_LOG_FILE" 2>&1 || true

        # Insert channel entity
        docker compose -f "$docker_compose_file" exec -T postgres \
            psql -U graph-node -d graph-node -c "
            INSERT INTO sgd1.channel (
                vid, block_range, id, name, locked_by_protocol, paused_by_owner,
                owner, owner_user, creator, creator_user, first_seen,
                tags_published, tagging_records_published, tagging_record_txns,
                tags_applied, tags_removed,
                published_tags_added_to_tagging_records, published_tags_removed_from_tagging_records,
                published_tags_tagging_fee_revenue
            ) VALUES (
                $next_vid, '[$fork_block,)',
                '$channel_id', '$channel_name', false, false,
                '$channel_owner', '$channel_owner', '$channel_owner', '$channel_owner',
                $fork_block,
                0, 0, 0, 0, 0, 0, 0, 0
            )
            ON CONFLICT DO NOTHING;
        " >> "$GRAPH_LOG_FILE" 2>&1

        if [[ $? -eq 0 ]]; then
            inserted=$((inserted + 1))
            next_vid=$((next_vid + 1))
            [[ "$GRAPH_VERBOSE" == "1" ]] && echo "    Inserted channel: $channel_id ($channel_name)"
        fi
    done <<< "$missing_channels"

    if [[ $inserted -gt 0 ]]; then
        echo "  ✓ Bootstrapped $inserted missing channel entities"
    else
        echo "  ✓ No channel entities needed insertion"
    fi

    return 0
}

# Deploy ETS subgraph (for local development)
graph_node_deploy_subgraph() {
    local fork_block_file="$ROOT_DIR/apps/data-api/.fork-block"
    local force_redeploy="${1:-false}"  # Parameter to force redeploy on restart

    # For restart, we always redeploy. For cold start, check if subgraph actually exists
    if [[ "$force_redeploy" != "true" ]]; then
        # Query the subgraph to see if it has data - a 200 with valid response means it's deployed
        local check_response=$(curl -s -X POST "http://localhost:$GRAPH_HTTP_PORT/subgraphs/name/ets-local" \
            -H "Content-Type: application/json" \
            -d '{"query":"{_meta{block{number}}}"}' 2>/dev/null || true)

        if echo "$check_response" | grep -q '"data"'; then
            echo "  Subgraph already deployed (use restart to redeploy)"
            return 0
        fi
    else
        echo "  Force redeploying subgraph for development iteration..."
        # Remove existing deployment first
        (cd "$ROOT_DIR/apps/data-api" && pnpm graph remove --node http://localhost:8020/ ets-local 2>/dev/null) || true
    fi

    cd "$ROOT_DIR/apps/data-api" || return 1

    # Check for fork block
    if [[ -f "$fork_block_file" ]]; then
        local fork_block
        fork_block=$(cat "$fork_block_file")
        [[ "$GRAPH_VERBOSE" == "1" ]] && echo "  Using fork block: $fork_block"

        # Deployment sequence with fork block
        run_step "Generating subgraph manifest (block $fork_block)" \
            pnpm ts-node scripts/generate-yaml.ts --target localhost --dev-block "$fork_block" || {
                cd - > /dev/null || return 1
                return 1
            }

        run_step "Generating subgraph types" pnpm codegen || {
            cd - > /dev/null || return 1
            return 1
        }

        run_step "Building subgraph" pnpm build || {
            cd - > /dev/null || return 1
            return 1
        }

        # A previous attempt may have registered the name before failing, and
        # `graph create` rejects a name that already exists. Remove it first so
        # the deployment can be retried. This is a no-op for an unknown name.
        pnpm graph remove --node "http://localhost:$GRAPH_ADMIN_PORT/" ets-local >> "$GRAPH_LOG_FILE" 2>&1 || true

        run_step "Creating subgraph in Graph Node" \
            pnpm graph:create-local || {
                cd - > /dev/null || return 1
                return 1
            }

        run_step "Deploying subgraph to Graph Node" \
            pnpm graph:ship-local || {
                cd - > /dev/null || return 1
                return 1
            }
    else
        run_step "Deploying subgraph (standard)" \
            pnpm deploy:local
    fi

    cd - > /dev/null

    # Verify deployment with an actual GraphQL query. A plain GET can still
    # return successfully when the deployment is missing, and fresh
    # deployments may need a short delay before _meta becomes queryable.
    local verify_response=""
    local verify_attempt=0
    while [[ $verify_attempt -lt 30 ]]; do
        verify_response=$(curl -s -X POST "http://localhost:$GRAPH_HTTP_PORT/subgraphs/name/ets-local" \
            -H "Content-Type: application/json" \
            -d '{"query":"{ _meta { block { number } } }"}' 2>/dev/null || true)

        if echo "$verify_response" | grep -q '"data"'; then
            echo "  ✓ Subgraph deployed successfully"
            return 0
        fi

        sleep 1
        verify_attempt=$((verify_attempt + 1))
    done

    echo "  ⚠ Subgraph deployment may have failed - check logs"
    [[ -n "$verify_response" ]] && echo "    Response: $verify_response"
    return 1
}

# Custom restart for Graph Node (rebuilds subgraph)
graph_node_restart() {
    echo "  Restarting Graph Node with subgraph rebuild..."

    # Don't stop containers, just redeploy subgraph
    # This keeps Graph Node running while updating the subgraph

    # Check if Graph Node is running
    if ! docker ps 2>/dev/null | grep -q "graph-node-graph-node"; then
        echo "  Graph Node not running, performing full start..."
        graph_node_start
        return $?
    fi

    # Graph Node is running, just redeploy subgraph
    if [[ "$NETWORK" == "localhost" || "$NETWORK" == "local" || "$NETWORK" == "baseSepolia" ]]; then
        echo "  Graph Node is running, redeploying subgraph..."
        graph_node_deploy_subgraph "true"  # Force redeploy
        return $?
    fi

    return 0
}

# Get Graph Node info for status display
graph_node_info() {
    # Check if containers are running
    local postgres_status="stopped"
    local ipfs_status="stopped"
    local graph_status="stopped"

    # Check container status (handle SIGPIPE with pipefail)
    if docker ps 2>/dev/null | grep -q "graph-node-postgres" || [[ ${PIPESTATUS[1]} -eq 0 ]]; then
        postgres_status="running"
    fi

    if docker ps 2>/dev/null | grep -q "graph-node-ipfs" || [[ ${PIPESTATUS[1]} -eq 0 ]]; then
        ipfs_status="running"
    fi

    if docker ps 2>/dev/null | grep -q "graph-node-graph-node" || [[ ${PIPESTATUS[1]} -eq 0 ]]; then
        graph_status="running"
    fi

    # Check for fork block
    local fork_info=""
    local fork_block_file="$ROOT_DIR/apps/data-api/.fork-block"
    if [[ -f "$fork_block_file" ]]; then
        local fork_block=$(cat "$fork_block_file")
        fork_info="Fork: $fork_block | "
    fi

    echo "    ${fork_info}Containers: postgres($postgres_status) ipfs($ipfs_status) graph($graph_status)"

    # Check if subgraph is deployed and get current block
    if [[ "$graph_status" == "running" ]]; then
        local subgraph_url="http://localhost:$GRAPH_HTTP_PORT/subgraphs/name/ets-local"
        local response=$(curl -s "$subgraph_url" -X POST -H "Content-Type: application/json" \
            -d '{"query":"{_meta{block{number}}}"}' 2>/dev/null)

        if echo "$response" | grep -q "block"; then
            # Try to extract the block number
            local current_block=$(echo "$response" | grep -o '"number":[0-9]*' | cut -d: -f2 | head -1)
            if [[ -n "$current_block" ]]; then
                echo "    Subgraph: synced to block $current_block"
            else
                echo "    Subgraph: deployed and syncing"
            fi
        fi
        echo -e "    GraphQL: ${LAVENDER}http://localhost:$GRAPH_HTTP_PORT/subgraphs/name/ets-local${NC}"
    fi
}
