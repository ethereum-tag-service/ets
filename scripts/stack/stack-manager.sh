#!/usr/bin/env bash
# Stack Manager - Clean, modular development stack management
# No dependencies on legacy scripts - completely self-contained

set -euo pipefail

# Colors for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
LAVENDER='\033[38;5;183m'
NC='\033[0m' # No Color

# Base paths
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/../.." && pwd)"
STACK_DIR="$SCRIPT_DIR"
STACK_STATE_DIR="$ROOT_DIR/.stack"
PIDS_DIR="$STACK_STATE_DIR/pids"
STATE_DIR="$STACK_STATE_DIR/state"
LOGS_DIR="$STACK_STATE_DIR/logs"

# Available services (order matters: anvil first, then graph-node before services that query it)
AVAILABLE_SERVICES=("anvil" "graph-node" "channel-api")

# Source library functions
source "$STACK_DIR/lib/pid-manager.sh"
source "$STACK_DIR/lib/state-manager.sh"
source "$STACK_DIR/lib/config-loader.sh"
source "$STACK_DIR/lib/health-checker.sh"
source "$STACK_DIR/lib/log-manager.sh"
source "$STACK_DIR/lib/fresh-guard.sh"
source "$STACK_DIR/lib/cloud-deployer.sh"
source "$STACK_DIR/lib/infra-postgres.sh"

# Help text
show_help() {
    cat << EOF
ETS Stack Manager - Modern, modular development stack

Usage: $(basename "$0") COMMAND [SERVICE] [OPTIONS]

Commands:
    start   [service|all] [--profile <name>] [--fresh]  Start service(s)
    stop    [service|all]                      Stop service(s)
    restart [service|all]                      Restart service(s)
    status  [service|all]                      Show service status
    logs    [service|all] [OPTIONS]              Show service logs
                --follow                         Tail logs continuously
                --terminal                       Open in new terminal
                --truncate                       Truncate logs to configured limits
                --sizes                          Show log file sizes
    seed    [count]                             Generate test data (default: 4 records)

    seed-trades [count]                         Execute trades on minted TAG coins (default: 10)
                                                Use STACK_PROFILE env var for network selection
    wallets [environment]                       Show system wallet balances (staging|local)
    clean                                       Remove all state/volumes
    healthcheck                                 Run local stack health check
    smoke                                       Run Path A fresh-stack smoke verification
    help                                        Show this help

Cloud Commands:
    cloud-deploy [environment] [OPTIONS]        Deploy to cloud (staging|production)
                --only <service>                Deploy only specific service
                --fresh                         Delete existing artifacts, deploy fresh
                --start-block <time>            Subgraph start block offset
                                                 10m, 1h, 6h, 1d, 1w = time ago
                                                 fresh = current block
                                                 full = from deployment (default)
    cloud-status [environment]                  Show cloud stack status

Services:
    anvil               Anvil fork of Base Sepolia
    graph-node          Graph Node with PostgreSQL
    channel-api         Channel API Fastify HTTP service
    all                 All services

Profiles (--profile flag or STACK_PROFILE env var):
    dev-full           Anvil fork of Base Sepolia, all services local
    dev-quick          Anvil fork only (no graph-node) - quick iteration
    testnet-local      Live Base Sepolia, local Graph Node
    testnet-cloud      Live Base Sepolia, cloud services
    mainnet            Live Base Mainnet, cloud services

Environment Variables:
    GRAPH_VERBOSE=1    Show detailed Graph Node output (default: concise)

STACK_PROFILE for seed commands (env var only):
    local              Anvil fork with local Graph Node (default)
    staging-local      Live Base Sepolia with local Graph Node
    staging-cloud      Live Base Sepolia with Graph Studio
    production         Base Mainnet with Graph Studio

Cloud Services:
    contracts           Smart contracts (Ignition)
    subgraph            The Graph subgraph
    explorer            Vercel-hosted Explorer

Examples:
    $(basename "$0") start all --profile dev-full
    $(basename "$0") start all --profile dev-full --fresh  # Reset, deploy, fund, and start Path A
    $(basename "$0") restart channel-api
    $(basename "$0") status
    $(basename "$0") logs graph-node --follow
    $(basename "$0") logs all --follow          # Unified log view
    $(basename "$0") logs --terminal           # Open in new terminal
    $(basename "$0") seed                       # Generate 4 tagging records
    $(basename "$0") seed 10                    # Generate 10 tagging records
    $(basename "$0") healthcheck               # Verify stack readiness
    $(basename "$0") smoke                     # Verify fresh Path A stack end-to-end
    STACK_PROFILE=staging-cloud $(basename "$0") seed-trades 10  # Trade on live Base Sepolia

Cloud Examples:
    $(basename "$0") cloud-deploy staging                              # Full staging deploy
    $(basename "$0") cloud-deploy staging --only contracts --fresh     # Fresh contract deployment
    $(basename "$0") cloud-deploy staging --only subgraph              # Deploy just subgraph
    $(basename "$0") cloud-deploy staging --only subgraph --start-block 1h   # Start 1 hour ago
    $(basename "$0") cloud-deploy staging --only subgraph --start-block fresh # Start at current block
    $(basename "$0") cloud-status staging                              # Check cloud status

EOF
}

