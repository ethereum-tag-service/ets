import { bytesToHex, hexToBytes } from "viem";
import type { Hex } from "viem";
import { TARGET_DATA_VERSION_EMPTY, TARGET_DATA_VERSION_METADATA_V0, targetDataSchema } from "./targetData.js";

/**
 * ETS Target Metadata v0 — the wire-version-1 JSON schema decided by ADR-002
 * (docs/architecture/ADR-002-AUTONOMOUS-TARGET-METADATA.md). This module is the
 * shared validator and compact encoder: it rejects invalid v0 before signing
 * and classifies emitted bytes for indexers. The contract never parses these
 * bytes; everything here is client/indexer-side.
 *
 * Validation never rewrites bytes. The encoder produces compact,
 * lexicographically key-ordered JSON for reproducible fixtures, but any other
 * whitespace or key order remains protocol-valid and simply hashes differently
 * (spec §4.2).
 *
 * Wire-level parity with the subgraph indexer is part of this contract.
 * JavaScript's `JSON.parse` and graph-node's serde-based JSON host parser
 * diverge on two inputs: numbers outside the finite f64 range such as
 * `1e999` (`JSON.parse` yields ±Infinity; serde either errors or keeps an
 * arbitrary-precision literal, depending on build) and nesting deeper than
 * 128 levels (serde_json's recursion limit). ADR-002 removes the divergence
 * by defining both as invalid v0; this module and the AssemblyScript
 * classifier each enforce the rules explicitly rather than trusting either
 * parser, so every layer classifies the same bytes the same way.
 */

export interface TargetMetadataV0 {
  title?: string;
  description?: string;
  image?: string;
  contentType?: string;
  semanticType?: string;
  publishedAt?: string;
  language?: string;
  contentDigest?: string;
  extensions?: Record<string, Record<string, unknown>>;
}

export type MetadataV0Validation = { valid: true; metadata: TargetMetadataV0 } | { valid: false; errors: string[] };

/**
 * Indexer classification of an observation's bytes (spec §11.2: `valid`,
 * `malformed`, `unknown`). `none` is returned only for a version-0 envelope,
 * which emits no observation (spec §7); the contract's envelope invariant
 * keeps it from ever describing an emitted observation.
 */
export type TargetDataClassification = "none" | "valid" | "malformed" | "unknown";

export interface TargetDataClassificationResult {
  classification: TargetDataClassification;
  errors?: string[];
}

const CORE_STRING_FIELDS = [
  "title",
  "description",
  "image",
  "contentType",
  "semanticType",
  "publishedAt",
  "language",
  "contentDigest",
] as const;
const TOP_LEVEL_KEYS: ReadonlySet<string> = new Set([...CORE_STRING_FIELDS, "extensions"]);

const BYTE_LIMITS: Record<(typeof CORE_STRING_FIELDS)[number], number> = {
  title: 256,
  description: 1024,
  image: 512,
  contentType: 127,
  semanticType: 512,
  publishedAt: 20,
  language: 64,
  contentDigest: 128,
};

// RFC 6838 restricted-name characters, lowercase only, exactly type/subtype
// with no parameters.
const CONTENT_TYPE_REGEX = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;
// Pragmatic BCP 47 well-formedness: a lowercase regular langtag (primary
// subtag plus lowercase alphanumeric subtags) or a lowercase private-use tag
// (x-...). Grandfathered irregular tags (i-klingon et al.) are deliberately
// rejected: they are legacy registrations, not productive grammar, and ADR-002
// requires lowercase well-formed tags for interoperable filtering.
const LANGUAGE_REGEX = /^(?:[a-z]{2,8}(-[a-z0-9]{1,8})*|x(-[a-z0-9]{1,8})+)$/;
// RFC 3986 scheme, then at least one non-space character; absolute URIs only.
const ABSOLUTE_URI_REGEX = /^[a-zA-Z][a-zA-Z0-9+.-]*:\S+$/;
const PUBLISHED_AT_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

const utf8Encoder = new TextEncoder();

function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).length;
}

