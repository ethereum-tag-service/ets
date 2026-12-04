import { Bytes, JSONValue, JSONValueKind, TypedMap, json } from "@graphprotocol/graph-ts";

/**
 * Target-data classification for TargetDataObserved observations
 * (AUTONOMOUS-TARGET-DATA-SPEC.md §11.2, ADR-002 "ETS Target Metadata v0").
 *
 * This is a defensive AssemblyScript reimplementation of the canonical
 * TypeScript classifier `classifyTargetData` in
 * `packages/channel-api-types/src/metadataV0.ts` — AssemblyScript mappings
 * cannot import that package. Behavioral equivalence is pinned by the
 * `targetDataClassificationFixtures` rows exercised in
 * `tests/target/target-data-classification.test.ts` and guarded against
 * drift by `scripts/verify-classification-fixtures.test.mjs`.
 *
 * Nothing here can halt indexing: every path, including hostile bytes,
 * returns a classification. Nothing here rewrites, normalizes, or fetches
 * anything — classification is computed from the exact emitted bytes alone.
 */

export const CLASSIFICATION_VALID = "VALID";
export const CLASSIFICATION_MALFORMED = "MALFORMED";
export const CLASSIFICATION_UNKNOWN = "UNKNOWN";

const TARGET_DATA_VERSION_METADATA_V0 = 1;

/** The eight ADR-002 core fields projected for search and filtering (spec §11.2). */
export class ParsedTargetMetadataV0 {
  title: string | null;
  description: string | null;
  image: string | null;
  contentType: string | null;
  semanticType: string | null;
  publishedAt: string | null;
  language: string | null;
  contentDigest: string | null;

  constructor() {
    this.title = null;
    this.description = null;
    this.image = null;
    this.contentType = null;
    this.semanticType = null;
    this.publishedAt = null;
    this.language = null;
    this.contentDigest = null;
  }
}

export class TargetDataClassificationOutcome {
  classification: string;
  /** Non-null exactly when classification == VALID. */
  metadata: ParsedTargetMetadataV0 | null;

  constructor(classification: string, metadata: ParsedTargetMetadataV0 | null) {
    this.classification = classification;
    this.metadata = metadata;
  }
}

function malformed(): TargetDataClassificationOutcome {
  return new TargetDataClassificationOutcome(CLASSIFICATION_MALFORMED, null);
}

/**
 * Classifies one observation's envelope (spec §11.2):
 * - version 1 → VALID or MALFORMED v0;
 * - version >= 2 → UNKNOWN, never parsed as v0;
 * - version 0 cannot be emitted (spec §7, contract-enforced) and is retained
 *   defensively as UNKNOWN if it ever appears.
 */
export function classifyTargetData(targetDataVersion: i32, targetData: Bytes): TargetDataClassificationOutcome {
  if (targetDataVersion != TARGET_DATA_VERSION_METADATA_V0) {
    return new TargetDataClassificationOutcome(CLASSIFICATION_UNKNOWN, null);
  }

  // Invalid UTF-8 is invalid v0, checked on the raw bytes before decoding —
  // Bytes.toString() replaces invalid sequences instead of failing.
  if (!isValidUtf8(targetData)) {
    return malformed();
  }
  const text = targetData.toString();

  // ADR-002 serde-parity depth cap, checked on the wire text before any
  // parse (mirrors jsonNestingDepthExceeds in the canonical classifier):
  // nesting deeper than 128 levels is invalid v0. The host parser cannot be
  // relied on for this — Matchstick's accepts arbitrary-precision numbers
  // and must not be assumed to share graph-node's exact recursion limit.
  if (jsonNestingDepthExceeds(text, MAX_JSON_NESTING_DEPTH)) {
    return malformed();
  }

  // Byte-level duplicate-member check with a duplicate-aware tokenizer,
  // before any ordinary JSON parse (ADR-002 §"Metadata v0 object"): a
  // standard object parser silently drops duplicates and cannot enforce it.
  if (hasDuplicateJsonMemberNames(text)) {
    return malformed();
  }

  const parsed = json.try_fromString(text);
  if (parsed.isError) {
    return malformed();
  }

  // ADR-002 serde-parity finite-number rule (mirrors containsNonFiniteNumber
  // in the canonical classifier): the host parser keeps out-of-range number
  // literals such as 1e999 as arbitrary-precision values instead of erroring,
  // so finiteness is checked explicitly. Recursion is bounded by the depth
  // cap above.
  if (containsNonFiniteNumber(parsed.value)) {
    return malformed();
  }

  if (parsed.value.kind != JSONValueKind.OBJECT) {
    return malformed();
  }

  return validateMetadataV0Object(parsed.value.toObject());
}

