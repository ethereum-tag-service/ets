#!/usr/bin/env bash
# PID Manager - Track and manage service PIDs

# Get PID file path for a service
get_pid_file() {
    local service=$1
    echo "$PIDS_DIR/${service}.pid"
}

# Save service PID
save_service_pid() {
    local service=$1
    local pid=$2
    local pid_file=$(get_pid_file "$service")

    echo "$pid" > "$pid_file"
}

# Get service PID
get_service_pid() {
    local service=$1
    local pid_file=$(get_pid_file "$service")

    if [[ -f "$pid_file" ]]; then
        cat "$pid_file"
    else
        echo ""
    fi
}

# Remove service PID file
remove_service_pid() {
    local service=$1
    local pid_file=$(get_pid_file "$service")

    rm -f "$pid_file"
}

# Check if service is running
is_service_running() {
    local service=$1
    local pid=$(get_service_pid "$service")

    # Special handling for Docker-based services
    # Check containers even if no PID file exists
    if [[ "$service" == "anvil" ]]; then
        if [[ "$(docker container inspect --format '{{.State.Running}}' ets-anvil 2>/dev/null)" == "true" ]]; then
            return 0
        fi
        if [[ -n "$pid" ]]; then
            remove_service_pid "$service"
        fi
        return 1
    fi

    if [[ "$service" == "graph-node" ]]; then
        # TODO: fix graph node status - checking containers directly as workaround
        # The PID file may not exist if containers were started outside stack manager
        # Note: Using || true to handle SIGPIPE (exit code 141) when grep closes early
        if docker ps 2>/dev/null | grep -q "graph-node" || [[ ${PIPESTATUS[1]} -eq 0 ]]; then
            return 0
        fi
        # Clean up stale PID file if it exists
        if [[ -n "$pid" ]]; then
            remove_service_pid "$service"
        fi
        return 1
    fi

    if [[ -z "$pid" ]]; then
        return 1
    fi

    # Legacy Docker handling for other potential Docker services
    if [[ "$pid" == "docker" ]]; then
        # Check if the service's Docker containers are running
        case "$service" in
            graph-node)
                if docker ps 2>/dev/null | grep -q "graph-node"; then
                    return 0
                else
                    remove_service_pid "$service"
                    return 1
                fi
                ;;
            *)
                # Unknown Docker service, assume stopped
                remove_service_pid "$service"
                return 1
                ;;
        esac
    fi

    # Check if process exists
    if ps -p "$pid" > /dev/null 2>&1; then
        return 0
    else
        # Process doesn't exist, clean up PID file
        remove_service_pid "$service"
        return 1
    fi
}

# Stop service by PID
stop_service_by_pid() {
    local service=$1
    local pid=$(get_service_pid "$service")

    if [[ -z "$pid" ]]; then
        return 0
    fi

    # Try graceful shutdown first (SIGTERM)
    echo "  Sending SIGTERM to $service (pid: $pid)..."
    kill -TERM "$pid" 2>/dev/null || true

    # Wait up to 10 seconds for process to exit
    local count=0
    while [[ $count -lt 10 ]]; do
        if ! ps -p "$pid" > /dev/null 2>&1; then
            remove_service_pid "$service"
            return 0
        fi
        sleep 1
        ((count += 1))
    done

    # Force kill if still running (SIGKILL)
    echo "  Service didn't stop gracefully, forcing..."
    kill -KILL "$pid" 2>/dev/null || true
    sleep 1

    remove_service_pid "$service"
    return 0
}

# Kill entire process group
kill_process_group() {
    local pgid=$1

    # Kill the process group
    kill -TERM -"$pgid" 2>/dev/null || true
    sleep 2

    # Force kill if still running
    kill -KILL -"$pgid" 2>/dev/null || true
}

# Find and kill processes by port
kill_processes_on_port() {
    local port=$1

    # Find processes listening on the port
    local pids=$(lsof -ti:$port 2>/dev/null || true)

    if [[ -n "$pids" ]]; then
        echo "  Killing processes on port $port: $pids"
        for pid in $pids; do
            kill -TERM "$pid" 2>/dev/null || true
        done
        sleep 2

        # Force kill if still running
        for pid in $pids; do
            kill -KILL "$pid" 2>/dev/null || true
        done
    fi
}
