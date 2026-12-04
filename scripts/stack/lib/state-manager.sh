#!/usr/bin/env bash
# State Manager - Preserve and restore service state where supported

# Get state directory for a service
get_state_dir() {
    local service=$1
    echo "$STATE_DIR/$service"
}

# Save service state before stopping
save_service_state() {
    local service=$1
    local state_dir=$(get_state_dir "$service")

    case "$service" in
        anvil)
            echo "  Anvil state is ephemeral; nothing to save..."
            ;;
        graph-node)
            echo "  Saving $service state..."
            # Graph node volumes are preserved in place
            # Just mark as saved
            mkdir -p "$state_dir"
            touch "$state_dir/.state-saved"
            ;;
    esac
}

# Restore service state after starting
restore_service_state() {
    local service=$1
    local state_dir=$(get_state_dir "$service")

    if [[ ! -d "$state_dir" ]]; then
        return 0
    fi

    case "$service" in
        anvil)
            echo "  Anvil state is ephemeral; nothing to restore..."
            ;;
        graph-node)
            echo "  Restoring $service state..."
            # Volumes are already in place
            ;;
    esac
}

# Clean service state
clean_service_state() {
    local service=$1
    local state_dir=$(get_state_dir "$service")

    echo "  Cleaning $service state..."

    case "$service" in
        anvil)
            rm -rf "$state_dir"
            docker compose -f "$ROOT_DIR/infrastructure/anvil/docker-compose.yml" down -v 2>/dev/null || true
            # Remove stale volumes from pre-ephemeral Anvil stacks.
            docker volume rm ets-anvil-state 2>/dev/null || true
            ;;
        graph-node)
            # Remove Docker volumes
            docker volume rm ets_postgres_data 2>/dev/null || true
            docker volume rm ets_ipfs_data 2>/dev/null || true
            rm -rf "$state_dir"
            ;;
    esac
}

# Check if service has saved state
has_saved_state() {
    local service=$1
    local state_dir=$(get_state_dir "$service")

    case "$service" in
        anvil)
            return 1
            ;;
        graph-node)
            [[ -f "$state_dir/.state-saved" ]]
            ;;
        *)
            return 1
            ;;
    esac
}

# Get state info for display
get_state_info() {
    local service=$1
    local state_dir=$(get_state_dir "$service")

    if ! has_saved_state "$service"; then
        echo "no saved state"
        return
    fi

    case "$service" in
        graph-node)
            # Check Docker volume sizes
            local postgres_size=$(docker volume inspect ets_postgres_data 2>/dev/null | grep -o '"Size":[^,]*' | cut -d: -f2 | tr -d ' "' || echo "0")
            if [[ -n "$postgres_size" && "$postgres_size" != "0" ]]; then
                echo "postgres volume exists"
            else
                echo "no postgres volume"
            fi
            ;;
    esac
}