// ---------------------------------------------------------------------------
// Strict UTF-8 validation (RFC 3629): rejects overlongs, surrogates,
// code points above U+10FFFF, and truncated sequences.
// ---------------------------------------------------------------------------

function isValidUtf8(bytes: Bytes): bool {
  let i = 0;
  const length = bytes.length;
  while (i < length) {
    const byte = i32(bytes[i]);
    if (byte < 0x80) {
      i++;
      continue;
    }

    let continuations = 0;
    let secondMin = 0x80;
    let secondMax = 0xbf;
    if (byte >= 0xc2 && byte <= 0xdf) {
      continuations = 1;
    } else if (byte == 0xe0) {
      continuations = 2;
      secondMin = 0xa0;
    } else if (byte >= 0xe1 && byte <= 0xec) {
      continuations = 2;
    } else if (byte == 0xed) {
      continuations = 2;
      secondMax = 0x9f;
    } else if (byte >= 0xee && byte <= 0xef) {
      continuations = 2;
    } else if (byte == 0xf0) {
      continuations = 3;
      secondMin = 0x90;
    } else if (byte >= 0xf1 && byte <= 0xf3) {
      continuations = 3;
    } else if (byte == 0xf4) {
      continuations = 3;
      secondMax = 0x8f;
    } else {
      return false;
    }

    if (i + continuations >= length) {
      return false;
    }
    const second = i32(bytes[i + 1]);
    if (second < secondMin || second > secondMax) {
      return false;
    }
    for (let j = 2; j <= continuations; j++) {
      const continuation = i32(bytes[i + j]);
      if (continuation < 0x80 || continuation > 0xbf) {
        return false;
      }
    }
    i += continuations + 1;
  }
  return true;
}

// ---------------------------------------------------------------------------
// Duplicate-member tokenizer (ported from findDuplicateJsonMemberNames).
// Member names are compared decoded, so escaped equivalents like "title"
// and "title" count as duplicates, in every object at every depth. Grammar
// errors are left for the ordinary JSON parse to report.
// ---------------------------------------------------------------------------

class ScanFrame {
  isObject: bool;
  keys: Set<string>;
  expectKey: bool;

  constructor(isObject: bool) {
    this.isObject = isObject;
    this.keys = new Set<string>();
    this.expectKey = isObject;
  }
}

/**
 * Maximum JSON container nesting depth for v0 wire bytes (ADR-002
 * serde-parity rule; mirrors MAX_JSON_NESTING_DEPTH in the canonical
 * channel-api-types classifier).
 */
const MAX_JSON_NESTING_DEPTH = 128;

function jsonNestingDepthExceeds(text: string, limit: i32): bool {
  let depth = 0;
  let i = 0;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code == 0x22 /* " */) {
      const end = scanStringEnd(text, i);
      if (end < 0) {
        return false;
      }
      i = end;
      continue;
    }
    if (code == 0x7b /* { */ || code == 0x5b /* [ */) {
      depth++;
      if (depth > limit) {
        return true;
      }
    } else if (code == 0x7d /* } */ || code == 0x5d /* ] */) {
      depth--;
    }
    i++;
  }
  return false;
}