# Initialize directories
init_directories() {
    mkdir -p "$PIDS_DIR" "$STATE_DIR" "$LOGS_DIR"
    mkdir -p "$STATE_DIR"/{anvil,graph-node}
}

# Load service module
load_service() {
    local service=$1
    local service_script="$STACK_DIR/services/${service}.sh"

    if [[ ! -f "$service_script" ]]; then
        echo -e "${RED}Error: Service module not found: $service_script${NC}"
        return 1
    fi

    source "$service_script"
}

# Start service(s)
start_services() {
    local target=${1:-all}
    shift || true

    # Parse remaining options
    local profile=""
    local fresh="false"
    while [[ $# -gt 0 ]]; do
        case $1 in
            --profile)
                if [[ $# -lt 2 ]]; then
                    echo -e "${RED}Missing value for --profile${NC}"
                    exit 1
                fi
                profile=$2
                shift 2
                ;;
            --fresh)
                fresh="true"
                shift
                ;;
            *)
                echo -e "${RED}Unknown option: $1${NC}"
                exit 1
                ;;
        esac
    done

    if [[ "$fresh" == "true" ]]; then
        start_fresh_stack "$target" "$profile"
        return $?
    fi

    # If no profile specified, try to use the last saved profile
    if [[ -z "$profile" && -f "$STATE_DIR/.last-profile" ]]; then
        profile=$(cat "$STATE_DIR/.last-profile")
        echo -e "${YELLOW}Using saved profile: $profile${NC}"
    fi

    echo -e "${BLUE}Starting services: $target${NC}"

    # Load profile if we have one (either specified or saved)
    if [[ -n "$profile" ]]; then
        load_profile "$profile"
        # Save the profile for future use
        echo "$profile" > "$STATE_DIR/.last-profile"
    else
        # No profile and no saved profile - show warning for 'all' target
        if [[ "$target" == "all" ]]; then
            echo -e "${YELLOW}No profile specified. Using default settings.${NC}"
            echo -e "${YELLOW}Consider using --profile for consistent configuration:${NC}"
            echo "  --profile dev-full      Anvil fork + all local services (recommended)"
            echo "  --profile dev-quick     Anvil fork only (no graph-node)"
            echo "  --profile testnet-local Live Base Sepolia + local services"
        fi
    fi

    if [[ "$target" == "all" ]]; then
        for service in "${AVAILABLE_SERVICES[@]}"; do
            start_service "$service"
        done
    else
        start_service "$target"
    fi
}

start_fresh_stack() {
    local target=$1
    local profile=$2

    if [[ "$target" != "all" ]]; then
        echo -e "${RED}--fresh is only supported with: start all --profile dev-full --fresh${NC}"
        return 1
    fi
    if [[ -z "$profile" ]]; then
        echo -e "${RED}--fresh requires an explicit profile: --profile dev-full${NC}"
        return 1
    fi
    if [[ "$profile" != "dev-full" ]]; then
        echo -e "${RED}--fresh currently supports only --profile dev-full${NC}"
        return 1
    fi

    echo -e "${BLUE}Starting fresh Path A stack: $target ($profile)${NC}"
    load_profile "$profile"
    export STACK_FRESH=1
    export RPC_URL="http://127.0.0.1:8545"
    export CHAIN_ID="84532"

    fresh_assert_profile_config "$RPC_URL" "stack-manager --fresh preflight" || return 1

    if [[ "${STACK_FRESH_DRY_RUN:-0}" == "1" ]]; then
        echo "Fresh dry run: validated start all --profile dev-full --fresh"
        fresh_print_cleanup_plan
        fresh_print_startup_plan
        return 0
    fi

    fresh_print_context "$RPC_URL"

    fresh_clean_local_state
    echo "$profile" > "$STATE_DIR/.last-profile"

    fresh_run_inline_step "Start fresh Anvil fork" "$LOGS_DIR/anvil.log" start_service "anvil"
    fresh_assert_anvil_rpc "$RPC_URL" "${ANVIL_TARGET:-baseSepolia}" "stack-manager --fresh Anvil" || return 1
    fresh_export_channel_api_log_floor
    fresh_print_context "$RPC_URL"

    fresh_run_step "Deploy fresh fork contracts" "$LOGS_DIR/contracts-deploy.log" \
        bash -lc "cd '$ROOT_DIR' && fresh_use_node22 && pnpm --filter @ethereum-tag-service/contracts deploy:fork:baseSepolia"

    fresh_run_step "Fund local operators" "$LOGS_DIR/local-operator-funding.log" \
        bash -lc "cd '$ROOT_DIR/packages/contracts' && pnpm exec tsx scripts/deployment/fund-local-operators.ts --rpc '$RPC_URL' --chain-id 84532"

    fresh_run_inline_step "Start graph-node" "$LOGS_DIR/graph-node.log" start_service "graph-node"
    fresh_run_inline_step "Start Channel API" "$LOGS_DIR/channel-api.log" start_service "channel-api"

    run_fresh_smoke_hook

    echo -e "${GREEN}✓ Fresh Path A stack startup complete${NC}"
}

fresh_print_cleanup_plan() {
    cat << EOF
  Fresh cleanup targets:
    State directory: $STACK_STATE_DIR
    Fork block marker: $ROOT_DIR/apps/data-api/.fork-block
    Docker volumes: ets-core-postgres-data, ets-anvil-state
    Docker compose stacks:
      $ROOT_DIR/infrastructure/anvil/docker-compose.yml
      $ROOT_DIR/apps/data-api/graph-node/docker-compose.yml
EOF
}

fresh_print_startup_plan() {
    cat << EOF
  Fresh startup steps:
    1. Start local Anvil fork at http://127.0.0.1:8545
    2. Deploy fresh fork contracts and rebuild package exports
    3. Fund local deployer, platform, and CLI accounts
    4. Start graph-node and Channel API
    5. Run Path A smoke verification
EOF
}

fresh_use_node22() {
    if command -v fnm > /dev/null 2>&1; then
        eval "$(fnm env --use-on-cd)"
        fnm use 22 > /dev/null
    elif [[ -s "$HOME/.nvm/nvm.sh" ]]; then
        # shellcheck source=/dev/null
        source "$HOME/.nvm/nvm.sh"
        nvm use 22 > /dev/null
    fi

    local node_major
    node_major=$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo "0")
    if [[ "$node_major" -lt 22 ]]; then
        echo "Node 22 is required for Hardhat 3 fork deployments; got $(node -v 2>/dev/null || echo missing)." >&2
        return 1
    fi
}
export -f fresh_use_node22

