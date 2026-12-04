#!/usr/bin/env bash
# Cloud Deployer - Orchestrate cloud deployments for ETS stack
# Extends stack-manager.sh with cloud deployment capabilities

# Cloud service deployment order (dependency-aware)
CLOUD_SERVICES=("contracts" "subgraph" "explorer")

# Block time estimates per chain (seconds per block)
# Base Sepolia: ~2 seconds, Base Mainnet: ~2 seconds
BLOCK_TIME_SECONDS=2

# Convert semantic time offset to block count
# Supports: 10m, 1h, 6h, 1d, 3d, 1w, fresh, full, or raw block number
time_to_blocks() {
    local input=$1

    case "$input" in
        fresh)
            # Start from current block (no historical) - must come before *h pattern
            echo "fresh"
            ;;
        full|"")
            # Use original deployment blocks from journal (default)
            echo "full"
            ;;
        *m)
            # Minutes: 10m = 10 * 60 / 2 = 300 blocks
            local minutes=${input%m}
            echo $((minutes * 60 / BLOCK_TIME_SECONDS))
            ;;
        *h)
            # Hours: 1h = 1 * 3600 / 2 = 1800 blocks
            local hours=${input%h}
            echo $((hours * 3600 / BLOCK_TIME_SECONDS))
            ;;
        *d)
            # Days: 1d = 1 * 86400 / 2 = 43200 blocks
            local days=${input%d}
            echo $((days * 86400 / BLOCK_TIME_SECONDS))
            ;;
        *w)
            # Weeks: 1w = 7 * 86400 / 2 = 302400 blocks
            local weeks=${input%w}
            echo $((weeks * 7 * 86400 / BLOCK_TIME_SECONDS))
            ;;
        *)
            # Assume raw block number or offset
            echo "$input"
            ;;
    esac
}

# Load environment from .env
load_cloud_environment() {
    local environment=$1

    if [[ -f "$ROOT_DIR/.env" ]]; then
        set -a
        source "$ROOT_DIR/.env"
        set +a
    fi

    export CLOUD_ENV="$environment"

    case "$environment" in
        staging)
            export CHAIN_ID="84532"  # Base Sepolia
            export NETWORK="baseSepolia"
            export SUBGRAPH_STUDIO_NAME="ets-base-sepolia-staging"
            export VERCEL_ENV="preview"
            ;;
        production)
            export CHAIN_ID="8453"   # Base Mainnet
            export NETWORK="base"
            export SUBGRAPH_STUDIO_NAME="ets-base-production"
            export VERCEL_ENV="production"
            ;;
        *)
            echo -e "${RED}Unknown environment: $environment${NC}"
            echo "Valid environments: staging, production"
            return 1
            ;;
    esac
}

# Deploy all cloud services or specific ones
cloud_deploy_services() {
    local environment=${1:-staging}
    shift || true

    local only_service=""
    local start_block_input=""
    local fresh_deploy="false"

    # Parse options
    while [[ $# -gt 0 ]]; do
        case $1 in
            --only)
                only_service=$2
                shift 2
                ;;
            --start-block)
                start_block_input=$2
                shift 2
                ;;
            --fresh)
                fresh_deploy="true"
                shift
                ;;
            *)
                shift
                ;;
        esac
    done

    # Export fresh deploy flag for service scripts
    export FRESH_DEPLOY="$fresh_deploy"

    # Convert semantic time to block offset and export for service scripts
    if [[ -n "$start_block_input" ]]; then
        export START_BLOCK_OFFSET=$(time_to_blocks "$start_block_input")
        echo -e "${YELLOW}Start block: $start_block_input → offset $START_BLOCK_OFFSET blocks${NC}"
    else
        export START_BLOCK_OFFSET="full"
    fi

    if [[ "$fresh_deploy" == "true" ]]; then
        echo -e "${YELLOW}Fresh deploy: Will delete existing deployment artifacts${NC}"
    fi

    echo -e "${BLUE}═══════════════════════════════════════════════════════════${NC}"
    echo -e "${BLUE}  ETS Cloud Stack Deployment - ${environment}${NC}"
    echo -e "${BLUE}═══════════════════════════════════════════════════════════${NC}"
    echo ""

    load_cloud_environment "$environment"

    if [[ -n "$only_service" ]]; then
        echo -e "${YELLOW}Deploying only: $only_service${NC}"
        echo ""
        deploy_cloud_service "$only_service" "$environment"
    else
        echo -e "${YELLOW}Deploying full stack in order:${NC}"
        echo "  1. Contracts → Base Sepolia"
        echo "  2. Subgraph → The Graph Studio"
        echo "  3. Explorer → Vercel"
        echo ""

        for service in "${CLOUD_SERVICES[@]}"; do
            deploy_cloud_service "$service" "$environment"
        done
    fi

    echo ""
    echo -e "${GREEN}═══════════════════════════════════════════════════════════${NC}"
    echo -e "${GREEN}  Cloud deployment complete!${NC}"
    echo -e "${GREEN}═══════════════════════════════════════════════════════════${NC}"
}

# Deploy individual cloud service
deploy_cloud_service() {
    local service=$1
    local environment=$2

    echo -e "${BLUE}───────────────────────────────────────${NC}"
    echo -e "${BLUE}  Deploying: $service${NC}"
    echo -e "${BLUE}───────────────────────────────────────${NC}"

    local service_script="$STACK_DIR/services/cloud-${service}.sh"

    if [[ ! -f "$service_script" ]]; then
        echo -e "${RED}Error: Cloud service script not found: $service_script${NC}"
        return 1
    fi

    source "$service_script"

    # Call the service's deploy function
    if ! "cloud_${service//-/_}_deploy" "$environment"; then
        echo -e "${RED}✗ Failed to deploy $service${NC}"
        return 1
    fi

    echo -e "${GREEN}✓ $service deployed successfully${NC}"
    echo ""
}

# Show cloud stack status
cloud_status() {
    local environment=${1:-staging}

    echo -e "${BLUE}═══════════════════════════════════════════════════════════${NC}"
    echo -e "${BLUE}  ETS Cloud Stack Status - ${environment}${NC}"
    echo -e "${BLUE}═══════════════════════════════════════════════════════════${NC}"
    echo ""

    load_cloud_environment "$environment"

    for service in "${CLOUD_SERVICES[@]}"; do
        local service_script="$STACK_DIR/services/cloud-${service}.sh"

        if [[ -f "$service_script" ]]; then
            source "$service_script"

            # Call the service's status function if it exists
            if type -t "cloud_${service//-/_}_status" &>/dev/null; then
                "cloud_${service//-/_}_status" "$environment"
            else
                printf "%-20s %s\n" "$service:" "status check not implemented"
            fi
        fi
    done
}

# Export functions
export -f load_cloud_environment
export -f cloud_deploy_services
export -f deploy_cloud_service
export -f cloud_status
