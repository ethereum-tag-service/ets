#!/usr/bin/env bash
# Channel, indexing, and Channel API checks for fresh-stack smoke tests.

smoke_json_payload() {
    local file=$1
    node - "$file" <<'NODE'
const fs = require("fs");
const file = process.argv[2];
const lines = fs.readFileSync(file, "utf8").trim().split(/\n/).filter((line) => line.trim().startsWith("{"));
if (lines.length === 0) throw new Error("No JSON payload found");
console.log(lines.at(-1));
NODE
}

smoke_verify_channel_info_json() {
    local json_log=$1
    local payload
    payload=$(smoke_json_payload "$json_log") || return 1
    JSON_PAYLOAD="$payload" node <<'NODE' || return 1
const payload = JSON.parse(process.env.JSON_PAYLOAD);
if (!payload.ok) throw new Error(`channel.info failed: ${JSON.stringify(payload.error)}`);
if (payload.data?.name !== "ETSChannel") throw new Error(`Expected ETSChannel, got ${payload.data?.name}`);
if (!/^0x[a-fA-F0-9]{40}$/.test(payload.data?.address || "")) throw new Error("Channel address missing");
if (payload.data.paused) throw new Error("ETSChannel is paused");
console.log(`ETSChannel address: ${payload.data.address}`);
NODE
}

smoke_verify_channel_policy_json() {
    local json_log=$1
    local payload
    payload=$(smoke_json_payload "$json_log") || return 1
    JSON_PAYLOAD="$payload" node <<'NODE' || return 1
const payload = JSON.parse(process.env.JSON_PAYLOAD);
if (!payload.ok) throw new Error(`channel.policy.info failed: ${JSON.stringify(payload.error)}`);
const data = payload.data || {};
if (data.channelName !== "ETSChannel") throw new Error(`Expected ETSChannel policy, got ${data.channelName}`);
if (!/^0x[a-fA-F0-9]{40}$/.test(data.policyAddress || "")) throw new Error("Policy address missing");
if (data.apiEnabled !== true) throw new Error("ETSChannel policy API is not enabled");
if (BigInt(data.policyRevision || "0") <= 0n) throw new Error("Policy revision is not positive");
if (!data.fundingModes?.sponsored && !data.fundingModes?.router) {
  throw new Error("Neither sponsored nor router funding is enabled");
}
console.log(`Policy: ${data.policyAddress} revision=${data.policyRevision}`);
NODE
}

smoke_wait_for_channel_list() {
    local deadline=$((SECONDS + SMOKE_INDEX_SLA_SECONDS))
    local attempt=1
    local output_file="$SMOKE_EVIDENCE_DIR/channel-list-attempt.log"

    while [[ $SECONDS -le $deadline ]]; do
        echo "Attempt $attempt: ets channel list --no-fallback"
        if smoke_cli_capture "$output_file" --network anvilFork --output json channel list --no-fallback; then
            if node - "$output_file" <<'NODE'
const fs = require("fs");
const file = process.argv[2];
const lines = fs.readFileSync(file, "utf8").trim().split(/\n/).filter((line) => line.trim().startsWith("{"));
if (lines.length === 0) process.exit(2);
const payload = JSON.parse(lines.at(-1));
if (!payload.ok) process.exit(3);
const channels = Array.isArray(payload.data) ? payload.data : [];
process.exit(channels.some((channel) => channel.name === "ETSChannel") ? 0 : 4);
NODE
            then
                cat "$output_file"
                echo "ETSChannel found in subgraph-backed channel list"
                return 0
            fi
        fi

        cat "$output_file" 2>/dev/null || true
        sleep "$SMOKE_POLL_SECONDS"
        attempt=$((attempt + 1))
    done

    echo "ETSChannel did not appear in subgraph-backed channel list within ${SMOKE_INDEX_SLA_SECONDS}s"
    return 1
}

smoke_create_tag() {
    local tag
    tag="#smoketest-$(date -u +%H%M%S)-$((RANDOM % 1000))"
    printf '%s\n' "$tag" > "$SMOKE_TAG_FILE"
    echo "Creating smoke tag: $tag"
    smoke_cli --network anvilFork tags create "$tag" || return 1
}