fresh_export_channel_api_log_floor() {
    local fork_block_file="$ROOT_DIR/apps/data-api/.fork-block"
    if [[ -f "$fork_block_file" ]]; then
        export CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK
        CHANNEL_API_CAPABILITIES_LOG_FROM_BLOCK="$(tr -d '[:space:]' < "$fork_block_file")"
    fi
}
export -f fresh_export_channel_api_log_floor

fresh_clean_local_state() {
    echo -e "${YELLOW}Fresh reset: stopping local services and removing Path A local state...${NC}"
    fresh_print_cleanup_plan

    stop_services "all"

    local evidence_backup=""
    if [[ -d "$STACK_STATE_DIR/evidence" ]]; then
        evidence_backup=$(mktemp -d)
        mv "$STACK_STATE_DIR/evidence" "$evidence_backup/evidence"
    fi

    rm -rf "$STACK_STATE_DIR"
    init_directories
    if [[ -n "$evidence_backup" && -d "$evidence_backup/evidence" ]]; then
        rm -rf "$STACK_STATE_DIR/evidence"
        mv "$evidence_backup/evidence" "$STACK_STATE_DIR/evidence"
        rmdir "$evidence_backup" 2>/dev/null || true
    fi
    rm -f "$ROOT_DIR/apps/data-api/.fork-block"

    docker volume rm ets-core-postgres-data 2>/dev/null || true

    docker compose -f "$ROOT_DIR/infrastructure/anvil/docker-compose.yml" down -v 2>/dev/null || true
    docker volume rm ets-anvil-state 2>/dev/null || true

    if [[ -f "$ROOT_DIR/apps/data-api/graph-node/docker-compose.yml" ]]; then
        docker compose -f "$ROOT_DIR/apps/data-api/graph-node/docker-compose.yml" down -v > /dev/null 2>&1 || true
    fi

    echo -e "${GREEN}✓ Fresh local state reset complete${NC}"
}

