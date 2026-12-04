#!/usr/bin/env bash
# Channel API Service Module
#
# Manages the apps/channel-api Fastify HTTP service in the local dev stack.
# Depends on the shared ets_core Postgres (port 5435), an infra container
# defined in infrastructure/docker-compose.yml. channel_api_start() ensures it
# is up via ensure_ets_core_postgres() before waiting on it, so channel-api can
# start (or be restarted) on its own after a reboot.

CHANNEL_API_DIR="$ROOT_DIR/apps/channel-api"
CHANNEL_API_LOG_FILE="$LOGS_DIR/channel-api.log"
CHANNEL_API_PORT="${CHANNEL_API_PORT:-3001}"
CHANNEL_API_HEALTH_URL="http://localhost:${CHANNEL_API_PORT}/healthz"

channel_api_prepare_fork_env() {
    if [[ "${BLOCKCHAIN_MODE:-}" != "anvil" ]]; then
        return 0
    fi

    export CHANNEL_API_RPC_URL="${CHANNEL_API_RPC_URL:-${RPC_URL:-http://localhost:8545}}"

    if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
        export NETWORK="${NETWORK:-baseSepolia}"
        export CHANNEL_API_ENV="${CHANNEL_API_ENV:-baseSepolia}"
    fi

    local fork_block_file="$ROOT_DIR/apps/data-api/.fork-block"
    if [[ -f "$fork_block_file" && -z "${CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK:-}" ]]; then
        export CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK
        CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK="$(tr -d '[:space:]' < "$fork_block_file")"
    fi
}

# Wait for the configured Channel API Postgres to accept connections.
# Parses CHANNEL_API_POSTGRES_URL (postgresql://user:pass@host:port/db) so
# credentials never need to appear in this script. Falls back to nothing —
# operators must set the URL (either via .env or stack-manager environment).
channel_api_wait_for_postgres() {
    local url="${CHANNEL_API_POSTGRES_URL:-}"
    if [[ -z "$url" ]]; then
        echo -e "${RED}  CHANNEL_API_POSTGRES_URL is not set${NC}"
        return 1
    fi

    local max_attempts=30
    local attempt=0
    while [[ $attempt -lt $max_attempts ]]; do
        # psql accepts a libpq URL directly; no need to split it locally
        if psql "$url" -c "SELECT 1" > /dev/null 2>&1; then
            return 0
        fi
        sleep 1
        attempt=$((attempt + 1))
    done
    return 1
}

# Apply drizzle migrations (safe; drizzle-kit migrate is idempotent via
# channel_api.__drizzle_migrations tracking table).
channel_api_run_migrations() {
    echo "  Applying Channel API migrations..."
    cd "$CHANNEL_API_DIR" || return 1
    if pnpm db:migrate > /tmp/channel-api-migrate.log 2>&1; then
        echo "  Channel API migrations up to date"
    else
        echo -e "${RED}  Channel API migrations failed (see /tmp/channel-api-migrate.log)${NC}"
        cd - > /dev/null
        return 1
    fi
    cd - > /dev/null
    return 0
}