// Depth-bounded by the nesting cap checked before parsing, so recursion here
// is safe.
function containsNonFiniteNumber(value: JSONValue): bool {
  if (value.kind == JSONValueKind.NUMBER) {
    // biome-ignore lint/suspicious/noGlobalIsFinite: AssemblyScript's typed isFinite<f64> builtin; Number.isFinite does not exist in AS
    return !isFinite(value.toF64());
  }
  if (value.kind == JSONValueKind.ARRAY) {
    const items = value.toArray();
    for (let i = 0; i < items.length; i++) {
      if (containsNonFiniteNumber(items[i])) {
        return true;
      }
    }
    return false;
  }
  if (value.kind == JSONValueKind.OBJECT) {
    const entries = value.toObject().entries;
    for (let i = 0; i < entries.length; i++) {
      if (containsNonFiniteNumber(entries[i].value)) {
        return true;
      }
    }
    return false;
  }
  return false;
}

function scanStringEnd(text: string, start: i32): i32 {
  let i = start + 1;
  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code == 0x5c /* backslash */) {
      i += 2;
      continue;
    }
    if (code == 0x22 /* double quote */) {
      return i + 1;
    }
    i++;
  }
  return -1;
}

/** Decodes one quoted JSON string token (quotes included) or returns null. */
function decodeJsonStringToken(token: string): string | null {
  // Wrapped in a one-element array so the host JSON parser accepts it
  // regardless of scalar-document support. Built with concat because
  // AssemblyScript 0.19 has no template literals.
  const wrapped = json.try_fromString("[".concat(token).concat("]"));
  if (wrapped.isError) {
    return null;
  }
  if (wrapped.value.kind != JSONValueKind.ARRAY) {
    return null;
  }
  const values = wrapped.value.toArray();
  if (values.length != 1 || values[0].kind != JSONValueKind.STRING) {
    return null;
  }
  return values[0].toString();
}

function hasDuplicateJsonMemberNames(text: string): bool {
  const stack = new Array<ScanFrame>();
  let i = 0;

  while (i < text.length) {
    const code = text.charCodeAt(i);
    if (code == 0x7b /* { */) {
      stack.push(new ScanFrame(true));
      i++;
    } else if (code == 0x5b /* [ */) {
      stack.push(new ScanFrame(false));
      i++;
    } else if (code == 0x7d /* } */ || code == 0x5d /* ] */) {
      if (stack.length > 0) {
        stack.pop();
      }
      i++;
    } else if (code == 0x2c /* , */) {
      if (stack.length > 0 && stack[stack.length - 1].isObject) {
        stack[stack.length - 1].expectKey = true;
      }
      i++;
    } else if (code == 0x3a /* : */) {
      if (stack.length > 0 && stack[stack.length - 1].isObject) {
        stack[stack.length - 1].expectKey = false;
      }
      i++;
    } else if (code == 0x22 /* " */) {
      const end = scanStringEnd(text, i);
      if (end < 0) {
        return false;
      }
      if (stack.length > 0 && stack[stack.length - 1].isObject && stack[stack.length - 1].expectKey) {
        const key = decodeJsonStringToken(text.slice(i, end));
        if (key === null) {
          return false;
        }
        const frame = stack[stack.length - 1];
        if (frame.keys.has(key)) {
          return true;
        }
        frame.keys.add(key);
      }
      i = end;
    } else {
      i++;
    }
  }

  return false;
}

// ---------------------------------------------------------------------------
// v0 object rules (ported from validateTargetMetadataV0Object).
// ---------------------------------------------------------------------------

const CORE_FIELD_TITLE = 0;
const CORE_FIELD_DESCRIPTION = 1;
const CORE_FIELD_IMAGE = 2;
const CORE_FIELD_CONTENT_TYPE = 3;
const CORE_FIELD_SEMANTIC_TYPE = 4;
const CORE_FIELD_PUBLISHED_AT = 5;
const CORE_FIELD_LANGUAGE = 6;
const CORE_FIELD_CONTENT_DIGEST = 7;

