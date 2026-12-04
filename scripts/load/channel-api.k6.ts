import { check, fail, sleep } from "k6";
import exec from "k6/execution";
import http from "k6/http";
import { Counter, Gauge, Rate, Trend } from "k6/metrics";

const DEFAULT_STEADY_RPM = 200;
const DEFAULT_BURST_RPM = 600;
const DEFAULT_TAG_P95_API_MS = 400;
const DEFAULT_ERROR_RATE_MAX = 0.01;
const DEFAULT_STEADY_DURATION_SECONDS = 300;
const DEFAULT_BURST_DURATION_SECONDS = 60;
const DEFAULT_CONTENTION_DURATION_SECONDS = 60;
const DEFAULT_ATTEST_DURATION_SECONDS = 60;
const PHASE_GAP_SECONDS = 30;

const targetSustainedRpm = intEnv("CHANNEL_API_LOAD_SUSTAINED_RPM", DEFAULT_STEADY_RPM);
const targetBurstRpm = intEnv("CHANNEL_API_LOAD_BURST_RPM", DEFAULT_BURST_RPM);
const tagP95ApiMs = intEnv("CHANNEL_API_LOAD_TAG_P95_API_MS", DEFAULT_TAG_P95_API_MS);
const maxErrorRate = numberEnv("CHANNEL_API_LOAD_MAX_ERROR_RATE", DEFAULT_ERROR_RATE_MAX);
const steadyDurationSeconds = durationEnvSeconds("CHANNEL_API_LOAD_STEADY_DURATION", DEFAULT_STEADY_DURATION_SECONDS);
const burstDurationSeconds = durationEnvSeconds("CHANNEL_API_LOAD_BURST_DURATION", DEFAULT_BURST_DURATION_SECONDS);
const contentionDurationSeconds = durationEnvSeconds(
  "CHANNEL_API_LOAD_CONTENTION_DURATION",
  DEFAULT_CONTENTION_DURATION_SECONDS,
);
const attestDurationSeconds = durationEnvSeconds("CHANNEL_API_LOAD_ATTEST_DURATION", DEFAULT_ATTEST_DURATION_SECONDS);
const sponsoredShare = clamp(numberEnv("CHANNEL_API_LOAD_SPONSORED_SHARE", 0.5), 0, 1);
const sponsoredSteadyRpm = Math.round(targetSustainedRpm * sponsoredShare);
const routerSteadyRpm = targetSustainedRpm - sponsoredSteadyRpm;
const sponsoredBurstRpm = Math.round(targetBurstRpm * sponsoredShare);
const routerBurstRpm = targetBurstRpm - sponsoredBurstRpm;
const contentionRpm = intEnv("CHANNEL_API_LOAD_CONTENTION_RPM", Math.max(60, targetSustainedRpm));
const attestRpm = intEnv("CHANNEL_API_LOAD_ATTEST_RPM", Math.max(120, Math.floor(targetSustainedRpm / 2)));
const metricsSampleSeconds = intEnv("CHANNEL_API_LOAD_METRICS_SAMPLE_SECONDS", 15);
const totalDurationSeconds =
  steadyDurationSeconds +
  PHASE_GAP_SECONDS +
  burstDurationSeconds +
  PHASE_GAP_SECONDS +
  contentionDurationSeconds +
  PHASE_GAP_SECONDS +
  attestDurationSeconds;

const fixturePath = stringEnv("CHANNEL_API_LOAD_FIXTURE", "");
const fixture = fixturePath ? JSON.parse(open(fixturePath)) : null;

const apiTimeMs = new Trend("channel_api_load_api_time_ms", true);
const chainConfirmationMs = new Trend("channel_api_load_chain_confirmation_ms", true);
const chainFinalizationMs = new Trend("channel_api_load_chain_finalization_ms", true);
const requestCounter = new Counter("channel_api_load_requests_total");
const errorCounter = new Counter("channel_api_load_error_total");
const errorRate = new Rate("channel_api_load_error_rate");
const watcherLagSeconds = new Gauge("channel_api_load_watcher_lag_seconds");
const stuckOperations = new Gauge("channel_api_load_operations_stuck_total");

