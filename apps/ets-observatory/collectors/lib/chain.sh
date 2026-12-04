# lib/chain.sh — Layer 1: RPC health + wallet balances.
# Sourced by ets-status.sh; do not run directly.
# Expects: $JQ, $TOOLS, $TMPDIR_STATUS, $WALLETS_FILE, $RPC_URL, $RPC_PROVIDER

collect_chain() {
  local sec_start=$(get_ms)
  local result='{"status":"ok","rpc_provider":"'"$RPC_PROVIDER"'","block_number":null,"error":null,"wallets":[]}'
  local cast_bin="${TOOLS[cast]:-}"

  if [ -z "$cast_bin" ]; then
    result=$($JQ '.status = "skipped" | .error = "cast not found"' <<< "$result")
    result=$($JQ --argjson d "$(elapsed_ms "$sec_start")" '.duration_ms = $d' <<< "$result")
    echo "$result" > "$TMPDIR_STATUS/chain.json"
    return
  fi

  # Block number
  local block_num
  block_num=$("$cast_bin" block-number --rpc-url "$RPC_URL" 2>/dev/null) || true
  if [ -n "$block_num" ] && [[ "$block_num" =~ ^[0-9]+$ ]]; then
    result=$($JQ --argjson n "$block_num" '.block_number = $n' <<< "$result")
  else
    result=$($JQ '.status = "error" | .error = "RPC unreachable or invalid response"' <<< "$result")
    result=$($JQ --argjson d "$(elapsed_ms "$sec_start")" '.duration_ms = $d' <<< "$result")
    echo "$result" > "$TMPDIR_STATUS/chain.json"
    return
  fi

  # Wallet balances (parallel). The wallet list is untracked; skip when absent.
  if [ ! -f "$WALLETS_FILE" ]; then
    echo "Wallet check skipped: $WALLETS_FILE not found (copy config/wallets.example.json)." >&2
    result=$($JQ --arg f "$WALLETS_FILE" '.wallets_skipped = ("wallet list not found: " + $f)' <<< "$result")
    result=$($JQ --argjson d "$(elapsed_ms "$sec_start")" '.duration_ms = $d' <<< "$result")
    echo "$result" > "$TMPDIR_STATUS/chain.json"
    return
  fi
  local wallets_json
  wallets_json=$($JQ -c '.wallets[]' "$WALLETS_FILE")
  local wallet_results="[]"
  local wallet_pids=()
  local wallet_files=()

  while IFS= read -r wallet; do
    local addr
    addr=$($JQ -r '.address' <<< "$wallet")
    local wfile="$TMPDIR_STATUS/wallet_${addr:2:8}.json"
    wallet_files+=("$wfile")
    (
      local bal
      bal=$("$cast_bin" balance "$addr" --rpc-url "$RPC_URL" --ether 2>/dev/null) || bal=""
      if [ -n "$bal" ]; then
        bal=$(echo "$bal" | tr -d '[:space:]')
        $JQ --arg role "$($JQ -r '.role' <<< "$wallet")" \
            --arg layer "$($JQ -r '.layer // "L2"' <<< "$wallet")" \
            --arg addr "$addr" \
            --argjson bal "$bal" \
            --argjson warn "$($JQ '.warn_eth' <<< "$wallet")" \
            --argjson crit "$($JQ '.critical_eth' <<< "$wallet")" \
            -n '{role:$role, layer:$layer, address:$addr, balance_eth:$bal, warn_threshold:$warn, critical_threshold:$crit}' \
            > "$wfile"
      else
        $JQ --arg role "$($JQ -r '.role' <<< "$wallet")" \
            --arg layer "$($JQ -r '.layer // "L2"' <<< "$wallet")" \
            --arg addr "$addr" \
            --argjson warn "$($JQ '.warn_eth' <<< "$wallet")" \
            --argjson crit "$($JQ '.critical_eth' <<< "$wallet")" \
            -n '{role:$role, layer:$layer, address:$addr, balance_eth:null, warn_threshold:$warn, critical_threshold:$crit}' \
            > "$wfile"
      fi
    ) &
    wallet_pids+=($!)
  done <<< "$wallets_json"

  for pid in "${wallet_pids[@]}"; do
    wait "$pid" 2>/dev/null || true
  done

  for wfile in "${wallet_files[@]}"; do
    if [ -f "$wfile" ]; then
      wallet_results=$($JQ --slurpfile w "$wfile" '. + $w' <<< "$wallet_results")
    fi
  done

  result=$($JQ --argjson w "$wallet_results" '.wallets = $w' <<< "$result")
  result=$($JQ --argjson d "$(elapsed_ms "$sec_start")" '.duration_ms = $d' <<< "$result")
  echo "$result" > "$TMPDIR_STATUS/chain.json"
}
