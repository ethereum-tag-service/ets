import type { Config } from "./types.ts";
import { idempotencyKeyForRequest } from "./utils.ts";

export interface ChannelApiE2ERawResponse {
  body: unknown;
  headers: Headers;
  status: number;
  text: string;
}

export class ChannelApiE2EHttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: unknown,
  ) {
    super(`Channel API returned HTTP ${status}`);
  }
}

export async function apiGet<T>(config: Config, pathName: string): Promise<T> {
  return await apiRequest<T>(config, "GET", pathName);
}

export async function apiPost<T>(
  config: Config,
  pathName: string,
  input: { body: unknown; idempotencyKey?: string },
): Promise<T> {
  return await apiRequest<T>(config, "POST", pathName, input.body, input.idempotencyKey);
}

export async function apiPostRaw(
  config: Config,
  pathName: string,
  input: { body: unknown; idempotencyKey?: string },
): Promise<ChannelApiE2ERawResponse> {
  return await apiRequestRaw(config, "POST", pathName, input.body, input.idempotencyKey);
}

async function apiRequest<T>(
  config: Config,
  method: "GET" | "POST",
  pathName: string,
  body?: unknown,
  idempotencyKey?: string,
): Promise<T> {
  const raw = await apiRequestRaw(config, method, pathName, body, idempotencyKey);
  if (raw.status < 200 || raw.status >= 300) throw new ChannelApiE2EHttpError(raw.status, raw.body);
  return raw.body as T;
}

async function apiRequestRaw(
  config: Config,
  method: "GET" | "POST",
  pathName: string,
  body?: unknown,
  idempotencyKey?: string,
): Promise<ChannelApiE2ERawResponse> {
  const headers: Record<string, string> = {
    Accept: "application/json",
    "Content-Type": "application/json",
    "X-Request-Id": idempotencyKey ?? idempotencyKeyForRequest(method, pathName),
  };
  if (idempotencyKey) headers["X-Idempotency-Key"] = idempotencyKey;

  const response = await fetch(`${config.apiBaseUrl}${pathName}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  const parsed = text ? JSON.parse(text) : null;
  return {
    body: parsed,
    headers: response.headers,
    status: response.status,
    text,
  };
}