// "Plain text" rejection set: C0 controls (U+0000–U+001F), DEL plus C1
// controls (U+007F–U+009F), Unicode line/paragraph separators (U+2028,
// U+2029), and the explicit bidi-control characters (U+061C, U+200E, U+200F,
// U+202A–U+202E, U+2066–U+2069) that can visually reorder rendered text.
// Confusable/homograph detection stays a display-layer concern (spec §14.5).
function hasControlCharacters(value: string): boolean {
  for (const char of value) {
    const code = char.codePointAt(0) as number;
    if (
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

function isAbsoluteUri(value: string): boolean {
  return ABSOLUTE_URI_REGEX.test(value) && !hasControlCharacters(value);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// ADR-002 field table: image is a "Representative image; never executable
// content". The shared validator enforces that, not just render-time policy:
// only non-executable reference schemes are accepted, and data: URIs only
// with an image/* media type. javascript:, vbscript:, data:text/html and
// every other active-content scheme are invalid v0.
const IMAGE_URI_SCHEMES: ReadonlySet<string> = new Set(["https", "http", "ipfs", "ar"]);

function isNonExecutableImageUri(value: string): boolean {
  if (!isAbsoluteUri(value)) return false;
  const scheme = value.slice(0, value.indexOf(":")).toLowerCase();
  if (IMAGE_URI_SCHEMES.has(scheme)) return true;
  return scheme === "data" && value.toLowerCase().startsWith("data:image/");
}

function base58Decode(value: string): Uint8Array | null {
  const bytes: number[] = [];
  for (const char of value) {
    const digit = BASE58_ALPHABET.indexOf(char);
    if (digit < 0) return null;
    let carry = digit;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const char of value) {
    if (char !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

function isBase58Sha256Multihash(value: string): boolean {
  // Base58btc multibase prefix "z", then a SHA-256 multihash: 0x12 0x20 + 32
  // digest bytes = 34 bytes.
  if (!value.startsWith("z") || value.length < 2) return false;
  const decoded = base58Decode(value.slice(1));
  return decoded !== null && decoded.length === 34 && decoded[0] === 0x12 && decoded[1] === 0x20;
}

/**
 * Maximum JSON container nesting depth for v0 wire bytes, matching
 * serde_json's recursion limit (see module docstring): a document nesting
 * deeper than this is invalid v0, never a parser difference between layers.
 */
export const MAX_JSON_NESTING_DEPTH = 128;

function jsonNestingDepthExceeds(text: string, limit: number): boolean {
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (char === '"') {
      const end = scanStringEnd(text, i);
      if (end < 0) return false;
      i = end;
      continue;
    }
    if (char === "{" || char === "[") {
      depth++;
      if (depth > limit) return true;
    } else if (char === "}" || char === "]") {
      depth--;
    }
    i++;
  }
  return false;
}

// Depth-bounded by the nesting cap checked before JSON.parse, so recursion
// here is safe.
function containsNonFiniteNumber(value: unknown): boolean {
  if (typeof value === "number") return !Number.isFinite(value);
  if (Array.isArray(value)) return value.some(containsNonFiniteNumber);
  if (isPlainObject(value)) return Object.values(value).some(containsNonFiniteNumber);
  return false;
}

function scanStringEnd(text: string, start: number): number {
  let i = start + 1;
  while (i < text.length) {
    const char = text[i];
    if (char === "\\") {
      i += 2;
      continue;
    }
    if (char === '"') return i + 1;
    i++;
  }
  return -1;
}

/**
 * Byte-level duplicate-member check over the original JSON text, run before
 * any ordinary parse (ADR-002 §"Metadata v0 object"). Member names are
 * compared decoded, so escaped equivalents such as `"title"` and
 * `"title"` count as duplicates, in every object at every depth. A
 * standard object parser silently drops duplicates and cannot enforce this.
 * Grammar errors are left for `JSON.parse` to report.
 */
export function findDuplicateJsonMemberNames(text: string): string[] {
  const duplicates: string[] = [];
  type Frame = { kind: "object"; keys: Set<string>; expectKey: boolean } | { kind: "array" };
  const stack: Frame[] = [];
  let i = 0;

  while (i < text.length) {
    const char = text[i];
    if (char === "{") {
      stack.push({ kind: "object", keys: new Set(), expectKey: true });
      i++;
    } else if (char === "[") {
      stack.push({ kind: "array" });
      i++;
    } else if (char === "}" || char === "]") {
      stack.pop();
      i++;
    } else if (char === ",") {
      const top = stack[stack.length - 1];
      if (top?.kind === "object") top.expectKey = true;
      i++;
    } else if (char === ":") {
      const top = stack[stack.length - 1];
      if (top?.kind === "object") top.expectKey = false;
      i++;
    } else if (char === '"') {
      const end = scanStringEnd(text, i);
      if (end < 0) return duplicates;
      const top = stack[stack.length - 1];
      if (top?.kind === "object" && top.expectKey) {
        let key: string;
        try {
          key = JSON.parse(text.slice(i, end)) as string;
        } catch {
          return duplicates;
        }
        if (top.keys.has(key)) duplicates.push(key);
        top.keys.add(key);
      }
      i = end;
    } else {
      i++;
    }
  }

  return duplicates;
}

function validateCoreField(field: (typeof CORE_STRING_FIELDS)[number], value: string, errors: string[]): void {
  const byteLength = utf8ByteLength(value);
  if (byteLength > BYTE_LIMITS[field]) {
    errors.push(`${field} exceeds ${BYTE_LIMITS[field]} UTF-8 bytes (${byteLength})`);
    return;
  }
  switch (field) {
    case "title":
    case "description":
      if (hasControlCharacters(value)) errors.push(`${field} must be plain text without control characters`);
      break;
    case "image":
      if (!isNonExecutableImageUri(value)) {
        errors.push(
          "image must be an absolute URI with a non-executable image scheme (https, http, ipfs, ar, data:image/*)",
        );
      }
      break;
    case "semanticType":
      if (!isAbsoluteUri(value)) errors.push(`${field} must be an absolute URI`);
      break;
    case "contentType":
      if (!CONTENT_TYPE_REGEX.test(value)) {
        errors.push("contentType must be a lowercase type/subtype with no parameters");
      }
      break;
    case "publishedAt": {
      const timestamp = PUBLISHED_AT_REGEX.test(value) ? Date.parse(value) : Number.NaN;
      if (Number.isNaN(timestamp) || new Date(timestamp).toISOString() !== `${value.slice(0, 19)}.000Z`) {
        errors.push("publishedAt must be a valid YYYY-MM-DDTHH:mm:ssZ UTC timestamp");
      }
      break;
    }
    case "language":
      if (!LANGUAGE_REGEX.test(value)) errors.push("language must be a lowercase well-formed BCP 47 tag");
      break;
    case "contentDigest":
      if (!isBase58Sha256Multihash(value)) {
        errors.push("contentDigest must be a base58btc multibase SHA-256 multihash");
      }
      break;
  }
}

/**
 * Validates an already-materialized metadata object against the v0 field
 * rules. Byte-level concerns (UTF-8 validity, duplicate members) do not apply
 * to an in-memory object; use {@link validateTargetMetadataV0Bytes} for wire
 * bytes.
 */
export function validateTargetMetadataV0Object(value: unknown): MetadataV0Validation {
  const errors: string[] = [];

  if (!isPlainObject(value)) {
    return { valid: false, errors: ["payload must be a JSON object"] };
  }

  for (const key of Object.keys(value)) {
    if (!TOP_LEVEL_KEYS.has(key)) errors.push(`unknown top-level key ${JSON.stringify(key)}`);
  }

  for (const field of CORE_STRING_FIELDS) {
    if (!(field in value)) continue;
    const fieldValue = value[field];
    if (typeof fieldValue !== "string" || fieldValue.length === 0) {
      errors.push(`${field} must be a non-empty string`);
      continue;
    }
    validateCoreField(field, fieldValue, errors);
  }

  let extensionCount = 0;
  if ("extensions" in value) {
    const extensions = value.extensions;
    if (!isPlainObject(extensions)) {
      errors.push("extensions must be an object keyed by absolute URI");
    } else {
      for (const [uri, extension] of Object.entries(extensions)) {
        extensionCount++;
        if (!isAbsoluteUri(uri)) errors.push(`extension key ${JSON.stringify(uri)} must be an absolute URI`);
        if (!isPlainObject(extension)) errors.push(`extension ${JSON.stringify(uri)} value must be a JSON object`);
      }
    }
  }

  const coreFieldCount = CORE_STRING_FIELDS.filter((field) => field in value).length;
  if (coreFieldCount === 0 && extensionCount === 0) {
    errors.push("payload must contain at least one core field or one extension");
  }

  return errors.length > 0 ? { valid: false, errors } : { valid: true, metadata: value as TargetMetadataV0 };
}

/**
 * Full wire validation of version-1 bytes: hex-transport shape, UTF-8
 * decoding (invalid UTF-8 is invalid v0), the serde-parity nesting-depth
 * cap, the byte-level duplicate-member check, JSON parsing, the serde-parity
 * finite-number rule, and the object rules. Accepts the exact transport hex;
 * never normalizes, and never throws on bad input — every failure is a typed
 * invalid result.
 */
export function validateTargetMetadataV0Bytes(targetData: string): MetadataV0Validation {
  const parsedHex = targetDataSchema.safeParse(targetData);
  if (!parsedHex.success) {
    return { valid: false, errors: ["targetData is not a 0x-prefixed even-length hex string"] };
  }
  const hex = parsedHex.data;

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(hexToBytes(hex));
  } catch {
    return { valid: false, errors: ["targetData is not valid UTF-8"] };
  }

  // serde-parity rule (module docstring): checked on the wire text before
  // JSON.parse, which would otherwise accept depths the indexer rejects.
  if (jsonNestingDepthExceeds(text, MAX_JSON_NESTING_DEPTH)) {
    return { valid: false, errors: [`targetData nests deeper than ${MAX_JSON_NESTING_DEPTH} levels`] };
  }

  const duplicates = findDuplicateJsonMemberNames(text);
  if (duplicates.length > 0) {
    return {
      valid: false,
      errors: duplicates.map((key) => `duplicate member name ${JSON.stringify(key)}`),
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { valid: false, errors: ["targetData is not valid JSON"] };
  }

  // serde-parity rule (module docstring): JSON.parse turns out-of-range
  // numbers into ±Infinity where the indexer's parser errors instead.
  if (containsNonFiniteNumber(parsed)) {
    return { valid: false, errors: ["targetData contains a number outside the finite f64 range"] };
  }

  return validateTargetMetadataV0Object(parsed);
}

// The encoder orders member names by Unicode code point, which equals UTF-8
// byte order — not by JavaScript's default UTF-16 code-unit order, which
// would misorder non-BMP keys relative to U+E000–U+FFFF. Any reimplementation
// in another language must sort by code points (or UTF-8 bytes) to reproduce
// the same bytes.
function compareCodePoints(a: string, b: string): number {
  const aPoints = [...a];
  const bPoints = [...b];
  const length = Math.min(aPoints.length, bPoints.length);
  for (let i = 0; i < length; i++) {
    const delta = (aPoints[i].codePointAt(0) as number) - (bPoints[i].codePointAt(0) as number);
    if (delta !== 0) return delta;
  }
  return aPoints.length - bPoints.length;
}

function sortJsonValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortJsonValue);
  if (isPlainObject(value)) {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort(compareCodePoints)) {
      sorted[key] = sortJsonValue(value[key]);
    }
    return sorted;
  }
  return value;
}

function isStrictPlainObject(value: unknown): boolean {
  if (typeof value !== "object" || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

// The encoder's promise is that the signed bytes represent the validated
// object exactly, so every value must survive JSON.stringify unchanged:
// no Date or other class instances (toJSON/empty-object rewrites), no
// undefined (silently dropped), no NaN/Infinity (become null), no BigInt
// (throws). Checked to arbitrary depth, which object validation — concerned
// with wire JSON, where only JSON values exist — does not need to do.
function findNonJsonValues(value: unknown, path: string, errors: string[]): void {
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) errors.push(`${path} is a non-finite number`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => findNonJsonValues(item, `${path}[${index}]`, errors));
    return;
  }
  if (isStrictPlainObject(value)) {
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      findNonJsonValues(item, `${path}.${key}`, errors);
    }
    return;
  }
  errors.push(`${path} is not a plain JSON value`);
}

/**
 * Encodes valid v0 metadata as compact, code-point-key-ordered UTF-8 JSON and
 * returns the transport hex. This is the shared helper ADR-002 names for
 * reproducible fixtures; the ordering is a convention, not a consensus rule.
 * Throws on invalid v0 — including any in-memory value JSON.stringify would
 * not represent faithfully — so an official client cannot sign bytes that
 * differ from the validated object. Size caps are enforced at the envelope
 * layer, not here.
 */
export function encodeTargetMetadataV0(metadata: TargetMetadataV0): Hex {
  const validation = validateTargetMetadataV0Object(metadata);
  if (!validation.valid) {
    throw new TypeError(`invalid Target Metadata v0: ${validation.errors.join("; ")}`);
  }
  const jsonErrors: string[] = [];
  findNonJsonValues(metadata, "metadata", jsonErrors);
  if (jsonErrors.length > 0) {
    throw new TypeError(`Target Metadata v0 is not faithfully JSON-serializable: ${jsonErrors.join("; ")}`);
  }
  return bytesToHex(utf8Encoder.encode(JSON.stringify(sortJsonValue(metadata))));
}

/**
 * Indexer classification of one observation (spec §11.2): version 1 is
 * `valid` or `malformed` v0; version 2 and above is `unknown` and must not be
 * parsed as v0. This is the indexer entry point, so it classifies and never
 * throws: a version-0 envelope — which emits no observation and never reaches
 * an indexer while the contract enforces the envelope invariant — returns
 * `none`, and transport-invalid input (non-hex, odd length) classifies as
 * `malformed` with a typed error.
 */
export function classifyTargetData(targetDataVersion: number, targetData: string): TargetDataClassificationResult {
  if (targetDataVersion === TARGET_DATA_VERSION_EMPTY) {
    return { classification: "none" };
  }
  if (targetDataVersion !== TARGET_DATA_VERSION_METADATA_V0) {
    return { classification: "unknown" };
  }
  const validation = validateTargetMetadataV0Bytes(targetData);
  return validation.valid ? { classification: "valid" } : { classification: "malformed", errors: validation.errors };
}
