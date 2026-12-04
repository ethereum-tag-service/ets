import { throwChannelApiError } from "@ethereum-tag-service/channel-api-types";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { IdempotencyConflictError } from "../repositories/operations.js";

export const IDEMPOTENCY_HEADER_NAME = "x-idempotency-key";

export class MissingIdempotencyKeyError extends Error {
  constructor() {
    super("X-Idempotency-Key is required");
    this.name = "MissingIdempotencyKeyError";
  }
}

interface ChannelApiRouteConfig {
  channelApi?: {
    requireIdempotencyKey?: boolean;
  };
}

function routeRequiresIdempotencyKey(request: FastifyRequest): boolean {
  if (request.method !== "POST") {
    return false;
  }

  const routeOptions = request.routeOptions as { config?: ChannelApiRouteConfig } | undefined;
  return routeOptions?.config?.channelApi?.requireIdempotencyKey === true;
}

export function registerChannelApiIdempotencyHook(app: FastifyInstance<any, any, any, any>): void {
  app.addHook("preHandler", async (request) => {
    if (routeRequiresIdempotencyKey(request)) {
      requireIdempotencyKey(request);
    }
  });
}

export function requireIdempotencyKey(request: Pick<FastifyRequest, "headers"> & { id?: string }): string {
  const value = request.headers[IDEMPOTENCY_HEADER_NAME];
  if (typeof value !== "string" || value.trim().length === 0) {
    throwChannelApiError({
      code: "BAD_REQUEST",
      message: "X-Idempotency-Key is required",
      requestId: request.id ?? "missing-idempotency-key",
      reason: { header: IDEMPOTENCY_HEADER_NAME },
    });
  }

  return value.trim();
}

export function isIdempotencyConflictError(error: unknown): error is IdempotencyConflictError {
  return error instanceof IdempotencyConflictError;
}