smoke_wait_for_tag_list() {
    local tag
    tag=$(cat "$SMOKE_TAG_FILE")
    local deadline=$((SECONDS + SMOKE_INDEX_SLA_SECONDS))
    local attempt=1
    local output_file="$SMOKE_EVIDENCE_DIR/tags-list-attempt.log"

    while [[ $SECONDS -le $deadline ]]; do
        echo "Attempt $attempt: ets tags list --limit 50"
        if smoke_cli_capture "$output_file" --network anvilFork tags list --limit 50; then
            if grep -Fq "$tag" "$output_file"; then
                cat "$output_file"
                echo "Smoke tag indexed: $tag"
                return 0
            fi
        fi

        cat "$output_file" 2>/dev/null || true
        sleep "$SMOKE_POLL_SECONDS"
        attempt=$((attempt + 1))
    done

    echo "Smoke tag did not appear in ets tags list within ${SMOKE_INDEX_SLA_SECONDS}s: $tag"
    return 1
}

smoke_channel_api_skip_reason() {
    local enabled="${CHANNEL_API_ENABLED:-}"
    if [[ "${CHANNEL_API_MODE:-local}" == "skip" || "${CHANNEL_API_MODE:-local}" == "cloud" ]]; then
        echo "CHANNEL_API_MODE=${CHANNEL_API_MODE:-local}"
        return 0
    fi
    if [[ "${enabled,,}" == "false" || "$enabled" == "0" || -z "$enabled" ]]; then
        echo "CHANNEL_API_ENABLED=${enabled:-unset}"
        return 0
    fi
    return 1
}

smoke_agentcash_discovery_check() {
    local base_url=$1
    local output_file=$2
    local raw_file="$output_file.raw"
    local check_url="$base_url/channels/ETSChannel/tag"
    local exit_code=0

    rm -f "$output_file" "$raw_file"
    if (
        cd "$ROOT_DIR"
        echo "Running: npx @agentcash/discovery discover $base_url"
        npm_config_yes=true npx @agentcash/discovery discover "$base_url"
        echo "Running: npx @agentcash/discovery check $check_url"
        CHANNEL_API_URL="$check_url" npm_config_yes=true npx @agentcash/discovery check "$check_url"
    ) > "$raw_file" 2>&1; then
        exit_code=0
    else
        exit_code=$?
    fi

    smoke_sanitize_file "$raw_file" "$output_file" || return 1
    [[ -s "$output_file" ]] && cat "$output_file"
    return "$exit_code"
}