# Start Channel API
channel_api_start() {
    if ! should_start_service "channel-api"; then
        echo "  Skipping Channel API (not needed for profile)"
        return 0
    fi

    echo "  Starting Channel API..."

    if [[ ! -d "$CHANNEL_API_DIR" ]]; then
        echo -e "${RED}  Error: Channel API directory not found: $CHANNEL_API_DIR${NC}"
        return 1
    fi

    # Fast-fail if a stale process is already on the port
    if curl -s --max-time 2 "$CHANNEL_API_HEALTH_URL" > /dev/null 2>&1; then
        echo -e "${YELLOW}  Channel API already responding on port $CHANNEL_API_PORT — skipping start${NC}"
        return 0
    fi

    # Required for the service to do anything meaningful (otherwise startz
    # but routes are gated). Skip cleanly if disabled — useful for
    # postgres-only profiles.
    if [[ "${CHANNEL_API_ENABLED:-false}" != "true" ]]; then
        echo -e "${YELLOW}  CHANNEL_API_ENABLED=false — Channel API will start but write routes will be gated${NC}"
    fi

    channel_api_prepare_fork_env

    # Ensure the shared ETS Core Postgres (5435) is up — it's an infra container
    # not in AVAILABLE_SERVICES, so a `restart channel-api` after a reboot would
    # otherwise fail its health check waiting on a Postgres nothing started.
    if ! ensure_ets_core_postgres; then
        echo -e "${RED}  Channel API: ETS Core Postgres could not be brought up${NC}"
        return 1
    fi

    # Wait for the shared Postgres before applying migrations
    if ! channel_api_wait_for_postgres; then
        echo -e "${RED}  Channel API: Postgres at localhost:5435 not reachable after 30s${NC}"
        return 1
    fi

    # Apply migrations idempotently
    if ! channel_api_run_migrations; then
        return 1
    fi

    cd "$CHANNEL_API_DIR" || return 1

    # Build channel-api-types (peer workspace dep) — `pnpm dev` doesn't do this
    if [[ ! -d "../../packages/channel-api-types/dist" ]]; then
        echo "  Building @ethereum-tag-service/channel-api-types..."
        if ! pnpm --filter @ethereum-tag-service/channel-api-types build >> "$CHANNEL_API_LOG_FILE" 2>&1; then
            echo -e "${RED}  Channel API: failed to build @ethereum-tag-service/channel-api-types${NC}"
            echo -e "${YELLOW}  Check logs: $CHANNEL_API_LOG_FILE${NC}"
            cd - > /dev/null
            return 1
        fi
    fi

    echo "  Starting Channel API server on port $CHANNEL_API_PORT..."
    if command -v setsid > /dev/null 2>&1; then
        nohup setsid node --import tsx src/index.ts > "$CHANNEL_API_LOG_FILE" 2>&1 < /dev/null &
    else
        nohup node --import tsx src/index.ts > "$CHANNEL_API_LOG_FILE" 2>&1 < /dev/null &
    fi
    local pid=$!

    save_service_pid "channel-api" "$pid"

    cd - > /dev/null

    # Wait for /healthz to respond
    local max_attempts=30
    local attempt=0
    while [[ $attempt -lt $max_attempts ]]; do
        if curl -s --max-time 2 "$CHANNEL_API_HEALTH_URL" > /dev/null 2>&1; then
            echo "  Channel API started (pid: $pid)"
            return 0
        fi
        sleep 1
        attempt=$((attempt + 1))
    done

    echo -e "${RED}  Channel API did not become healthy within 30s${NC}"
    echo -e "${YELLOW}  Check logs: $CHANNEL_API_LOG_FILE${NC}"
    return 1
}

# Stop Channel API
channel_api_stop() {
    echo "  Stopping Channel API..."

    stop_service_by_pid "channel-api"

    # Kill any stray dev processes (pnpm dev | tsx | node forks)
    pkill -f "channel-api.*dev" 2>/dev/null || true
    pkill -f "channel-api/src/index" 2>/dev/null || true

    return 0
}

# Channel API info for status display
channel_api_info() {
    local port_info="Port: $CHANNEL_API_PORT"
    local health_info=""

    if curl -s --max-time 2 "$CHANNEL_API_HEALTH_URL" > /dev/null 2>&1; then
        health_info="Health: ok"
    else
        health_info="Health: unreachable"
    fi

    local enabled_info=""
    if [[ "${CHANNEL_API_ENABLED:-false}" == "true" ]]; then
        enabled_info="Enabled: true"
    else
        enabled_info="Enabled: false (writes gated)"
    fi

    echo "    $port_info | $health_info | $enabled_info"
    echo -e "    HTTP: ${LAVENDER}http://localhost:$CHANNEL_API_PORT${NC}"
}