run_fresh_smoke_hook() {
    local smoke_script="$STACK_DIR/smoke-test.sh"
    local smoke_log="$LOGS_DIR/smoke.log"

    if [[ -x "$smoke_script" ]]; then
        : > "$smoke_log"
        fresh_run_step "Run fresh stack smoke verification" "$smoke_log" "$smoke_script"
        return $?
    fi
    if [[ -f "$smoke_script" ]]; then
        : > "$smoke_log"
        fresh_run_step "Run fresh stack smoke verification" "$smoke_log" bash "$smoke_script"
        return $?
    fi

    echo -e "${YELLOW}Smoke verification hook not installed yet; ets-12qq.5 will provide scripts/stack/smoke-test.sh${NC}"
}

run_smoke_verification() {
    local profile="${STACK_PROFILE:-}"

    if [[ -z "$profile" && -f "$STATE_DIR/.last-profile" ]]; then
        profile=$(cat "$STATE_DIR/.last-profile")
    fi
    if [[ -z "$profile" ]]; then
        profile="dev-full"
    fi

    load_profile "$profile"
    export STACK_FRESH="${STACK_FRESH:-1}"
    export RPC_URL="http://127.0.0.1:8545"
    export RPC_URL_ANVIL_FORK="$RPC_URL"
    export CHAIN_ID="84532"

    if [[ "$profile" != "dev-full" ]]; then
        echo -e "${RED}Smoke verification currently supports only the dev-full Path A profile, got: $profile${NC}"
        return 1
    fi

    run_fresh_smoke_hook
}

# Start individual service
start_service() {
    local service=$1

    echo -e "${YELLOW}Starting $service...${NC}"

    # Load service module first (needed for should_start_service check)
    load_service "$service"

    # Check if service should start based on profile
    if ! should_start_service "$service"; then
        echo -e "${YELLOW}  Skipping $service (not needed for profile)${NC}"
        return 0
    fi

    # Check if already running
    if is_service_running "$service"; then
        echo -e "${YELLOW}$service is already running${NC}"
        return 0
    fi

    # Call the service's start function. Check the result explicitly instead of
    # relying on errexit: fresh_run_inline_step runs this inside `if`, where
    # `set -e` is disabled for the whole call tree and a failed start would
    # otherwise fall through to the health check.
    #
    # The check itself also disables `set -e` inside the start function, on
    # every path. Start functions must therefore report failure with an explicit
    # `return 1`: an unchecked command that fails inside one is ignored.
    if ! "${service//-/_}_start"; then
        echo -e "${RED}✗ $service failed to start${NC}"
        echo -e "${YELLOW}  Check logs: $LOGS_DIR/${service}.log${NC}"
        return 1
    fi

    # Wait for health check
    if wait_for_health "$service"; then
        echo -e "${GREEN}✓ $service started successfully${NC}"
    else
        echo -e "${RED}✗ $service failed to start (health check failed)${NC}"
        echo -e "${YELLOW}  Check logs: $LOGS_DIR/${service}.log${NC}"
        return 1
    fi
}

