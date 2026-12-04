#!/usr/bin/env bash
# Log Manager - Handles log truncation and maintenance
# Prevents unbounded log growth during long dev sessions

# Default limit for unknown logs
DEFAULT_LOG_LIMIT=10000

# Get log limit for a service
# Usage: get_log_limit <service_name>
get_log_limit() {
    local service=$1
    case "$service" in
        anvil)               echo 10000 ;;   # ~500KB
        graph-node)          echo 20000 ;;   # ~1MB (verbose)
        seed-data)           echo 5000 ;;    # ~100KB
        *)                   echo $DEFAULT_LOG_LIMIT ;;
    esac
}

# Truncate a single log file to the last N lines
# Usage: truncate_log <log_file> [max_lines]
truncate_log() {
    local log_file=$1
    local max_lines=${2:-$DEFAULT_LOG_LIMIT}

    if [[ ! -f "$log_file" ]]; then
        return 0
    fi

    local current_lines
    current_lines=$(wc -l < "$log_file" 2>/dev/null | tr -d ' ')

    if [[ -z "$current_lines" ]] || [[ "$current_lines" -le "$max_lines" ]]; then
        return 0
    fi

    local log_name
    log_name=$(basename "$log_file" .log)
    echo "  Truncating $log_name.log ($current_lines → $max_lines lines)"

    # Use temp file to safely truncate
    tail -n "$max_lines" "$log_file" > "${log_file}.tmp" 2>/dev/null
    if [[ $? -eq 0 ]]; then
        mv "${log_file}.tmp" "$log_file"
    else
        rm -f "${log_file}.tmp"
        return 1
    fi
}

# Truncate all logs in the logs directory
# Usage: truncate_all_logs [logs_dir]
truncate_all_logs() {
    local logs_dir=${1:-$LOGS_DIR}
    local truncated=0

    if [[ ! -d "$logs_dir" ]]; then
        return 0
    fi

    for log_file in "$logs_dir"/*.log; do
        [[ -f "$log_file" ]] || continue

        local log_name
        log_name=$(basename "$log_file" .log)
        local max_lines
        max_lines=$(get_log_limit "$log_name")

        local current_lines
        current_lines=$(wc -l < "$log_file" 2>/dev/null | tr -d ' ')

        if [[ -n "$current_lines" ]] && [[ "$current_lines" -gt "$max_lines" ]]; then
            truncate_log "$log_file" "$max_lines"
            ((truncated++))
        fi
    done

    if [[ $truncated -gt 0 ]]; then
        echo -e "${GREEN}✓ Truncated $truncated log file(s)${NC}"
    fi
}

# Show log sizes
# Usage: show_log_sizes [logs_dir]
show_log_sizes() {
    local logs_dir=${1:-$LOGS_DIR}

    if [[ ! -d "$logs_dir" ]]; then
        echo "No logs directory found"
        return 0
    fi

    echo -e "${BLUE}Log file sizes:${NC}"
    echo "─────────────────────────────────────"

    for log_file in "$logs_dir"/*.log; do
        [[ -f "$log_file" ]] || continue

        local log_name
        log_name=$(basename "$log_file" .log)
        local size
        size=$(du -h "$log_file" 2>/dev/null | cut -f1)
        local lines
        lines=$(wc -l < "$log_file" 2>/dev/null | tr -d ' ')
        local max_lines
        max_lines=$(get_log_limit "$log_name")

        local status=""
        if [[ "$lines" -gt "$max_lines" ]]; then
            status="${RED}(exceeds limit: $max_lines)${NC}"
        fi

        printf "  %-22s %6s  %6s lines %s\n" "$log_name.log" "$size" "$lines" "$status"
    done
}
