import { Buffer } from "node:buffer";
import type { IncomingHttpHeaders } from "node:http";
import type { FastifyReply } from "fastify";
import { CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL, type X402PaymentRequiredResponse } from "./registry.js";

export const X402_PAYMENT_REQUIRED_HEADER_NAME = "PAYMENT-REQUIRED";
export const X402_PAYMENT_REQUIRED_STATUS_CODE = 402;

const INBOUND_X402_PAYMENT_HEADER_NAMES = [
  "x-payment",
  "x-payment-signature",
  "payment",
  "payment-authorization",
  "payment-signature",
  "payment-payload",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasNonEmptyHeader(headers: IncomingHttpHeaders, headerName: string): boolean {
  const value = headers[headerName];
  if (Array.isArray(value)) return value.some((entry) => entry.trim().length > 0);
  return typeof value === "string" && value.trim().length > 0;
}

function hasSponsoredRequestSignature(body: unknown): boolean {
  if (!isRecord(body) || !isRecord(body.auth)) return false;
  return typeof body.auth.requestSignature === "string" && body.auth.requestSignature.trim().length > 0;
}

function hasRouterOrX402PaymentMetadata(body: unknown, headers: IncomingHttpHeaders): boolean {
  if (INBOUND_X402_PAYMENT_HEADER_NAMES.some((headerName) => hasNonEmptyHeader(headers, headerName))) {
    return true;
  }

  if (!isRecord(body)) return false;
  return isRecord(body.routerFunding) || isRecord(body.payment) || isRecord(body.x402);
}

export function shouldEmitTagPaymentRequiredResponse(body: unknown, headers: IncomingHttpHeaders): boolean {
  return !hasSponsoredRequestSignature(body) && !hasRouterOrX402PaymentMetadata(body, headers);
}

export function encodePaymentRequiredHeader(paymentRequired: X402PaymentRequiredResponse): string {
  return Buffer.from(JSON.stringify(paymentRequired), "utf8").toString("base64");
}

export function decodePaymentRequiredHeader(header: string): X402PaymentRequiredResponse {
  return JSON.parse(Buffer.from(header, "base64").toString("utf8")) as X402PaymentRequiredResponse;
}

export function sendPaymentRequiredResponse(
  reply: FastifyReply,
  paymentRequired: X402PaymentRequiredResponse,
): FastifyReply {
  return reply
    .status(X402_PAYMENT_REQUIRED_STATUS_CODE)
    .header("cache-control", CHANNEL_API_X402_PAYMENT_REQUIRED_CACHE_CONTROL)
    .header(X402_PAYMENT_REQUIRED_HEADER_NAME, encodePaymentRequiredHeader(paymentRequired))
    .send(paymentRequired);
}