const scenarios = {};
addArrivalScenario(scenarios, "sponsored_steady", "sponsoredTag", sponsoredSteadyRpm, 0, steadyDurationSeconds);
addArrivalScenario(scenarios, "router_steady", "routerPlan", routerSteadyRpm, 0, steadyDurationSeconds);
addArrivalScenario(
  scenarios,
  "sponsored_burst",
  "sponsoredTag",
  sponsoredBurstRpm,
  steadyDurationSeconds + PHASE_GAP_SECONDS,
  burstDurationSeconds,
);
addArrivalScenario(
  scenarios,
  "router_burst",
  "routerPlan",
  routerBurstRpm,
  steadyDurationSeconds + PHASE_GAP_SECONDS,
  burstDurationSeconds,
);
addArrivalScenario(
  scenarios,
  "idempotency_contention",
  "idempotencyContention",
  contentionRpm,
  steadyDurationSeconds + PHASE_GAP_SECONDS + burstDurationSeconds + PHASE_GAP_SECONDS,
  contentionDurationSeconds,
);
addArrivalScenario(
  scenarios,
  "attestation_throughput",
  "attestationThroughput",
  attestRpm,
  steadyDurationSeconds +
    PHASE_GAP_SECONDS +
    burstDurationSeconds +
    PHASE_GAP_SECONDS +
    contentionDurationSeconds +
    PHASE_GAP_SECONDS,
  attestDurationSeconds,
);

if (stringEnv("CHANNEL_API_LOAD_DISABLE_METRICS_SAMPLER", "0") !== "1") {
  scenarios.metrics_sampler = {
    executor: "constant-vus",
    exec: "metricsSampler",
    vus: 1,
    duration: `${totalDurationSeconds + metricsSampleSeconds}s`,
    gracefulStop: "5s",
    tags: { phase: "metrics", route: "metrics" },
  };
}

export const options = {
  scenarios,
  summaryTrendStats: ["avg", "min", "med", "p(90)", "p(95)", "p(99)", "max"],
  thresholds: {
    "channel_api_load_api_time_ms{route:tag}": [`p(95)<${tagP95ApiMs}`],
    channel_api_load_error_rate: [`rate<${maxErrorRate}`],
    "channel_api_load_requests_total{phase:steady}": [
      `count>=${Math.floor((targetSustainedRpm * steadyDurationSeconds) / 60)}`,
    ],
    "channel_api_load_requests_total{phase:burst}": [
      `count>=${Math.floor((targetBurstRpm * burstDurationSeconds) / 60)}`,
    ],
    http_req_failed: [`rate<${maxErrorRate}`],
  },
};

export function setup() {
  if (!fixture) {
    fail("Set CHANNEL_API_LOAD_FIXTURE to a local JSON fixture file with real staging request bodies.");
  }

  const baseUrls = parseList(stringEnv("CHANNEL_API_BASE_URLS", stringEnv("CHANNEL_API_BASE_URL", ""))).map(trimSlash);
  if (baseUrls.length === 0) {
    fail("Set CHANNEL_API_BASE_URLS to a comma-separated list of Channel API instance or load-balancer URLs.");
  }

  const topology = stringEnv("CHANNEL_API_LOAD_TOPOLOGY", "direct-instances");
  const expectedInstances = intEnv("CHANNEL_API_EXPECTED_INSTANCES", 2);
  if (topology !== "load-balancer" && baseUrls.length < expectedInstances) {
    fail(
      `Expected at least ${expectedInstances} API instance URLs for direct multi-instance validation; got ${baseUrls.length}.`,
    );
  }

  requireFixtures("sponsored", fixture.sponsored, sponsoredSteadyRpm + sponsoredBurstRpm > 0);
  requireFixtures("router", fixture.router, routerSteadyRpm + routerBurstRpm > 0);
  requireFixtures("attestations", fixture.attestations, attestRpm > 0);

  const metricsUrls = parseList(
    stringEnv("CHANNEL_API_METRICS_URLS", baseUrls.map((baseUrl) => `${baseUrl}/metrics`).join(",")),
  );
  const skipReadyz = stringEnv("CHANNEL_API_LOAD_SKIP_READYZ", "0") === "1";
  if (!skipReadyz) {
    for (const baseUrl of baseUrls) {
      const response = http.get(`${baseUrl}/readyz`, { tags: { route: "ready", phase: "setup" } });
      if (response.status !== 200) {
        fail(`Readiness check failed for ${baseUrl}: HTTP ${response.status}`);
      }
      const body = safeJson(response);
      if (body?.status !== "ready") {
        fail(`Readiness check for ${baseUrl} returned status ${String(body?.status)}`);
      }
    }
  }

  return {
    baseUrls,
    metricsUrls,
    fixture,
    target: {
      burstDurationSeconds,
      expectedInstances,
      maxErrorRate,
      steadyDurationSeconds,
      tagP95ApiMs,
      targetBurstRpm,
      targetSustainedRpm,
      topology,
    },
  };
}