# Stop service(s)
stop_services() {
    local target=${1:-all}

    echo -e "${BLUE}Stopping services: $target${NC}"

    if [[ "$target" == "all" ]]; then
        # Stop in reverse order
        for (( i=${#AVAILABLE_SERVICES[@]}-1; i>=0; i-- )); do
            stop_service "${AVAILABLE_SERVICES[$i]}"
        done
    else
        stop_service "$target"
    fi
}

# Stop individual service
stop_service() {
    local service=$1

    echo -e "${YELLOW}Stopping $service...${NC}"

    if ! is_service_running "$service"; then
        echo -e "${YELLOW}$service is not running${NC}"
        return 0
    fi

    # Load service module
    load_service "$service"

    # Call the service's stop function
    "${service//-/_}_stop"

    echo -e "${GREEN}✓ $service stopped${NC}"
}

# Restart service(s)
restart_services() {
    local target=${1:-all}

    echo -e "${BLUE}Restarting services: $target${NC}"

    # Load saved profile if exists (important for environment variables like ANVIL_TARGET)
    if [[ -f "$STATE_DIR/.last-profile" ]]; then
        local saved_profile=$(cat "$STATE_DIR/.last-profile")
        echo -e "${YELLOW}Loading saved profile: $saved_profile${NC}"
        load_profile "$saved_profile"
    fi

    if [[ "$target" == "all" ]]; then
        for service in "${AVAILABLE_SERVICES[@]}"; do
            restart_service "$service"
        done
    else
        restart_service "$target"
    fi
}

# Restart individual service
restart_service() {
    local service=$1

    echo -e "${YELLOW}Restarting $service...${NC}"

    # Save state before stopping
    save_service_state "$service"

    # Stop the service
    stop_service "$service"

    # Truncate logs on restart to prevent unbounded growth
    local log_file="$LOGS_DIR/${service}.log"
    if [[ -f "$log_file" ]]; then
        local max_lines
        max_lines=$(get_log_limit "$service")
        truncate_log "$log_file" "$max_lines"
    fi

    # Wait a moment
    sleep 2

    # Restore state and start
    restore_service_state "$service"
    start_service "$service"

    echo -e "${GREEN}✓ $service restarted${NC}"
}

# Show status
show_status() {
    local target=${1:-all}

    echo -e "${BLUE}Service Status:${NC}"

    # Show current/saved profile if exists
    if [[ -f "$STATE_DIR/.last-profile" ]]; then
        local saved_profile=$(cat "$STATE_DIR/.last-profile")
        # Load the profile to get environment variables (suppress output)
        load_profile "$saved_profile" >/dev/null 2>&1 || true
        echo -e "Profile: ${GREEN}$saved_profile${NC}"
        # Show environment details
        local env_info=""
        [[ -n "${ANVIL_TARGET:-}" ]] && env_info="Fork: ${ANVIL_TARGET}"
        [[ -n "${BLOCKCHAIN_MODE:-}" && "${BLOCKCHAIN_MODE}" != "anvil" ]] && env_info="Network: ${BLOCKCHAIN_MODE}"
        [[ -n "$env_info" ]] && echo -e "Environment: ${GREEN}$env_info${NC}"
    else
        echo -e "Profile: ${YELLOW}none (using defaults)${NC}"
    fi

    echo "─────────────────────────────────────"

    if [[ "$target" == "all" ]]; then
        for service in "${AVAILABLE_SERVICES[@]}"; do
            show_service_status "$service"
        done
    else
        show_service_status "$target"
    fi
}

# Show individual service status
show_service_status() {
    local service=$1
    local pid=$(get_service_pid "$service")

    printf "%-20s " "$service:"

    if is_service_running "$service"; then
        echo -e "${GREEN}● running${NC} (pid: $pid)"

        # Show additional info if available
        load_service "$service"
        if type -t "${service//-/_}_info" &>/dev/null; then
            "${service//-/_}_info"
        fi
    else
        echo -e "${RED}○ stopped${NC}"
    fi
}

# Show logs
show_logs() {
    local service=${1:-all}
    local option=${2:-}

    # Handle --terminal option to open unified log viewer
    if [[ "$option" == "--terminal" ]] || [[ "$service" == "--terminal" ]]; then
        open_log_terminal
        return
    fi

    # Handle --truncate option
    if [[ "$option" == "--truncate" ]] || [[ "$service" == "--truncate" ]]; then
        echo -e "${BLUE}Truncating logs...${NC}"
        truncate_all_logs "$LOGS_DIR"
        return
    fi

    # Handle --sizes option
    if [[ "$option" == "--sizes" ]] || [[ "$service" == "--sizes" ]]; then
        show_log_sizes "$LOGS_DIR"
        return
    fi

    # Handle 'all' service - show unified logs inline
    if [[ "$service" == "all" ]]; then
        if [[ "$option" == "--follow" ]]; then
            # Run the unified log viewer inline
            bash "$STACK_DIR/lib/view-logs.sh"
        else
            # Show last 50 lines from each service
            echo -e "${BLUE}Recent logs from all services:${NC}"
            echo "─────────────────────────────────────"

            for svc in "${AVAILABLE_SERVICES[@]}"; do
                local log_file="$LOGS_DIR/${svc}.log"
                if [[ -f "$log_file" ]]; then
                    echo -e "${YELLOW}[$svc]${NC}"
                    tail -n 20 "$log_file" | sed 's/^/  /'
                    echo
                fi
            done
        fi
        return
    fi

    # Handle individual service logs
    local log_file="$LOGS_DIR/${service}.log"

    if [[ ! -f "$log_file" ]]; then
        echo -e "${YELLOW}No logs found for $service${NC}"
        return 1
    fi

    if [[ "$option" == "--follow" ]]; then
        tail -f "$log_file"
    else
        tail -n 50 "$log_file"
    fi
}

# Open log viewer in new terminal
open_log_terminal() {
    local viewer_script="$STACK_DIR/lib/view-logs.sh"

    if [[ ! -f "$viewer_script" ]]; then
        echo -e "${RED}Error: Log viewer script not found${NC}"
        return 1
    fi

    echo -e "${BLUE}Opening log viewer in new terminal...${NC}"

    # Detect terminal and OS
    if [[ "$OSTYPE" == "darwin"* ]]; then
        # macOS
        if [[ -n "${ITERM_SESSION_ID:-}" ]]; then
            # iTerm2
            osascript -e "
                tell application \"iTerm\"
                    tell current window
                        create tab with default profile
                        tell current session
                            write text \"bash $viewer_script\"
                        end tell
                    end tell
                end tell
            " 2>/dev/null
        else
            # Terminal.app
            osascript -e "
                tell application \"Terminal\"
                    do script \"bash $viewer_script\"
                    activate
                end tell
            " 2>/dev/null
        fi
    elif [[ "$OSTYPE" == "linux-gnu"* ]]; then
        # Linux
        if command -v gnome-terminal &> /dev/null; then
            gnome-terminal -- bash -c "bash $viewer_script; exec bash"
        elif command -v xterm &> /dev/null; then
            xterm -e "bash $viewer_script" &
        else
            echo -e "${YELLOW}Could not detect terminal emulator. Run manually:${NC}"
            echo "  bash $viewer_script"
        fi
    else
        echo -e "${YELLOW}Unsupported OS. Run manually:${NC}"
        echo "  bash $viewer_script"
    fi
}

# Run seed data generation
# Usage: run_seed [count]
run_seed() {
    local count="${1:-}"

    # Load environment from .env if PK vars not already set
    if [[ -z "${ETS_DEPLOYER_KEY:-}" ]]; then
        if [[ -f "$ROOT_DIR/.env" ]]; then
            set -a
            source "$ROOT_DIR/.env"
            set +a
        fi
    fi

    # Load seed-data module
    source "$STACK_DIR/services/seed-data.sh"

    # Run the seed function with optional count
    seed_data "$count"
}

# Run seed trades
# Usage: run_seed_trades [count]
run_seed_trades() {
    local count="${1:-10}"

    # Load environment from .env if PK vars not already set
    if [[ -z "${ETS_DEPLOYER_KEY:-}" ]]; then
        if [[ -f "$ROOT_DIR/.env" ]]; then
            set -a
            source "$ROOT_DIR/.env"
            set +a
        fi
    fi

    # Load seed-data module
    source "$STACK_DIR/services/seed-data.sh"

    # Run the seed trades function with count
    seed_trades "$count"
}

# Show system wallet balances
# Usage: show_wallets [environment]
# Override URLs with EXPLORER_STAGING_URL or EXPLORER_LOCAL_URL env vars
show_wallets() {
    local env="${1:-staging}"
    local api_url

    case "$env" in
        staging)
            # Preview URL until explorer.ets.xyz is configured
            api_url="${EXPLORER_STAGING_URL:-https://explorer-six-pearl.vercel.app}/api/internal/wallets"
            ;;
        local)
            api_url="${EXPLORER_LOCAL_URL:-http://localhost:3001}/api/internal/wallets"
            ;;
        *)
            echo -e "${RED}Unknown environment: $env${NC}"
            echo "Usage: $(basename "$0") wallets [staging|local]"
            return 1
            ;;
    esac

    echo -e "${BLUE}System Wallet Balances ($env)${NC}"
    echo "─────────────────────────────────────"

    # Fetch wallet data
    local response
    response=$(curl -s "$api_url" 2>/dev/null)

    # Check for errors
    if [[ -z "$response" ]]; then
        echo -e "${RED}Failed to fetch wallet data from $api_url${NC}"
        if [[ "$env" == "local" ]]; then
            echo -e "${YELLOW}Make sure the explorer is running: pnpm dev (in apps/explorer)${NC}"
        fi
        return 1
    fi

    if [[ "$response" == *"<!doctype"* ]] || [[ "$response" == *"error"* && "$response" != *"wallets"* ]]; then
        echo -e "${RED}API error or invalid response${NC}"
        return 1
    fi

    # Parse JSON and display formatted output
    if command -v jq &> /dev/null; then
        echo "$response" | jq -r '
            .wallets[] |
            "\(.label) (\(.role)): \(.balanceEth) ETH  \(.address[0:6])...\(.address[-4:])" +
            if .isLow then " ⚠️ LOW" else "" end
        '
    else
        # Fallback: just show raw JSON
        echo "$response"
    fi

    echo "─────────────────────────────────────"
    echo -e "${YELLOW}Tip: Fund low wallets on Base Sepolia faucet${NC}"
}

