import { type Span, SpanStatusCode, context, trace } from "@opentelemetry/api";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { type ChannelApiRouteMetric, incrementChannelApiRequest, observeChannelApiRequestDuration } from "./metrics.js";
import { applyChannelApiCorrelationAttributes, getChannelApiTracer } from "./otel.js";

const requestSpanSymbol = Symbol("channelApiRequestSpan");
const requestStateSymbol = Symbol("channelApiRequestState");

type TracedRequest = FastifyRequest & {
  [requestSpanSymbol]?: Span;
  [requestStateSymbol]?: ChannelApiRequestState;
};

export interface ChannelApiRequestTelemetryAttributes {
  requestId?: string | number;
  operationId?: string;
  requestHash?: string;
  channelId?: string;
  route?: ChannelApiRouteMetric;
  action?: string;
  fundingMode?: string;
  attributionMode?: string;
  txHash?: string;
  policyRevision?: string;
  finalityStatus?: string;
  status?: string;
  reason?: string;
}

interface ChannelApiRequestState {
  startedAtMs: number;
  attributes: ChannelApiRequestTelemetryAttributes;
  error?: unknown;
}

function getRequestState(request: FastifyRequest): ChannelApiRequestState | undefined {
  return (request as TracedRequest)[requestStateSymbol];
}

function ensureRequestState(request: FastifyRequest): ChannelApiRequestState {
  const tracedRequest = request as TracedRequest;
  tracedRequest[requestStateSymbol] ??= {
    startedAtMs: Date.now(),
    attributes: { requestId: request.id },
  };
  return tracedRequest[requestStateSymbol]!;
}

function getMetricStatusLabel(statusCode: number): string {
  if (statusCode >= 500) return "5xx";
  if (statusCode >= 400) return "4xx";
  if (statusCode >= 300) return "3xx";
  if (statusCode >= 200) return "2xx";
  return "other";
}

export function registerChannelApiRequestTracing(app: FastifyInstance<any, any, any, any>): void {
  app.addHook("onRequest", async (request) => {
    const span = getChannelApiTracer().startSpan("channel_api.request");
    const tracedRequest = request as TracedRequest;
    tracedRequest[requestSpanSymbol] = span;
    tracedRequest[requestStateSymbol] = {
      startedAtMs: Date.now(),
      attributes: { requestId: request.id },
    };

    span.setAttribute("http.request.method", request.method);
    span.setAttribute("url.path", request.url);
    applyChannelApiCorrelationAttributes(span, { requestId: request.id });
  });

  app.addHook("onError", async (request, _reply, error) => {
    const span = (request as TracedRequest)[requestSpanSymbol];
    if (!span) {
      return;
    }

    setRequestError(request, error);
    span.recordException(error);
    span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
    setRequestTelemetryAttributes(request, {
      reason: error.message,
      status: "internal_error",
    });
  });

  app.addHook("onResponse", async (request, reply) => {
    const tracedRequest = request as TracedRequest;
    const span = tracedRequest[requestSpanSymbol];
    const state = tracedRequest[requestStateSymbol];
    if (!span) {
      return;
    }

    span.setAttribute("http.response.status_code", reply.statusCode);
    span.setStatus({ code: reply.statusCode >= 500 ? SpanStatusCode.ERROR : SpanStatusCode.OK });
    span.end();
    delete tracedRequest[requestSpanSymbol];

    if (state) {
      const durationSeconds = (Date.now() - state.startedAtMs) / 1000;
      const route = state.attributes.route ?? "unknown";
      const fundingMode = state.attributes.fundingMode ?? "unknown";
      const attributionMode = state.attributes.attributionMode ?? "unknown";
      const status = state.attributes.status ?? getMetricStatusLabel(reply.statusCode);

      incrementChannelApiRequest({
        route,
        fundingMode,
        attributionMode,
        status,
      });
      observeChannelApiRequestDuration(route, "request", durationSeconds);

      const logger =
        reply.statusCode >= 500
          ? request.server.log.error.bind(request.server.log)
          : reply.statusCode >= 400
            ? request.server.log.warn.bind(request.server.log)
            : request.server.log.info.bind(request.server.log);
      logger(
        buildRequestLogContext(request, {
          durationMs: Math.round(durationSeconds * 1000),
          ...(reply.statusCode >= 500 && state.attributes.reason && state.error ? { err: state.error } : {}),
          httpStatus: reply.statusCode,
        }),
        "Channel API request completed",
      );
    }

    delete tracedRequest[requestStateSymbol];
  });
}

export function buildRequestLogContext(
  request: FastifyRequest,
  extraFields: Record<string, unknown> = {},
): Record<string, unknown> {
  const state = getRequestState(request);
  return {
    requestId: request.id,
    ...state?.attributes,
    ...extraFields,
  };
}

export function setRequestError(request: FastifyRequest, error: unknown): void {
  ensureRequestState(request).error = error;
}

export function setRequestCorrelationAttributes(
  request: FastifyRequest,
  attributes: Partial<ChannelApiRequestTelemetryAttributes>,
): void {
  setRequestTelemetryAttributes(request, attributes);
}

export function setRequestTelemetryAttributes(
  request: FastifyRequest,
  attributes: Partial<ChannelApiRequestTelemetryAttributes>,
): void {
  const state = ensureRequestState(request);
  state.attributes = {
    ...state.attributes,
    ...attributes,
  };

  const span = (request as TracedRequest)[requestSpanSymbol];
  if (!span) {
    return;
  }

  applyChannelApiCorrelationAttributes(span, state.attributes);
}

export async function withRequestStageSpan<T>(
  request: FastifyRequest,
  stage: string,
  run: () => Promise<T> | T,
  attributes: Partial<ChannelApiRequestTelemetryAttributes> = {},
): Promise<T> {
  const rootSpan = (request as TracedRequest)[requestSpanSymbol];
  const state = ensureRequestState(request);
  const parentContext = rootSpan ? trace.setSpan(context.active(), rootSpan) : context.active();
  const span = getChannelApiTracer().startSpan(`channel_api.${stage}`, undefined, parentContext);
  const startedAtMs = Date.now();

  span.setAttribute(`${"channel_api"}.stage`, stage);
  applyChannelApiCorrelationAttributes(span, {
    ...state.attributes,
    ...attributes,
  });

  try {
    const result = await run();
    span.setStatus({ code: SpanStatusCode.OK });
    return result;
  } catch (error) {
    span.recordException(error as Error);
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: error instanceof Error ? error.message : String(error),
    });
    throw error;
  } finally {
    span.end();
    observeChannelApiRequestDuration(state.attributes.route ?? "unknown", stage, (Date.now() - startedAtMs) / 1000);
  }
}