export function sponsoredTag(data) {
  const item = selectFixture(data.fixture.sponsored);
  const response = postChannelRoute(
    data,
    "tag",
    item,
    "/tag",
    bodyFor(item),
    uniqueIdempotencyKey("sponsored", item),
    [200, 202],
  );
  maybePollFinality(data, response.body, { funding_mode: "sponsored", route: "operations_get" });
}

export function routerPlan(data) {
  const item = selectFixture(data.fixture.router);
  const response = postChannelRoute(
    data,
    "tx_plan",
    item,
    "/tx-plan",
    bodyFor(item),
    uniqueIdempotencyKey("router", item),
    [200],
  );
  maybePollFinality(data, response.body, { funding_mode: "router", route: "operations_get" });
}

export function idempotencyContention(data) {
  const item = data.fixture.hotKeys?.sponsored ?? data.fixture.sponsored[0];
  const key = item.idempotencyKey ?? stringEnv("CHANNEL_API_HOT_IDEMPOTENCY_KEY", "channel-api-k6-hot-key");
  postChannelRoute(data, "tag", item, "/tag", bodyFor(item), key, [200, 202]);
}

export function attestationThroughput(data) {
  const item = selectFixture(data.fixture.attestations);
  const operationId = item.operationId;
  if (!operationId) fail("Attestation fixture item is missing operationId.");
  const path = `/operations/${encodeURIComponent(operationId)}/attest`;
  apiRequest(data, "POST", path, bodyFor(item), "operations_attest", uniqueIdempotencyKey("attest", item), [200], {
    funding_mode: "router",
  });
}

