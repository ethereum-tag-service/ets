#!/usr/bin/env bash
# Config Loader - Load and manage stack configurations

# Load environment variables
load_environment() {
    local env_name=${1:-local}

    # Load root .env if exists
    if [[ -f "$ROOT_DIR/.env" ]]; then
        set -a
        source "$ROOT_DIR/.env"
        set +a
    fi

    # Set stack environment
    export STACK_ENV="$env_name"

    # Set chain-specific defaults, but respect profile's BLOCKCHAIN_MODE if already set
    case "$env_name" in
        local)
            export BLOCKCHAIN_MODE="${BLOCKCHAIN_MODE:-anvil}"
            export CHAIN_ID="31337"
            [[ -z "${RPC_URL:-}" ]] && export RPC_URL="http://127.0.0.1:8545"
            ;;
        baseSepolia)
            export BLOCKCHAIN_MODE="${BLOCKCHAIN_MODE:-anvil}"
            export CHAIN_ID="84532"  # Base Sepolia
            # Only set RPC_URL if not already set (profile may set it)
            if [[ -z "${RPC_URL:-}" ]]; then
                if [[ "$BLOCKCHAIN_MODE" == "baseSepolia" ]]; then
                    # Live Base Sepolia - use Alchemy or public RPC
                    export RPC_URL="${ALCHEMY_API_KEY:+https://base-sepolia.g.alchemy.com/v2/${ALCHEMY_API_KEY}}"
                    export RPC_URL="${RPC_URL:-https://sepolia.base.org}"
                else
                    # Anvil fork
                    export RPC_URL="http://127.0.0.1:8545"
                fi
            fi
            ;;
        staging)
            # Staging now uses Base Sepolia (Clanker v4)
            export BLOCKCHAIN_MODE="${BLOCKCHAIN_MODE:-remote}"
            export CHAIN_ID="84532"  # Base Sepolia
            [[ -z "${RPC_URL:-}" ]] && export RPC_URL="${STAGING_RPC_URL:-https://base-sepolia.g.alchemy.com/v2/${ALCHEMY_API_KEY}}"
            ;;
        production)
            export BLOCKCHAIN_MODE="${BLOCKCHAIN_MODE:-remote}"
            export CHAIN_ID="8453"  # Base Mainnet
            [[ -z "${RPC_URL:-}" ]] && export RPC_URL="${PRODUCTION_RPC_URL:-https://base-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY}}"
            ;;
    esac

    # Common settings
    export GRAPH_NODE_HTTP="http://localhost:8000"
    export GRAPH_NODE_ADMIN="http://localhost:8020"
    export GRAPH_POSTGRES_HOST_PORT="${GRAPH_POSTGRES_HOST_PORT:-5432}"
    export POSTGRES_URL="postgresql://graph-node:let-me-in@localhost:${GRAPH_POSTGRES_HOST_PORT}/graph-node"
    export IPFS_URL="http://localhost:5001"
}

# Load profile configuration
load_profile() {
    local profile=$1

    echo "  Loading profile: $profile"

    case "$profile" in
        dev-full)
            # Full local dev stack: Anvil fork of Base Sepolia, all services local
            export STACK_PROFILE="dev-full"
            export BLOCKCHAIN_MODE="anvil"
            export GRAPH_MODE="local"
            export CHANNEL_API_MODE="local"
            export ANVIL_TARGET="baseSepolia"
            load_environment "baseSepolia"
            ;;
        dev-quick)
            # Quick dev: Anvil fork only (no graph-node, no channel-api)
            # Use this for quick iteration on contracts without subgraph
            export STACK_PROFILE="dev-quick"
            export BLOCKCHAIN_MODE="anvil"
            export GRAPH_MODE="skip"
            export CHANNEL_API_MODE="skip"
            export ANVIL_TARGET="baseSepolia"
            load_environment "baseSepolia"
            ;;
        testnet-local)
            # Testnet with local services: Live Base Sepolia, local Graph Node + Channel API
            export STACK_PROFILE="testnet-local"
            export BLOCKCHAIN_MODE="baseSepolia"
            export GRAPH_MODE="local"
            export CHANNEL_API_MODE="local"
            load_environment "baseSepolia"
            ;;
        testnet-cloud)
            # Testnet with cloud services: Live Base Sepolia, cloud Graph Node
            export STACK_PROFILE="testnet-cloud"
            export BLOCKCHAIN_MODE="remote"
            export GRAPH_MODE="cloud"
            load_environment "staging"
            ;;
        mainnet)
            # Mainnet: Live Base Mainnet, cloud services
            export STACK_PROFILE="mainnet"
            export BLOCKCHAIN_MODE="remote"
            export GRAPH_MODE="cloud"
            load_environment "production"
            ;;
        *)
            echo -e "${RED}Unknown profile: $profile${NC}"
            echo "Available profiles: dev-full, dev-quick, testnet-local, testnet-cloud, mainnet"
            exit 1
            ;;
    esac
}

# Get service configuration
get_service_config() {
    local service=$1
    local key=$2

    case "$service" in
        anvil)
            case "$key" in
                port) echo "8545" ;;
                fork_url)
                    if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
                        # Base Sepolia fork
                        if [[ -n "${ALCHEMY_API_KEY:-}" ]]; then
                            echo "https://base-sepolia.g.alchemy.com/v2/${ALCHEMY_API_KEY}"
                        else
                            echo "https://sepolia.base.org"  # Public RPC fallback
                        fi
                    else
                        # Base Mainnet fork (default)
                        if [[ -n "${STAGING_RPC_URL:-}" ]]; then
                            echo "$STAGING_RPC_URL"
                        elif [[ -n "${ALCHEMY_API_KEY:-}" ]]; then
                            echo "https://base-mainnet.g.alchemy.com/v2/${ALCHEMY_API_KEY}"
                        else
                            echo "https://base.llamarpc.com"  # Free public RPC as fallback
                        fi
                    fi
                    ;;
                chain_id)
                    if [[ "${ANVIL_TARGET:-}" == "baseSepolia" ]]; then
                        echo "84532"  # Base Sepolia
                    else
                        echo "8453"   # Base Mainnet
                    fi
                    ;;
                *) echo "" ;;
            esac
            ;;
        graph-node)
            case "$key" in
                http_port) echo "8000" ;;
                admin_port) echo "8020" ;;
                postgres_port) echo "5432" ;;
                ipfs_port) echo "5001" ;;
                *) echo "" ;;
            esac
            ;;
    esac
}

# Check if service should start based on profile
should_start_service() {
    local service=$1

    # If no profile set, start all
    if [[ -z "${STACK_PROFILE:-}" ]]; then
        return 0
    fi

    case "$service" in
        anvil)
            [[ "$BLOCKCHAIN_MODE" == "anvil" ]]
            ;;
        graph-node)
            [[ "$GRAPH_MODE" == "local" ]]
            ;;
        channel-api)
            [[ "${CHANNEL_API_MODE:-local}" == "local" ]]
            ;;
        *)
            return 0
            ;;
    esac
}

# Get environment display name
get_environment_display() {
    case "${STACK_ENV:-local}" in
        local)
            echo "Local (Hardhat)"
            ;;
        baseSepolia)
            echo "Base Sepolia (Anvil Fork)"
            ;;
        staging)
            echo "Staging (Base Sepolia)"
            ;;
        production)
            echo "Production (Base Mainnet)"
            ;;
        *)
            echo "Unknown"
            ;;
    esac
}

# Export common functions for services
export -f load_environment
export -f get_service_config
export -f should_start_service