smoke_channel_api() {
    local skip_reason
    if skip_reason=$(smoke_channel_api_skip_reason); then
        echo "Channel API smoke skipped: $skip_reason"
        return 0
    fi

    local base_url="http://127.0.0.1:${CHANNEL_API_PORT:-3001}"
    local health_file="$SMOKE_EVIDENCE_DIR/channel-api-health.json"
    local capabilities_file="$SMOKE_EVIDENCE_DIR/channel-api-capabilities.json"
    local x402_file="$SMOKE_EVIDENCE_DIR/channel-api-x402.json"
    local openapi_file="$SMOKE_EVIDENCE_DIR/channel-api-openapi.json"
    local llms_file="$SMOKE_EVIDENCE_DIR/channel-api-llms.txt"
    local agentcash_check_file="$SMOKE_EVIDENCE_DIR/channel-api-agentcash-discovery-check.log"
    local discovery_summary_file="$SMOKE_EVIDENCE_DIR/channel-api-discovery-summary.json"

    smoke_http_get "$base_url/healthz" "$health_file" "200" || return 1
    node - "$health_file" <<'NODE' || return 1
const fs = require("fs");
const body = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
if (body.status !== "ok" || body.service !== "channel-api") {
  throw new Error(`Unexpected Channel API health payload: ${JSON.stringify(body)}`);
}
console.log(`Channel API health ok chainId=${body.chainId}`);
NODE

    smoke_http_get "$base_url/channels/ETSChannel/capabilities" "$capabilities_file" "200" || return 1
    node - "$capabilities_file" "$SMOKE_CONTRACTS_TSV" <<'NODE' || return 1
const fs = require("fs");
const capabilities = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
const contracts = Object.fromEntries(
  fs.readFileSync(process.argv[3], "utf8").trim().split(/\n/).map((line) => line.split("\t")),
);
if (capabilities.channelName !== "ETSChannel") throw new Error(`Unexpected channelName: ${capabilities.channelName}`);
if (capabilities.apiEnabled !== true) throw new Error("Channel API capabilities report apiEnabled=false");
if (BigInt(capabilities.policyRevision || "0") <= 0n) throw new Error("Policy revision is not positive");
if ((capabilities.onchain?.policyPlugin || "").toLowerCase() !== contracts.channelApiPolicy.toLowerCase()) {
  throw new Error("Capabilities policy plugin does not match fresh deployment exports");
}
if (!capabilities.fundingModes?.sponsored?.enabled && !capabilities.fundingModes?.router?.enabled) {
  throw new Error("Capabilities show neither sponsored nor router funding enabled");
}
if (!Array.isArray(capabilities.attribution?.accepted) || capabilities.attribution.accepted.length === 0) {
  throw new Error("Capabilities accepted attribution modes are empty");
}
console.log(`Capabilities ok policyRevision=${capabilities.policyRevision}`);
NODE

    smoke_http_get "$base_url/.well-known/x402" "$x402_file" "200" || return 1
    smoke_http_get "$base_url/openapi.json" "$openapi_file" "200" || return 1
    smoke_http_get "$base_url/llms.txt" "$llms_file" "200" || return 1
    smoke_agentcash_discovery_check "$base_url" "$agentcash_check_file" || return 1
    node - "$x402_file" "$openapi_file" "$llms_file" "$agentcash_check_file" "$discovery_summary_file" <<'NODE' || return 1
const fs = require("fs");
const [x402Path, openapiPath, llmsPath, agentcashPath, summaryPath] = process.argv.slice(2);
const x402 = JSON.parse(fs.readFileSync(x402Path, "utf8"));
const openapi = JSON.parse(fs.readFileSync(openapiPath, "utf8"));
const llms = fs.readFileSync(llmsPath, "utf8");
const agentcash = fs.readFileSync(agentcashPath, "utf8");
const serialized = JSON.stringify({ x402, openapi, llms, agentcash });
const forbidden = /(PRIVATE_KEY|MNEMONIC|SECRET|PAYMENT-SIGNATURE|PAYMENT-AUTHORIZATION|EIP-3009|RAW_AUTHORIZATION|raw authorization|raw_body|raw request|X-Payment:\s)/i;
if (forbidden.test(serialized)) {
  throw new Error("Discovery smoke output contains a payment secret marker");
}
if (!Array.isArray(x402.resources) || !x402.resources.some((resource) => resource.includes("/tx-plan"))) {
  throw new Error("x402 discovery is missing the tx-plan resource");
}
const tagOperation = openapi.paths?.["/channels/{channelRef}/tag"]?.post;
const txPlanOperation = openapi.paths?.["/channels/{channelRef}/tx-plan"]?.post;
for (const [path, operation] of [
  ["/channels/{channelRef}/tag", tagOperation],
  ["/channels/{channelRef}/tx-plan", txPlanOperation],
]) {
  if (!operation) throw new Error(`Discovery smoke missing POST ${path}`);
  const paymentInfo = operation["x-payment-info"];
  if (!paymentInfo) throw new Error(`Discovery smoke missing x-payment-info on POST ${path}`);
  if (!operation.responses?.["402"]) throw new Error(`Discovery smoke missing responses.402 on POST ${path}`);
  const protocol = paymentInfo.protocols?.[0]?.x402;
  if (protocol?.scheme !== "exact") throw new Error("x402 exact protocol metadata missing");
  if (!/^0x[a-fA-F0-9]{40}$/.test(protocol?.payTo || "")) throw new Error("x402 payTo is not an address");
}
if (!/^# ETS Channel API/m.test(llms)) throw new Error("llms.txt is missing the Channel API title");
if (!llms.includes("/openapi.json") || !llms.includes("/.well-known/x402")) {
  throw new Error("llms.txt is missing machine-readable discovery links");
}
if (!llms.includes("/channels/{channelRef}/tag") || !llms.includes("x402 exact")) {
  throw new Error("llms.txt is missing paid route or price summary");
}
const machineReadable = JSON.stringify({ x402, openapi }).toLowerCase();
if (machineReadable.includes("tempo") || machineReadable.includes("mpp")) {
  throw new Error("Machine-readable x402 v1 discovery must not emit MPP or Tempo");
}
const summary = {
  ok: true,
  resourceCount: x402.resources.length,
  network: tagOperation["x-payment-info"].protocols[0].x402.network,
  payTo: tagOperation["x-payment-info"].protocols[0].x402.payTo,
  price: tagOperation["x-payment-info"].price,
  llmsBytes: Buffer.byteLength(llms),
  validator: "npx @agentcash/discovery discover + check",
};
fs.writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
console.log(`x402 discovery ok network=${summary.network} price=${summary.price.amount} llmsBytes=${summary.llmsBytes}`);
NODE
}
