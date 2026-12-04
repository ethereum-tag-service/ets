# lib/merge.sh — Combine all collected data into final JSON output.
# Sourced by ets-status.sh; do not run directly.
# Expects: $JQ, $TMPDIR_STATUS, $CONFIG_DIR, $WALLETS_FILE, $MODE, $START_TIME_MS,
#          $SCRIPT_VERSION, $SCHEMA_VERSION, build_preflight()

merge_output() {
  local total_duration
  total_duration=$(elapsed_ms "$START_TIME_MS")

  local meta
  meta=$($JQ -n \
    --arg ts "$(now_iso)" \
    --arg mode "$MODE" \
    --argjson dur "$total_duration" \
    --arg sv "$SCRIPT_VERSION" \
    --argjson schv "$SCHEMA_VERSION" \
    '{timestamp:$ts, mode:$mode, duration_ms:$dur, script_version:$sv, schema_version:$schv}')

  local preflight
  preflight=$(build_preflight)

  local chain='{"status":"skipped","error":"not collected"}'
  [ -f "$TMPDIR_STATUS/chain.json" ] && chain=$($JQ '.' "$TMPDIR_STATUS/chain.json")

  # Build services object
  local services="{}"
  local svc_list
  svc_list=$($JQ -c '.services[].name' "$CONFIG_DIR/services.json" | tr -d '"')
  while IFS= read -r svc_name; do
    [ -n "$svc_name" ] || continue
    if [ -f "$TMPDIR_STATUS/svc_${svc_name}.json" ]; then
      services=$($JQ --arg k "$svc_name" --slurpfile v "$TMPDIR_STATUS/svc_${svc_name}.json" '.[$k] = $v[0]' <<< "$services")
    else
      services=$($JQ --arg k "$svc_name" '.[$k] = {"status":"skipped","error":"not collected"}' <<< "$services")
    fi
  done <<< "$svc_list"

  # Embed config registries. The wallet list is untracked and may be absent.
  local wallets_reg_file="$WALLETS_FILE"
  if [ ! -f "$wallets_reg_file" ]; then
    wallets_reg_file="$TMPDIR_STATUS/wallets-empty.json"
    echo '{"wallets":[]}' > "$wallets_reg_file"
  fi
  local config
  config=$($JQ -n \
    --slurpfile services_reg "$CONFIG_DIR/services.json" \
    --slurpfile wallets_reg "$wallets_reg_file" \
    --slurpfile metrics_reg "$CONFIG_DIR/metrics.json" \
    --slurpfile remediation_reg "$CONFIG_DIR/remediation.json" \
    --slurpfile nyo_reg "$CONFIG_DIR/not-yet-observable.json" \
    '{
      services: $services_reg[0],
      wallets: $wallets_reg[0],
      metrics: $metrics_reg[0],
      remediation: $remediation_reg[0],
      not_yet_observable: $nyo_reg[0]
    }')

  # Assemble final output
  $JQ -n \
    --argjson meta "$meta" \
    --argjson preflight "$preflight" \
    --argjson chain "$chain" \
    --argjson services "$services" \
    --argjson config "$config" \
    '{
      meta: $meta,
      preflight: $preflight,
      chain: $chain,
      services: $services,
      config: $config
    }'
}