const CORE_FIELD_NAMES = [
  "title",
  "description",
  "image",
  "contentType",
  "semanticType",
  "publishedAt",
  "language",
  "contentDigest",
];

const CORE_FIELD_BYTE_LIMITS = [256, 1024, 512, 127, 512, 20, 64, 128];

function validateMetadataV0Object(obj: TypedMap<string, JSONValue>): TargetDataClassificationOutcome {
  const entries = obj.entries;

  // Unknown top-level keys are invalid v0.
  for (let i = 0; i < entries.length; i++) {
    const key = entries[i].key;
    if (key != "extensions" && CORE_FIELD_NAMES.indexOf(key) < 0) {
      return malformed();
    }
  }

  const metadata = new ParsedTargetMetadataV0();
  let coreFieldCount = 0;

  for (let fieldIndex = 0; fieldIndex < CORE_FIELD_NAMES.length; fieldIndex++) {
    const value = obj.get(CORE_FIELD_NAMES[fieldIndex]);
    if (value === null) {
      continue;
    }
    coreFieldCount++;
    if (value.kind != JSONValueKind.STRING) {
      return malformed();
    }
    const text = value.toString();
    if (text.length == 0) {
      return malformed();
    }
    if (!isValidCoreField(fieldIndex, text)) {
      return malformed();
    }
    setCoreField(metadata, fieldIndex, text);
  }

  let extensionCount = 0;
  const extensionsValue = obj.get("extensions");
  if (extensionsValue !== null) {
    if (extensionsValue.kind != JSONValueKind.OBJECT) {
      return malformed();
    }
    const extensionEntries = extensionsValue.toObject().entries;
    for (let i = 0; i < extensionEntries.length; i++) {
      extensionCount++;
      if (!isAbsoluteUri(extensionEntries[i].key)) {
        return malformed();
      }
      if (extensionEntries[i].value.kind != JSONValueKind.OBJECT) {
        return malformed();
      }
    }
  }

  if (coreFieldCount == 0 && extensionCount == 0) {
    return malformed();
  }

  return new TargetDataClassificationOutcome(CLASSIFICATION_VALID, metadata);
}

function setCoreField(metadata: ParsedTargetMetadataV0, fieldIndex: i32, value: string): void {
  if (fieldIndex == CORE_FIELD_TITLE) {
    metadata.title = value;
  } else if (fieldIndex == CORE_FIELD_DESCRIPTION) {
    metadata.description = value;
  } else if (fieldIndex == CORE_FIELD_IMAGE) {
    metadata.image = value;
  } else if (fieldIndex == CORE_FIELD_CONTENT_TYPE) {
    metadata.contentType = value;
  } else if (fieldIndex == CORE_FIELD_SEMANTIC_TYPE) {
    metadata.semanticType = value;
  } else if (fieldIndex == CORE_FIELD_PUBLISHED_AT) {
    metadata.publishedAt = value;
  } else if (fieldIndex == CORE_FIELD_LANGUAGE) {
    metadata.language = value;
  } else if (fieldIndex == CORE_FIELD_CONTENT_DIGEST) {
    metadata.contentDigest = value;
  }
}

