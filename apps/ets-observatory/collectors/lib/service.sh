# lib/service.sh — Per-service collection: proxy, machine, health, metrics, logs.
# Sourced by ets-status.sh; do not run directly.
# Expects: $JQ, $TOOLS, $TMPDIR_STATUS, $CONFIG_DIR, $MODE, $PROJECT_ROOT, $PROXY_PID_FILE

# Start a flyctl proxy for cloud mode. Echoes: pid, "skipped", "failed", or "port_in_use".
start_proxy() {
  local fly_app=$1 proxy_port=$2 health_port=$3
  local flyctl_bin="${TOOLS[flyctl]:-}"
  if [ -z "$flyctl_bin" ]; then
    echo "skipped"
    return
  fi

  # Check port collision (ss output has `:port` in local address column)
  if ss -tln 2>/dev/null | command grep -qE ":${proxy_port}[[:space:]]" || \
     lsof -i ":${proxy_port}" >/dev/null 2>&1; then
    echo "port_in_use"
    return
  fi

  local proxy_log="$TMPDIR_STATUS/flyctl-proxy-${fly_app}.log"
  "$flyctl_bin" proxy "${proxy_port}:${health_port}" --app "$fly_app" > "$proxy_log" 2>&1 &
  local pid=$!
  echo "$pid" >> "$PROXY_PID_FILE"
  sleep 2

  if kill -0 "$pid" 2>/dev/null; then
    echo "$pid"
  else
    echo "failed"
  fi
}

