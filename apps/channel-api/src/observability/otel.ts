import { type Span, trace } from "@opentelemetry/api";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace-base";
import { NodeTracerProvider } from "@opentelemetry/sdk-trace-node";
import { SEMRESATTRS_SERVICE_NAME } from "@opentelemetry/semantic-conventions";
import type { ChannelApiConfig } from "../config/index.js";

export const CHANNEL_API_TRACE_NAMESPACE = "channel_api";

export const CHANNEL_API_CORRELATION_ATTRIBUTE_KEYS = {
  requestId: `${CHANNEL_API_TRACE_NAMESPACE}.request_id`,
  operationId: `${CHANNEL_API_TRACE_NAMESPACE}.operation_id`,
  requestHash: `${CHANNEL_API_TRACE_NAMESPACE}.request_hash`,
  channelId: `${CHANNEL_API_TRACE_NAMESPACE}.channel_id`,
  route: `${CHANNEL_API_TRACE_NAMESPACE}.route`,
  action: `${CHANNEL_API_TRACE_NAMESPACE}.action`,
  fundingMode: `${CHANNEL_API_TRACE_NAMESPACE}.funding_mode`,
  attributionMode: `${CHANNEL_API_TRACE_NAMESPACE}.attribution_mode`,
  txHash: `${CHANNEL_API_TRACE_NAMESPACE}.tx_hash`,
  policyRevision: `${CHANNEL_API_TRACE_NAMESPACE}.policy_revision`,
  finalityStatus: `${CHANNEL_API_TRACE_NAMESPACE}.finality_status`,
  status: `${CHANNEL_API_TRACE_NAMESPACE}.status`,
  reason: `${CHANNEL_API_TRACE_NAMESPACE}.reason`,
} as const;

let telemetryInitialized = false;

function parseOtlpHeaders(headerString: string | undefined): Record<string, string> | undefined {
  if (!headerString) {
    return undefined;
  }

  const headers = Object.fromEntries(
    headerString
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0)
      .map((entry) => {
        const separatorIndex = entry.indexOf("=");
        if (separatorIndex === -1) {
          return [entry, ""];
        }

        return [entry.slice(0, separatorIndex).trim(), entry.slice(separatorIndex + 1).trim()];
      }),
  );

  return Object.keys(headers).length > 0 ? headers : undefined;
}

export function initializeOpenTelemetry(config: ChannelApiConfig): void {
  if (telemetryInitialized) {
    return;
  }

  const spanProcessors = config.observability.otelExporterOtlpEndpoint
    ? [
        new BatchSpanProcessor(
          new OTLPTraceExporter({
            url: `${config.observability.otelExporterOtlpEndpoint.replace(/\/$/, "")}/v1/traces`,
            headers: parseOtlpHeaders(config.observability.otelExporterOtlpHeaders),
          }),
        ),
      ]
    : undefined;

  const provider = new NodeTracerProvider({
    resource: resourceFromAttributes({
      [SEMRESATTRS_SERVICE_NAME]: config.observability.otelServiceName,
    }),
    spanProcessors,
  });

  provider.register();
  telemetryInitialized = true;
}

export function getChannelApiTracer() {
  return trace.getTracer("channel-api");
}

export function applyChannelApiCorrelationAttributes(
  span: Span,
  attributes: Partial<Record<keyof typeof CHANNEL_API_CORRELATION_ATTRIBUTE_KEYS, string | number | undefined>>,
): void {
  for (const [key, attributeName] of Object.entries(CHANNEL_API_CORRELATION_ATTRIBUTE_KEYS)) {
    const value = attributes[key as keyof typeof CHANNEL_API_CORRELATION_ATTRIBUTE_KEYS];
    if (value !== undefined) {
      span.setAttribute(attributeName, value);
    }
  }
}