export function metricsSampler(data) {
  if (data.metricsUrls.length === 0) {
    sleep(metricsSampleSeconds);
    return;
  }

  for (const metricsUrl of data.metricsUrls) {
    const response = http.get(metricsUrl, { tags: { route: "metrics", phase: "metrics" } });
    if (response.status !== 200) {
      recordError("metrics", response, "metrics");
      continue;
    }
    const instance = metricsUrl.replace(/^https?:\/\//, "").split("/")[0];
    const lag = prometheusValue(response.body, "channel_api_operation_watcher_lag_seconds");
    if (lag !== null) watcherLagSeconds.add(lag, { instance });

    for (const status of ["planned", "external_submitted", "submitted", "confirmed"]) {
      const count = prometheusValue(response.body, "channel_api_operations_stuck_total", { status });
      if (count !== null) stuckOperations.add(count, { instance, status });
    }
  }

  sleep(metricsSampleSeconds);
}

export function handleSummary(data) {
  const report = buildReport(data);
  const outputBase = stringEnv("CHANNEL_API_LOAD_REPORT_BASENAME", "channel-api-load-report");
  return {
    stdout: renderConsole(report),
    [`${outputBase}.json`]: `${JSON.stringify(report, null, 2)}\n`,
    [`${outputBase}.md`]: renderMarkdown(report),
  };
}

function postChannelRoute(data, route, item, suffix, body, idempotencyKey, expectedStatuses) {
  const channelRef = item.channelRef ?? data.fixture.channelRef ?? stringEnv("CHANNEL_API_CHANNEL_REF", "");
  if (!channelRef)
    fail(`Missing channelRef for ${route}; set fixture.channelRef, item.channelRef, or CHANNEL_API_CHANNEL_REF.`);
  const path = `/channels/${encodeURIComponent(channelRef)}${suffix}`;
  return apiRequest(data, "POST", path, body, route, idempotencyKey, expectedStatuses, {
    funding_mode: route === "tx_plan" ? "router" : "sponsored",
  });
}

function apiRequest(data, method, path, body, route, idempotencyKey, expectedStatuses, extraTags = {}) {
  const selected = selectBaseUrl(data.baseUrls);
  const phase = scenarioPhase();
  const tags = {
    ...extraTags,
    api_instance: selected.name,
    phase,
    route,
    scenario: exec.scenario.name,
  };
  const headers = {
    "Content-Type": "application/json",
    "X-Request-Id": requestId(route),
  };
  if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;

  const response = http.request(method, `${selected.baseUrl}${path}`, body ? JSON.stringify(body) : null, {
    headers,
    tags,
  });
  apiTimeMs.add(response.timings.duration, tags);
  requestCounter.add(1, tags);

  const accepted = expectedStatuses.includes(response.status);
  errorRate.add(!accepted, tags);
  if (!accepted) recordError(route, response, phase);
  check(response, {
    [`${route} returned expected status`]: () => accepted,
  });

  return { body: safeJson(response), response };
}

function maybePollFinality(data, responseBody, tags) {
  if (stringEnv("CHANNEL_API_LOAD_TRACK_FINALITY", "0") !== "1") return;
  if (!responseBody?.operationId) return;
  if (Math.random() > numberEnv("CHANNEL_API_LOAD_FINALITY_SAMPLE_RATE", 0.05)) return;

  const startedAt = Date.now();
  let confirmed = false;
  const timeoutMs = intEnv("CHANNEL_API_LOAD_FINALITY_TIMEOUT_MS", 120000);
  const pollSeconds = numberEnv("CHANNEL_API_LOAD_FINALITY_POLL_SECONDS", 2);
  while (Date.now() - startedAt < timeoutMs) {
    const result = apiRequest(
      data,
      "GET",
      `/operations/${encodeURIComponent(responseBody.operationId)}`,
      null,
      "operations_get",
      null,
      [200],
      tags,
    );
    const finality = result.body?.finality?.status;
    const status = result.body?.status;
    if (!confirmed && (finality === "confirmed" || finality === "finalized" || status === "confirmed")) {
      chainConfirmationMs.add(Date.now() - startedAt, tags);
      confirmed = true;
    }
    if (finality === "finalized" || status === "completed") {
      chainFinalizationMs.add(Date.now() - startedAt, tags);
      return;
    }
    sleep(pollSeconds);
  }
}

function recordError(route, response, phase) {
  const body = safeJson(response);
  const code = body?.code ?? `HTTP_${response.status}`;
  const statusClass = `${Math.floor(response.status / 100)}xx`;
  errorCounter.add(1, {
    code,
    phase,
    route,
    status: String(response.status),
    status_class: statusClass,
  });
}

function selectFixture(items) {
  if (!Array.isArray(items) || items.length === 0) fail(`No fixture items available for ${exec.scenario.name}.`);
  return items[exec.scenario.iterationInTest % items.length];
}

function bodyFor(item) {
  if (item.body) return item.body;
  if (item.request && item.payload && item.auth) {
    return { auth: item.auth, payload: item.payload, request: item.request };
  }
  if (item.request && item.payload) {
    return { payload: item.payload, request: item.request };
  }
  if (item.txHash) return { txHash: item.txHash };
  fail(`Fixture item for ${exec.scenario.name} is missing a body.`);
}

function uniqueIdempotencyKey(prefix, item) {
  if (item.idempotencyKey) return item.idempotencyKey;
  const base = item.idempotencyKeyPrefix ?? `${prefix}-${exec.scenario.name}`;
  return `${base}-${exec.scenario.iterationInTest}-${exec.vu.idInTest}`;
}

function requestId(route) {
  return `k6-${route}-${exec.scenario.name}-${exec.scenario.iterationInTest}-${exec.vu.idInTest}`;
}

function selectBaseUrl(baseUrls) {
  const index = (exec.scenario.iterationInTest + exec.vu.idInTest) % baseUrls.length;
  return { baseUrl: baseUrls[index], name: `instance-${index + 1}` };
}

function scenarioPhase() {
  const name = exec.scenario.name;
  if (name.includes("steady")) return "steady";
  if (name.includes("burst")) return "burst";
  if (name.includes("contention")) return "contention";
  if (name.includes("attestation")) return "attestation";
  return name;
}

function safeJson(response) {
  try {
    return response.json();
  } catch (_error) {
    return null;
  }
}

function prometheusValue(text, metricName, labels = {}) {
  for (const line of String(text).split("\n")) {
    if (line.startsWith("#")) continue;
    if (!(line.startsWith(`${metricName} `) || line.startsWith(`${metricName}{`))) continue;
    const [sample, rawValue] = line.trim().split(/\s+/, 2);
    if (!prometheusLabelsMatch(sample, labels)) continue;
    const value = Number(rawValue);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

function prometheusLabelsMatch(sample, labels) {
  const entries = Object.entries(labels);
  if (entries.length === 0) return true;
  const labelText = sample.match(/\{(.+)\}$/)?.[1] ?? "";
  for (const [name, expected] of entries) {
    const match = labelText.match(new RegExp(`${name}="([^"]*)"`));
    if (!match || match[1] !== expected) return false;
  }
  return true;
}

function buildReport(data) {
  const thresholds = collectThresholds(data.metrics);
  const failedThresholds = thresholds.filter((threshold) => !threshold.ok);
  return {
    generatedAt: new Date().toISOString(),
    result: failedThresholds.length === 0 ? "pass" : "fail",
    targets: {
      burstDurationSeconds,
      burstRpm: targetBurstRpm,
      errorRateMax: maxErrorRate,
      expectedInstances: intEnv("CHANNEL_API_EXPECTED_INSTANCES", 2),
      steadyDurationSeconds,
      sustainedRpm: targetSustainedRpm,
      tagP95ApiMs,
    },
    latency: metricFamily(data.metrics, "channel_api_load_api_time_ms"),
    chainTiming: [
      ...metricFamily(data.metrics, "channel_api_load_chain_confirmation_ms"),
      ...metricFamily(data.metrics, "channel_api_load_chain_finalization_ms"),
    ],
    throughput: metricFamily(data.metrics, "channel_api_load_requests_total"),
    errorRate: metricFamily(data.metrics, "channel_api_load_error_rate"),
    errorBuckets: metricFamily(data.metrics, "channel_api_load_error_total"),
    backlogAndLag: [
      ...metricFamily(data.metrics, "channel_api_load_watcher_lag_seconds"),
      ...metricFamily(data.metrics, "channel_api_load_operations_stuck_total"),
    ],
    thresholds,
  };
}

function collectThresholds(metrics) {
  const rows = [];
  for (const [name, metric] of Object.entries(metrics)) {
    for (const [expression, threshold] of Object.entries(metric.thresholds ?? {})) {
      rows.push({ expression, metric: name, ok: threshold.ok });
    }
  }
  return rows;
}

function metricFamily(metrics, family) {
  return Object.entries(metrics)
    .filter(([name]) => name === family || name.startsWith(`${family}{`))
    .map(([name, metric]) => ({
      series: name,
      values: metric.values,
    }));
}

function renderConsole(report) {
  const tagSeries = report.latency.find((entry) => entry.series.includes("route:tag")) ?? report.latency[0];
  const p95 = tagSeries?.values?.["p(95)"];
  const p99 = tagSeries?.values?.["p(99)"];
  const errorRateValue = report.errorRate[0]?.values?.rate;
  return [
    "",
    `Channel API load result: ${report.result.toUpperCase()}`,
    `Targets: ${report.targets.sustainedRpm} rpm sustained, ${report.targets.burstRpm} rpm burst, /tag p95 < ${report.targets.tagP95ApiMs}ms`,
    `/tag API latency: p95=${formatValue(p95)}ms p99=${formatValue(p99)}ms`,
    `Error rate: ${formatValue(errorRateValue)}`,
    `Thresholds failed: ${report.thresholds.filter((threshold) => !threshold.ok).length}`,
    "",
  ].join("\n");
}

function renderMarkdown(report) {
  return [
    "# Channel API Load Report",
    "",
    `Generated: ${report.generatedAt}`,
    "",
    `Result: **${report.result.toUpperCase()}**`,
    "",
    "## Targets",
    "",
    `- Sustained: ${report.targets.sustainedRpm} rpm for ${report.targets.steadyDurationSeconds}s`,
    `- Burst: ${report.targets.burstRpm} rpm for ${report.targets.burstDurationSeconds}s`,
    `- /tag API p95: < ${report.targets.tagP95ApiMs}ms`,
    `- Error rate: < ${report.targets.errorRateMax}`,
    `- Expected API instances: ${report.targets.expectedInstances}`,
    "",
    "## API Latency",
    "",
    table(["series", "count", "p50", "p95", "p99", "max"], trendRows(report.latency)),
    "",
    "## Throughput",
    "",
    table(["series", "count", "rate"], counterRows(report.throughput)),
    "",
    "## Errors",
    "",
    table(["series", "count", "rate"], counterRows([...report.errorBuckets, ...report.errorRate])),
    "",
    "## Backlog And Lag",
    "",
    table(["series", "value", "max"], gaugeRows(report.backlogAndLag)),
    "",
    "## Chain Timing",
    "",
    table(["series", "count", "p50", "p95", "p99", "max"], trendRows(report.chainTiming)),
    "",
    "## Thresholds",
    "",
    table(
      ["status", "metric", "expression"],
      report.thresholds.map((threshold) => [threshold.ok ? "pass" : "fail", threshold.metric, threshold.expression]),
    ),
    "",
  ].join("\n");
}

function trendRows(entries) {
  return entries.map((entry) => [
    entry.series,
    formatValue(entry.values?.count),
    formatValue(entry.values?.med),
    formatValue(entry.values?.["p(95)"]),
    formatValue(entry.values?.["p(99)"]),
    formatValue(entry.values?.max),
  ]);
}

function counterRows(entries) {
  return entries.map((entry) => [entry.series, formatValue(entry.values?.count), formatValue(entry.values?.rate)]);
}

function gaugeRows(entries) {
  return entries.map((entry) => [entry.series, formatValue(entry.values?.value), formatValue(entry.values?.max)]);
}

function table(headers, rows) {
  if (rows.length === 0) return "_No samples captured._";
  return [
    `| ${headers.join(" | ")} |`,
    `| ${headers.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.join(" | ")} |`),
  ].join("\n");
}

function formatValue(value) {
  if (value === undefined || value === null) return "n/a";
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(3);
  return String(value);
}

function requireFixtures(name, items, required) {
  if (!required) return;
  if (!Array.isArray(items) || items.length === 0) {
    fail(`Fixture file must include a non-empty ${name} array for the enabled scenarios.`);
  }
}

function addArrivalScenario(target, name, execName, rpm, startSeconds, durationSeconds) {
  if (rpm <= 0 || durationSeconds <= 0) return;
  const vus = intEnv("CHANNEL_API_LOAD_PREALLOCATED_VUS", Math.max(20, Math.ceil(rpm / 6)));
  target[name] = {
    executor: "constant-arrival-rate",
    exec: execName,
    rate: rpm,
    timeUnit: "1m",
    duration: `${durationSeconds}s`,
    preAllocatedVUs: vus,
    maxVUs: intEnv("CHANNEL_API_LOAD_MAX_VUS", Math.max(vus * 2, vus + 10)),
    startTime: `${startSeconds}s`,
    gracefulStop: "10s",
  };
}

function parseList(value) {
  return String(value)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

function trimSlash(value) {
  return value.replace(/\/+$/, "");
}

function stringEnv(name, fallback) {
  return __ENV[name] === undefined || __ENV[name] === "" ? fallback : __ENV[name];
}

function intEnv(name, fallback) {
  const value = Number.parseInt(stringEnv(name, String(fallback)), 10);
  return Number.isFinite(value) ? value : fallback;
}

function numberEnv(name, fallback) {
  const value = Number.parseFloat(stringEnv(name, String(fallback)));
  return Number.isFinite(value) ? value : fallback;
}

function durationEnvSeconds(name, fallbackSeconds) {
  return parseDurationSeconds(stringEnv(name, `${fallbackSeconds}s`), fallbackSeconds);
}

function parseDurationSeconds(value, fallbackSeconds) {
  const match = String(value)
    .trim()
    .match(/^(\d+(?:\.\d+)?)(ms|s|m|h)?$/);
  if (!match) return fallbackSeconds;
  const amount = Number.parseFloat(match[1]);
  const unit = match[2] ?? "s";
  if (unit === "ms") return Math.ceil(amount / 1000);
  if (unit === "m") return Math.ceil(amount * 60);
  if (unit === "h") return Math.ceil(amount * 3600);
  return Math.ceil(amount);
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}
