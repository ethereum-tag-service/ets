# lib/preflight.sh — Tool resolution and preflight JSON.
# Sourced by ets-status.sh; do not run directly.
# Expects: $JQ

# Resolve jq (hard dependency — exits 2 if missing).
resolve_jq() {
  for candidate in "$(command -v jq 2>/dev/null)" /usr/bin/jq /usr/local/bin/jq; do
    if [ -n "$candidate" ] && [ -x "$candidate" ]; then
      JQ="$candidate"
      return 0
    fi
  done
  echo '{"error":"jq is required but not found. Install with: apt install jq"}' >&2
  exit 2
}

# Resolve optional tools — checks $PATH then common non-standard locations.
# Populates the TOOLS associative array.
resolve_tools() {
  local tool_list=(curl flyctl aws cast)
  for tool in "${tool_list[@]}"; do
    local path=""
    path="$(command -v "$tool" 2>/dev/null)" || true
    if [ -z "$path" ]; then
      case "$tool" in
        flyctl)
          for p in "$HOME/.fly/bin/flyctl" /usr/local/bin/flyctl; do
            [ -x "$p" ] && path="$p" && break
          done ;;
        cast)
          for p in "$HOME/.foundry/bin/cast" /usr/local/bin/cast; do
            [ -x "$p" ] && path="$p" && break
          done ;;
        aws)
          for p in /usr/local/bin/aws "$HOME/.local/bin/aws"; do
            [ -x "$p" ] && path="$p" && break
          done ;;
      esac
    fi
    TOOLS[$tool]="${path:-}"
  done
}

# Build preflight JSON object with tool paths (null if missing).
build_preflight() {
  local obj="{}"
  for tool in curl flyctl aws cast; do
    local val="${TOOLS[$tool]:-}"
    if [ -n "$val" ]; then
      obj=$($JQ --arg k "$tool" --arg v "$val" '.[$k] = $v' <<< "$obj")
    else
      obj=$($JQ --arg k "$tool" '.[$k] = null' <<< "$obj")
    fi
  done
  obj=$($JQ --arg v "$JQ" '.jq = $v' <<< "$obj")
  echo "$obj"
}