# Collect all data for one service. Writes JSON to $TMPDIR_STATUS/svc_<name>.json.
collect_service() {
  local svc_json=$1
  local sec_start=$(get_ms)
  local svc_name layer fly_app health_port metrics_port proxy_port local_port
  svc_name=$($JQ -r '.name' <<< "$svc_json")
  layer=$($JQ -r '.layer' <<< "$svc_json")
  fly_app=$($JQ -r '.fly_app' <<< "$svc_json")
  health_port=$($JQ -r '.health_port' <<< "$svc_json")
  metrics_port=$($JQ -r '.metrics_port' <<< "$svc_json")
  proxy_port=$($JQ -r '.proxy_port' <<< "$svc_json")
  local_port=$($JQ -r '.local_port' <<< "$svc_json")

  local result='{"layer":"'"$layer"'","status":"ok","duration_ms":0,"machine":null,"health":null,"metrics":null,"logs":null}'
  local port
  local curl_bin="${TOOLS[curl]:-}"
  if [ -z "$curl_bin" ]; then
    curl_bin="$(command -v curl 2>/dev/null)" || true
  fi

  if [ "$MODE" = "cloud" ]; then
    local proxy_result
    proxy_result=$(start_proxy "$fly_app" "$proxy_port" "$health_port")
    if [ "$proxy_result" = "skipped" ] || [ "$proxy_result" = "failed" ] || [ "$proxy_result" = "port_in_use" ]; then
      result=$($JQ --arg e "proxy $proxy_result for $fly_app" '.status = "error" | .machine = {"error": $e}' <<< "$result")
    fi
    port=$proxy_port

    local flyctl_bin="${TOOLS[flyctl]:-}"
    if [ -n "$flyctl_bin" ]; then
      local machine_json
      machine_json=$("$flyctl_bin" status --app "$fly_app" --json 2>/dev/null) || machine_json='{"error":"flyctl status failed"}'
      result=$($JQ --argjson m "$machine_json" '.machine = $m' <<< "$result") 2>/dev/null || \
        result=$($JQ '.machine = {"error":"invalid json from flyctl"}' <<< "$result")
    fi
  else
    port=$local_port
  fi

  # Health endpoint
  if [ -n "$curl_bin" ]; then
    local health_raw
    health_raw=$("$curl_bin" -s -w "\nHTTP_STATUS:%{http_code}" --max-time 5 "http://localhost:${port}/health" 2>/dev/null) || health_raw=""
    if [ -n "$health_raw" ]; then
      local http_status
      http_status=$(echo "$health_raw" | command grep -o 'HTTP_STATUS:[0-9]*' | cut -d: -f2)
      local health_body
      health_body=$(echo "$health_raw" | command sed '/HTTP_STATUS:/d')
      local health_obj='{"reachable":true,"http_status":'"${http_status:-0}"',"body":null,"error":null}'
      if $JQ -e . <<< "$health_body" >/dev/null 2>&1; then
        health_obj=$($JQ --argjson b "$health_body" '.body = $b' <<< "$health_obj")
      else
        health_obj=$($JQ --arg b "$health_body" '.body = $b' <<< "$health_obj")
      fi
      result=$($JQ --argjson h "$health_obj" '.health = $h' <<< "$result")
    else
      result=$($JQ '.health = {"reachable":false,"http_status":null,"body":null,"error":"connection refused or timeout"}' <<< "$result")
      result=$($JQ '.status = "error"' <<< "$result")
    fi
  fi

  # Metrics endpoint
  if [ -n "$curl_bin" ]; then
    local metrics_raw
    metrics_raw=$("$curl_bin" -s --max-time 5 "http://localhost:${port}/metrics" 2>/dev/null) || metrics_raw=""
    if [ -n "$metrics_raw" ]; then
      local raw_lines
      raw_lines=$(echo "$metrics_raw" | wc -l | tr -d '[:space:]')
      local metrics_obj='{"reachable":true,"raw_lines":'"$raw_lines"',"extracted":{},"unregistered":[],"error":null}'

      local layer_metrics
      layer_metrics=$($JQ -c --arg layer "$layer" '[.metrics[] | select(.layer == $layer)]' "$CONFIG_DIR/metrics.json")
      local metric_count
      metric_count=$($JQ 'length' <<< "$layer_metrics")

      local extracted="{}"
      for (( i=0; i<metric_count; i++ )); do
        local m_name m_grep
        m_name=$($JQ -r ".[$i].name" <<< "$layer_metrics")
        m_grep=$($JQ -r ".[$i].grep_pattern" <<< "$layer_metrics")

        local matched_lines
        matched_lines=$(echo "$metrics_raw" | command grep -E "$m_grep" 2>/dev/null) || matched_lines=""

        if [ -n "$matched_lines" ]; then
          local line_count
          line_count=$(echo "$matched_lines" | wc -l | tr -d '[:space:]')
          if [ "$line_count" -eq 1 ]; then
            local val
            val=$(echo "$matched_lines" | extract_value)
            if [[ "$val" =~ ^[0-9]*\.?[0-9]+([eE][+-]?[0-9]+)?$ ]]; then
              extracted=$($JQ --arg k "$m_name" --argjson v "$val" '.[$k] = $v' <<< "$extracted")
            else
              extracted=$($JQ --arg k "$m_name" --arg v "$val" '.[$k] = $v' <<< "$extracted")
            fi
          else
            # Multi-series: build array of {labels, value}
            local series="[]"
            while IFS= read -r line; do
              local lbl val
              lbl=$(echo "$line" | command sed -n 's/.*{\(.*\)}.*/\1/p')
              val=$(echo "$line" | extract_value)
              if [[ "$val" =~ ^[0-9]*\.?[0-9]+([eE][+-]?[0-9]+)?$ ]]; then
                series=$($JQ --arg l "$lbl" --argjson v "$val" '. + [{"labels":$l,"value":$v}]' <<< "$series")
              else
                series=$($JQ --arg l "$lbl" --arg v "$val" '. + [{"labels":$l,"value":$v}]' <<< "$series")
              fi
            done <<< "$matched_lines"
            extracted=$($JQ --arg k "$m_name" --argjson v "$series" '.[$k] = $v' <<< "$extracted")
          fi
        else
          extracted=$($JQ --arg k "$m_name" '.[$k] = null' <<< "$extracted")
        fi
      done

      metrics_obj=$($JQ --argjson e "$extracted" '.extracted = $e' <<< "$metrics_obj")
      result=$($JQ --argjson m "$metrics_obj" '.metrics = $m' <<< "$result")
    else
      result=$($JQ '.metrics = {"reachable":false,"raw_lines":0,"extracted":{},"unregistered":[],"error":"connection refused or timeout"}' <<< "$result")
    fi
  fi

  # Logs scan
  local logs_obj='{"error_count":0,"unique_errors":[],"error":null}'
  if [ "$MODE" = "cloud" ]; then
    local flyctl_bin="${TOOLS[flyctl]:-}"
    if [ -n "$flyctl_bin" ]; then
      local log_output
      log_output=$("$flyctl_bin" logs --app "$fly_app" --no-tail 2>/dev/null) || log_output=""
      if [ -n "$log_output" ]; then
        local err_lines
        err_lines=$(echo "$log_output" | command grep -iE '(error|ERROR|ENOENT|failed|Failed|timeout|Timeout|panic|OOM)' 2>/dev/null) || err_lines=""
        if [ -n "$err_lines" ]; then
          local err_count
          err_count=$(echo "$err_lines" | wc -l | tr -d '[:space:]')
          local unique_errs
          unique_errs=$(echo "$err_lines" | tail -20 | sort -u | tail -3)
          local err_arr="[]"
          while IFS= read -r eline; do
            [ -z "$eline" ] && continue
            err_arr=$($JQ --arg e "$eline" '. + [$e]' <<< "$err_arr")
          done <<< "$unique_errs"
          logs_obj=$($JQ --argjson c "$err_count" --argjson u "$err_arr" '.error_count = $c | .unique_errors = $u' <<< "$logs_obj")
        fi
      else
        logs_obj=$($JQ '.error = "no log output"' <<< "$logs_obj")
      fi
    fi
  else
    local log_file
    log_file=$($JQ -r '.log_file' <<< "$svc_json")
    if [ -f "$PROJECT_ROOT/$log_file" ]; then
      local err_lines
      err_lines=$(tail -200 "$PROJECT_ROOT/$log_file" | command grep -iE '(error|ERROR|ENOENT|failed|Failed|timeout|Timeout|panic|OOM)' 2>/dev/null) || err_lines=""
      if [ -n "$err_lines" ]; then
        local err_count
        err_count=$(echo "$err_lines" | wc -l | tr -d '[:space:]')
        local unique_errs
        unique_errs=$(echo "$err_lines" | sort -u | tail -3)
        local err_arr="[]"
        while IFS= read -r eline; do
          [ -z "$eline" ] && continue
          err_arr=$($JQ --arg e "$eline" '. + [$e]' <<< "$err_arr")
        done <<< "$unique_errs"
        logs_obj=$($JQ --argjson c "$err_count" --argjson u "$err_arr" '.error_count = $c | .unique_errors = $u' <<< "$logs_obj")
      fi
    else
      logs_obj=$($JQ --arg e "log file not found: $log_file" '.error = $e' <<< "$logs_obj")
    fi
  fi
  result=$($JQ --argjson l "$logs_obj" '.logs = $l' <<< "$result")

  # Determine overall service status from health
  local health_reachable
  health_reachable=$($JQ -r '.health.reachable // false' <<< "$result")
  local http_code
  http_code=$($JQ -r '.health.http_status // 0' <<< "$result")
  if [ "$health_reachable" = "false" ]; then
    result=$($JQ '.status = "error"' <<< "$result")
  elif [ "${http_code:-0}" -eq 503 ] 2>/dev/null; then
    result=$($JQ '.status = "degraded"' <<< "$result")
  elif [ "${http_code:-0}" -ge 500 ] 2>/dev/null; then
    result=$($JQ '.status = "error"' <<< "$result")
  elif [ "${http_code:-0}" -ge 200 ] && [ "${http_code:-0}" -lt 300 ] 2>/dev/null; then
    # Health endpoint is the definitive source — override proxy errors if health is OK
    result=$($JQ '.status = "ok"' <<< "$result")
  fi

  result=$($JQ --argjson d "$(elapsed_ms "$sec_start")" '.duration_ms = $d' <<< "$result")
  echo "$result" > "$TMPDIR_STATUS/svc_${svc_name}.json"
}
