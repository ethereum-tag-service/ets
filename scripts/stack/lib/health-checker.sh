#!/usr/bin/env bash
# Health Checker - Monitor service health

# Wait for service to become healthy
wait_for_health() {
    local service=$1
    local max_attempts=${2:-30}
    local attempt=0

    echo "  Waiting for $service to become healthy..."

    while [[ $attempt -lt $max_attempts ]]; do
        if check_service_health "$service"; then
            return 0
        fi

        sleep 1
        ((attempt++))

        # Show progress dots
        if [[ $((attempt % 5)) -eq 0 ]]; then
            echo -n "."
        fi
    done

    echo
    return 1
}

# Check if a service is healthy
check_service_health() {
    local service=$1

    case "$service" in
        anvil)
            check_anvil_health
            ;;
        graph-node)
            check_graph_node_health
            ;;
        channel-api)
            check_channel_api_health
            ;;
        *)
            # Unknown service, assume healthy if running
            is_service_running "$service"
            ;;
    esac
}

# Check Channel API health — HTTP GET /healthz must return 200 + status=ok
check_channel_api_health() {
    local port="${CHANNEL_API_PORT:-3001}"
    local response
    response=$(curl -s --max-time 3 "http://localhost:$port/healthz" 2>/dev/null || true)
    if [[ -z "$response" ]]; then
        return 1
    fi
    if echo "$response" | grep -q '"status":"ok"'; then
        return 0
    fi
    return 1
}

# Check Anvil health
check_anvil_health() {
    # Check if Docker container is running
    if [[ "$(docker container inspect --format '{{.State.Running}}' ets-anvil 2>/dev/null)" != "true" ]]; then
        return 1
    fi

    # Check if Anvil RPC is responding
    local rpc_url="http://127.0.0.1:8545"

    # Try to get chain ID
    if curl -s --max-time 3 -X POST "$rpc_url" \
        -H "Content-Type: application/json" \
        -d '{"jsonrpc":"2.0","method":"eth_chainId","params":[],"id":1}' \
        2>/dev/null | grep -q "result"; then
        return 0
    fi

    return 1
}

# Check Graph Node health
check_graph_node_health() {
    # Check if Docker container is running
    # Note: graph_node_start() already verifies endpoint readiness before returning,
    # so if the container is running, the service is healthy
    if docker ps 2>/dev/null | grep -q "graph-node-graph-node"; then
        return 0
    fi

    # Fallback: check for any graph-node container (older naming)
    if docker ps 2>/dev/null | grep -q "graph-node"; then
        return 0
    fi

    return 1
}

# Get health status string for display
get_health_status() {
    local service=$1

    if check_service_health "$service"; then
        echo "healthy"
    else
        echo "unhealthy"
    fi
}

# Perform health check with retry
health_check_with_retry() {
    local service=$1
    local retries=${2:-3}
    local delay=${3:-2}

    for i in $(seq 1 "$retries"); do
        if check_service_health "$service"; then
            return 0
        fi

        if [[ $i -lt $retries ]]; then
            sleep "$delay"
        fi
    done

    return 1
}