# lib/utils.sh — Shared utility functions.
# Sourced by ets-status.sh; do not run directly.

# Get current time in milliseconds (cross-platform).
get_ms() {
  local ns
  ns=$(date +%s%N 2>/dev/null) || true
  if [ -n "$ns" ] && [[ "$ns" =~ ^[0-9]+$ ]] && [ ${#ns} -gt 10 ]; then
    echo $(( ns / 1000000 ))
  else
    echo $(( $(date +%s) * 1000 ))
  fi
}

# Elapsed milliseconds since a given epoch-ms.
elapsed_ms() {
  local start=$1
  local now_ms
  now_ms=$(get_ms)
  echo $(( now_ms - start ))
}

# ISO-8601 UTC timestamp.
now_iso() { date -u +"%Y-%m-%dT%H:%M:%SZ"; }

# Extract numeric value from a prometheus metric line (value is always last field).
extract_value() {
  awk '{print $NF}'
}