function isValidCoreField(fieldIndex: i32, value: string): bool {
  if (utf8ByteLength(value) > CORE_FIELD_BYTE_LIMITS[fieldIndex]) {
    return false;
  }
  if (fieldIndex == CORE_FIELD_TITLE || fieldIndex == CORE_FIELD_DESCRIPTION) {
    return !hasControlCharacters(value);
  }
  if (fieldIndex == CORE_FIELD_IMAGE) {
    return isNonExecutableImageUri(value);
  }
  if (fieldIndex == CORE_FIELD_SEMANTIC_TYPE) {
    return isAbsoluteUri(value);
  }
  if (fieldIndex == CORE_FIELD_CONTENT_TYPE) {
    return isContentType(value);
  }
  if (fieldIndex == CORE_FIELD_PUBLISHED_AT) {
    return isPublishedAtTimestamp(value);
  }
  if (fieldIndex == CORE_FIELD_LANGUAGE) {
    return isLanguageTag(value);
  }
  if (fieldIndex == CORE_FIELD_CONTENT_DIGEST) {
    return isBase58Sha256Multihash(value);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Field validators (ports of the metadataV0.ts regex/character rules).
// ---------------------------------------------------------------------------

function utf8ByteLength(value: string): i32 {
  return String.UTF8.byteLength(value, false);
}

// "Plain text" rejection set: C0 controls, DEL + C1 controls, Unicode
// line/paragraph separators, and explicit bidi-control characters that can
// visually reorder rendered text. Confusable/homograph detection stays a
// display-layer concern (spec §14.5).
function hasControlCharacters(value: string): bool {
  let i = 0;
  while (i < value.length) {
    const code = value.codePointAt(i);
    if (
      code < 0x20 ||
      (code >= 0x7f && code <= 0x9f) ||
      code == 0x2028 ||
      code == 0x2029 ||
      code == 0x061c ||
      code == 0x200e ||
      code == 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
    i += code > 0xffff ? 2 : 1;
  }
  return false;
}

// JavaScript's \s set (ECMA-262 WhiteSpace + LineTerminator), for parity with
// the canonical validator's `\S+` requirement.
function isJsWhitespace(code: i32): bool {
  return (
    (code >= 0x09 && code <= 0x0d) ||
    code == 0x20 ||
    code == 0xa0 ||
    code == 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code == 0x2028 ||
    code == 0x2029 ||
    code == 0x202f ||
    code == 0x205f ||
    code == 0x3000 ||
    code == 0xfeff
  );
}

function isAsciiAlpha(code: i32): bool {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

function isAsciiDigit(code: i32): bool {
  return code >= 0x30 && code <= 0x39;
}

function isLowerAlpha(code: i32): bool {
  return code >= 0x61 && code <= 0x7a;
}

function isLowerAlphanumeric(code: i32): bool {
  return isLowerAlpha(code) || isAsciiDigit(code);
}

// RFC 3986 scheme, then at least one non-whitespace character; absolute URIs
// only, with no control characters anywhere.
function isAbsoluteUri(value: string): bool {
  if (value.length == 0 || !isAsciiAlpha(value.charCodeAt(0))) {
    return false;
  }
  let colonIndex = -1;
  for (let i = 1; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code == 0x3a /* : */) {
      colonIndex = i;
      break;
    }
    const isSchemeChar =
      isAsciiAlpha(code) || isAsciiDigit(code) || code == 0x2b /* + */ || code == 0x2e /* . */ || code == 0x2d; /* - */
    if (!isSchemeChar) {
      return false;
    }
  }
  if (colonIndex < 1 || colonIndex == value.length - 1) {
    return false;
  }
  for (let i = colonIndex + 1; i < value.length; i++) {
    if (isJsWhitespace(value.charCodeAt(i))) {
      return false;
    }
  }
  return !hasControlCharacters(value);
}

// ADR-002: image is a representative image, never executable content. Only
// non-executable reference schemes, and data: URIs only with image/* media.
function isNonExecutableImageUri(value: string): bool {
  if (!isAbsoluteUri(value)) {
    return false;
  }
  const scheme = value.slice(0, value.indexOf(":")).toLowerCase();
  if (scheme == "https" || scheme == "http" || scheme == "ipfs" || scheme == "ar") {
    return true;
  }
  return scheme == "data" && value.toLowerCase().startsWith("data:image/");
}

// RFC 6838 restricted-name characters, lowercase only, exactly type/subtype
// with no parameters.
function isContentTypeNameChar(code: i32): bool {
  return (
    isLowerAlphanumeric(code) ||
    code == 0x21 /* ! */ ||
    code == 0x23 /* # */ ||
    code == 0x24 /* $ */ ||
    code == 0x26 /* & */ ||
    code == 0x5e /* ^ */ ||
    code == 0x5f /* _ */ ||
    code == 0x2e /* . */ ||
    code == 0x2b /* + */ ||
    code == 0x2d /* - */
  );
}

function isContentTypeName(value: string): bool {
  if (value.length == 0 || !isLowerAlphanumeric(value.charCodeAt(0))) {
    return false;
  }
  for (let i = 1; i < value.length; i++) {
    if (!isContentTypeNameChar(value.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

function isContentType(value: string): bool {
  const slashIndex = value.indexOf("/");
  if (slashIndex < 0 || value.indexOf("/", slashIndex + 1) >= 0) {
    return false;
  }
  return isContentTypeName(value.slice(0, slashIndex)) && isContentTypeName(value.slice(slashIndex + 1));
}

// Pragmatic BCP 47 well-formedness: a lowercase regular langtag or a
// lowercase private-use tag (x-...); grandfathered irregular tags rejected.
function isLanguageTag(value: string): bool {
  const subtags = value.split("-");
  if (subtags.length == 0) {
    return false;
  }
  const first = subtags[0];
  if (first == "x") {
    if (subtags.length < 2) {
      return false;
    }
  } else {
    if (first.length < 2 || first.length > 8) {
      return false;
    }
    for (let i = 0; i < first.length; i++) {
      if (!isLowerAlpha(first.charCodeAt(i))) {
        return false;
      }
    }
  }
  for (let s = 1; s < subtags.length; s++) {
    const subtag = subtags[s];
    if (subtag.length < 1 || subtag.length > 8) {
      return false;
    }
    for (let i = 0; i < subtag.length; i++) {
      if (!isLowerAlphanumeric(subtag.charCodeAt(i))) {
        return false;
      }
    }
  }
  return true;
}

// Exact YYYY-MM-DDTHH:mm:ssZ UTC timestamps, calendar-checked — equivalent to
// the canonical validator's Date.parse + toISOString round trip.
function isPublishedAtTimestamp(value: string): bool {
  if (value.length != 20) {
    return false;
  }
  for (let i = 0; i < 20; i++) {
    const code = value.charCodeAt(i);
    if (i == 4 || i == 7) {
      if (code != 0x2d /* - */) {
        return false;
      }
    } else if (i == 10) {
      if (code != 0x54 /* T */) {
        return false;
      }
    } else if (i == 13 || i == 16) {
      if (code != 0x3a /* : */) {
        return false;
      }
    } else if (i == 19) {
      if (code != 0x5a /* Z */) {
        return false;
      }
    } else if (!isAsciiDigit(code)) {
      return false;
    }
  }

  const year = I32.parseInt(value.slice(0, 4));
  const month = I32.parseInt(value.slice(5, 7));
  const day = I32.parseInt(value.slice(8, 10));
  const hour = I32.parseInt(value.slice(11, 13));
  const minute = I32.parseInt(value.slice(14, 16));
  const second = I32.parseInt(value.slice(17, 19));

  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  return day <= daysInMonth(year, month);
}

function daysInMonth(year: i32, month: i32): i32 {
  if (month == 2) {
    const isLeap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    return isLeap ? 29 : 28;
  }
  if (month == 4 || month == 6 || month == 9 || month == 11) {
    return 30;
  }
  return 31;
}

// Base58btc multibase prefix "z", then a SHA-256 multihash:
// 0x12 0x20 + 32 digest bytes = 34 bytes.
const BASE58_ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function isBase58Sha256Multihash(value: string): bool {
  if (!value.startsWith("z") || value.length < 2) {
    return false;
  }
  const encoded = value.slice(1);
  const bytes = new Array<i32>();
  for (let c = 0; c < encoded.length; c++) {
    const digit = BASE58_ALPHABET.indexOf(encoded.charAt(c));
    if (digit < 0) {
      return false;
    }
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
  for (let c = 0; c < encoded.length; c++) {
    if (encoded.charCodeAt(c) != 0x31 /* 1 */) {
      break;
    }
    bytes.push(0);
  }
  bytes.reverse();
  return bytes.length == 34 && bytes[0] == 0x12 && bytes[1] == 0x20;
}
