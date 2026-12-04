import { randomBytes } from "node:crypto";

export function idempotencyKey(prefix: string): string {
  return `channel-api-e2e-${prefix}-${Date.now()}-${cryptoRandomHex(6)}`;
}

export function idempotencyKeyForRequest(method: string, pathName: string): string {
  return `channel-api-e2e-${method.toLowerCase()}-${pathName.replace(/[^a-zA-Z0-9]+/g, "-")}-${cryptoRandomHex(4)}`;
}

export function cryptoRandomHex(bytes: number): string {
  return randomBytes(bytes).toString("hex");
}

export async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
