#!/usr/bin/env bash
# Unified Log Viewer - Tail all service logs with color coding

# Colors for different services
ANVIL_COLOR='\033[0;36m'        # Cyan
GRAPH_COLOR='\033[0;35m'        # Magenta
DOCKER_COLOR='\033[0;34m'       # Blue
CHANNEL_API_COLOR='\033[0;32m'  # Green
ERROR_COLOR='\033[0;31m'        # Red
NC='\033[0m'                    # No Color

# Base paths
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
STACK_DIR="$(dirname "$SCRIPT_DIR")"
ROOT_DIR="$(cd "$STACK_DIR/../.." && pwd)"
LOGS_DIR="$ROOT_DIR/.stack/logs"

# Service log files
ANVIL_LOG="$LOGS_DIR/anvil.log"
GRAPH_LOG="$LOGS_DIR/graph-node.log"
CHANNEL_API_LOG="$LOGS_DIR/channel-api.log"

# Docker compose file for Graph Node
DOCKER_COMPOSE_FILE="$ROOT_DIR/apps/data-api/docker-compose.yml"

# Function to colorize output
colorize_output() {
    local service=$1
    local color=$2
    local prefix=$3

    while IFS= read -r line; do
        # Check for error patterns
        if echo "$line" | grep -qiE "error|failed|exception|fatal"; then
            echo -e "${ERROR_COLOR}[$prefix]${NC} ${ERROR_COLOR}$line${NC}"
        else
            echo -e "${color}[$prefix]${NC} $line"
        fi
    done
}

# Function to tail Docker logs for Graph Node
tail_docker_logs() {
    if [[ -f "$DOCKER_COMPOSE_FILE" ]]; then
        cd "$(dirname "$DOCKER_COMPOSE_FILE")"

        # Stream logs from all Graph Node containers
        docker compose logs -f 2>/dev/null | while IFS= read -r line; do
            # Determine which container the log is from
            if echo "$line" | grep -q "postgres"; then
                colorize_output "postgres" "$DOCKER_COLOR" "POSTGRES" <<< "$line"
            elif echo "$line" | grep -q "ipfs"; then
                colorize_output "ipfs" "$DOCKER_COLOR" "IPFS" <<< "$line"
            elif echo "$line" | grep -q "graph-node"; then
                colorize_output "graph" "$GRAPH_COLOR" "GRAPH" <<< "$line"
            else
                echo -e "${DOCKER_COLOR}[DOCKER]${NC} $line"
            fi
        done
    fi
}

# Clear screen and show header
clear
echo "════════════════════════════════════════════════════════════════════"
echo "                     ETS Stack Logs Monitor"
echo "════════════════════════════════════════════════════════════════════"
echo ""
echo "Color Key:"
echo -e "  ${ANVIL_COLOR}■${NC} Anvil   ${GRAPH_COLOR}■${NC} Graph   ${DOCKER_COLOR}■${NC} Docker"
echo -e "  ${CHANNEL_API_COLOR}■${NC} Channel API   ${ERROR_COLOR}■${NC} Errors"
echo ""
echo "════════════════════════════════════════════════════════════════════"
echo ""

# Create FIFOs for multiplexing
FIFO_DIR="/tmp/ets-logs-$$"
mkdir -p "$FIFO_DIR"
trap "rm -rf $FIFO_DIR" EXIT

# Start tailing each log file in background
if [[ -f "$ANVIL_LOG" ]]; then
    tail -F "$ANVIL_LOG" 2>/dev/null | colorize_output "anvil" "$ANVIL_COLOR" "ANVIL" &
    ANVIL_PID=$!
fi

# For Graph Node, tail both the log file and Docker containers
if [[ -f "$GRAPH_LOG" ]]; then
    tail -F "$GRAPH_LOG" 2>/dev/null | colorize_output "graph" "$GRAPH_COLOR" "GRAPH-INIT" &
    GRAPH_LOG_PID=$!
fi

if [[ -f "$CHANNEL_API_LOG" ]]; then
    tail -F "$CHANNEL_API_LOG" 2>/dev/null | colorize_output "channel-api" "$CHANNEL_API_COLOR" "CHANNEL-API" &
    CHANNEL_API_PID=$!
fi

# Also tail Docker containers for Graph Node
tail_docker_logs &
DOCKER_PID=$!

# Handle Ctrl+C and terminal close gracefully
cleanup() {
    echo ""
    echo "Stopping log monitor..."

    # Kill all background processes
    [[ -n "${ANVIL_PID:-}" ]] && kill $ANVIL_PID 2>/dev/null
    [[ -n "${GRAPH_LOG_PID:-}" ]] && kill $GRAPH_LOG_PID 2>/dev/null
    [[ -n "${CHANNEL_API_PID:-}" ]] && kill $CHANNEL_API_PID 2>/dev/null
    [[ -n "${DOCKER_PID:-}" ]] && kill $DOCKER_PID 2>/dev/null

    # Kill any child processes (including orphaned tail processes)
    pkill -P $$ 2>/dev/null

    # Also kill any tail processes following our specific log files
    pkill -f "tail -F $LOGS_DIR" 2>/dev/null

    exit 0
}

# Trap INT (Ctrl+C), TERM (kill), HUP (terminal close), and EXIT
trap cleanup INT TERM HUP EXIT

# Wait for any child process to exit
wait

# If we get here, something exited unexpectedly
echo "Log monitoring stopped unexpectedly"
cleanup