# Clean all state
clean_state() {
    echo -e "${YELLOW}⚠️  This will remove all stack state and volumes${NC}"
    read -p "Are you sure? (y/N): " -n 1 -r
    echo

    if [[ ! $REPLY =~ ^[Yy]$ ]]; then
        echo "Cancelled"
        return 0
    fi

    # Stop all services first
    stop_services "all"

    # Remove state directory (includes saved profile)
    echo -e "${YELLOW}Removing state directory...${NC}"
    rm -rf "$STACK_STATE_DIR"

    # Remove database Docker volumes to flush job queue state
    echo -e "${YELLOW}Removing database Docker volumes...${NC}"
    docker volume rm ets-core-postgres-data 2>/dev/null || true

    # Remove stale Anvil containers and any legacy persisted state volume
    echo -e "${YELLOW}Removing Anvil Docker containers and legacy state...${NC}"
    docker compose -f "$ROOT_DIR/infrastructure/anvil/docker-compose.yml" down -v 2>/dev/null || true
    docker volume rm ets-anvil-state 2>/dev/null || true

    echo -e "${GREEN}✓ Stack state cleaned (including database volumes and legacy Anvil state)${NC}"
    echo -e "${YELLOW}Note: Saved profile has been cleared${NC}"
}

# Main command handler
main() {
    # Initialize directories
    init_directories

    # Parse command
    local command=${1:-}
    shift || true

    case "$command" in
        start)
            start_services "$@"
            ;;
        stop)
            stop_services "$@"
            ;;
        restart)
            restart_services "$@"
            ;;
        status)
            show_status "$@"
            ;;
        logs)
            show_logs "$@"
            ;;
        seed)
            run_seed "$@"
            ;;
        seed-trades)
            run_seed_trades "${1:-}"
            ;;
        wallets)
            show_wallets "${1:-staging}"
            ;;
        clean)
            clean_state
            ;;
        healthcheck)
            # Run in subshell to isolate from set -euo pipefail
            # Health checks expect some commands to fail (e.g., service not running)
            ( "$STACK_DIR/services/healthcheck.sh" )
            ;;
        smoke)
            run_smoke_verification
            ;;
        cloud-deploy)
            cloud_deploy_services "$@"
            ;;
        cloud-status)
            cloud_status "$@"
            ;;
        help|--help|-h|"")
            show_help
            ;;
        *)
            echo -e "${RED}Unknown command: $command${NC}"
            show_help
            exit 1
            ;;
    esac
}

# Run main function
main "$@"
