/**
 * Reads a GraphQL-over-HTTP request: GET with `?query=&variables=&operationName=`,
 * or POST with an `application/json` body. A batched (array) body is refused:
 * each item would be a separate billed gateway query.
 */

import { EndpointError } from "./http.js";

/**
 * Largest POST body, and largest GET `variables`, accepted.
 * @internal
 */
export const MAX_BODY_BYTES = 64 * 1024;
/** Deepest nesting of objects and arrays inside `variables`. */
const MAX_VARIABLES_DEPTH = 32;

interface GraphqlPayload {
  query: string;
  variables: Record<string, unknown> | null;
  operationName: string | null;
}

const encoder = new TextEncoder();

export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/** Reads the body as text, refusing more than `max` bytes without buffering past it. */
async function readCapped(request: Request, max: number): Promise<string> {
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > max) throw tooLarge();
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

function tooLarge(): EndpointError {
  return new EndpointError("query_too_large", `The request body is over ${MAX_BODY_BYTES / 1024} KB.`);
}

function badRequest(message: string): EndpointError {
  return new EndpointError("bad_request", message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Longest number literal accepted, in characters; longer ones are refused before any other work.
 * @internal
 */
export const MAX_NUMBER_LITERAL = 400;
/** A JSON number literal at a position (sticky): sign, integer digits, fraction digits, exponent. */
const NUMBER_TOKEN = /-?(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?/y;
/** `String(number)` for a finite number: the shortest literal that reads back to the same double. */
const SHORTEST_FORM = /^-?(\d+)(?:\.(\d+))?(?:e([+-]\d+))?$/;

function inexactNumber(): EndpointError {
  return badRequest("A number in the request cannot be kept exactly. Send large or precise numbers as strings.");
}

function numberTooLong(): EndpointError {
  return badRequest(`A number in the request is longer than ${MAX_NUMBER_LITERAL} characters. Send it as a string.`);
}

/**
 * A literal's value as significant digits (no leading or trailing zeros;
 * "" for zero) and a power of ten: value = ±digits × 10^exponent. Plain
 * loops, linear in the literal's length.
 */
function normalized(integer: string, fraction = "", exponent = "0"): string {
  const all = integer + fraction;
  let start = 0;
  while (start < all.length && all[start] === "0") start++;
  let end = all.length;
  while (end > start && all[end - 1] === "0") end--;
  const digits = all.slice(start, end);
  if (digits === "") return "0";
  return `${digits}e${Number(exponent) - fraction.length + (all.length - end)}`;
}

/**
 * A literal is kept exactly when the double JSON.parse makes of it reads
 * back as the same value: `String(Number(literal))`, normalized, equals the
 * literal, normalized. 9007199254740993, 0.1000000000000000000000001,
 * 1e-400 and 1e400 lose value and are refused; 0.30000000000000004 and
 * 12345678901234568 (16 and 17 digits) read back exactly and pass. A literal
 * is compared as written, so 1152921504606846976 (2^60, which String()
 * writes as 1152921504606847000) is refused: send such values as strings.
 */
function checkLiteral(token: string, match: RegExpExecArray): void {
  if (token.length > MAX_NUMBER_LITERAL) throw numberTooLong();
  const value = Number(token);
  if (!Number.isFinite(value)) throw inexactNumber();
  const shortest = SHORTEST_FORM.exec(String(Math.abs(value)));
  if (!shortest) throw inexactNumber();
  const literalValue = normalized(match[1], match[2], match[3]);
  if (literalValue !== normalized(shortest[1], shortest[2], shortest[3])) throw inexactNumber();
}

/**
 * Scans JSON text that already parsed for number literals JSON.parse could
 * not keep: it rounds them silently, so the raw text is the only place to see
 * them. One pass, no recursion; string contents are skipped.
 */
function checkNumberLiterals(json: string): void {
  let inString = false;
  for (let i = 0; i < json.length; i++) {
    const char = json[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (char === "-" || (char >= "0" && char <= "9")) {
      NUMBER_TOKEN.lastIndex = i;
      const match = NUMBER_TOKEN.exec(json);
      if (!match) continue;
      checkLiteral(match[0], match);
      i += match[0].length - 1;
    }
  }
}

/**
 * Walks `variables` without recursion, so no input can overflow the stack:
 * nesting deeper than MAX_VARIABLES_DEPTH is refused, and so is a
 * non-finite number (checkNumberLiterals has already refused any literal
 * that would parse to one).
 */
function checkVariables(variables: Record<string, unknown>): void {
  const stack: [unknown, number][] = [[variables, 1]];
  while (stack.length > 0) {
    const [value, depth] = stack.pop()!;
    if (typeof value === "number") {
      if (!Number.isFinite(value)) throw inexactNumber();
    } else if (value !== null && typeof value === "object") {
      if (depth > MAX_VARIABLES_DEPTH) {
        throw badRequest(`variables are nested more than ${MAX_VARIABLES_DEPTH} levels deep.`);
      }
      for (const child of Object.values(value)) stack.push([child, depth + 1]);
    }
  }
}

function toPayload(raw: { query: unknown; variables: unknown; operationName: unknown }): GraphqlPayload {
  if (typeof raw.query !== "string" || raw.query.trim() === "") throw badRequest("A query is required.");
  if (raw.variables !== undefined && raw.variables !== null && !isRecord(raw.variables)) {
    throw badRequest("variables must be a JSON object.");
  }
  if (isRecord(raw.variables)) checkVariables(raw.variables);
  if (raw.operationName !== undefined && raw.operationName !== null && typeof raw.operationName !== "string") {
    throw badRequest("operationName must be a string.");
  }
  return {
    query: raw.query,
    variables: (raw.variables as Record<string, unknown> | null | undefined) ?? null,
    operationName: (raw.operationName as string | null | undefined) || null,
  };
}

function fromSearchParams(params: URLSearchParams): GraphqlPayload {
  const variablesText = params.get("variables");
  let variables: unknown;
  if (variablesText !== null && variablesText !== "") {
    if (byteLength(variablesText) > MAX_BODY_BYTES) throw tooLarge();
    try {
      variables = JSON.parse(variablesText);
    } catch {
      throw badRequest("variables is not valid JSON.");
    }
    checkNumberLiterals(variablesText);
  }
  return toPayload({ query: params.get("query"), variables, operationName: params.get("operationName") });
}

async function fromJsonBody(request: Request): Promise<GraphqlPayload> {
  const contentType = request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
  if (contentType !== "application/json") {
    throw new EndpointError("unsupported_media_type", "POST bodies must be application/json.");
  }
  const text = await readCapped(request, MAX_BODY_BYTES);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest("The request body is not valid JSON.");
  }
  if (Array.isArray(body)) throw badRequest("Batched requests are not accepted. Send one query per request.");
  if (!isRecord(body)) throw badRequest("The request body must be a JSON object.");
  checkNumberLiterals(text);
  return toPayload({ query: body.query, variables: body.variables, operationName: body.operationName });
}

/** The GraphQL payload of a GET or POST request. Other methods are refused by the caller. */
export function readGraphqlPayload(request: Request): Promise<GraphqlPayload> {
  if (request.method === "GET") {
    return Promise.resolve().then(() => fromSearchParams(new URL(request.url).searchParams));
  }
  return fromJsonBody(request);
}
