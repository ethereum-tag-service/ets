import { Bytes } from "@graphprotocol/graph-ts";
import { test } from "matchstick-as/assembly/index";
import {
  CLASSIFICATION_MALFORMED,
  CLASSIFICATION_UNKNOWN,
  CLASSIFICATION_VALID,
  classifyTargetData,
} from "../../src/entities/Metadata";
import { targetDataClassificationFixtures } from "../shared/targetDataClassificationFixtures";

function classificationOf(version: i32, jsonText: string): string {
  return classifyTargetData(version, Bytes.fromUTF8(jsonText)).classification;
}

// Fixture parity: the AssemblyScript classifier must classify the pinned
// channel-api-types rows exactly as the canonical TypeScript classifier does
// (same inputs → same classification). The rows themselves are drift-guarded
// by scripts/verify-classification-fixtures.test.mjs.

test("classification matches every pinned channel-api-types fixture row", () => {
  const fixtures = targetDataClassificationFixtures();
  assert(fixtures.length == 10, "expected the 10 pinned classification fixture rows");

  for (let i = 0; i < fixtures.length; i++) {
    const fixture = fixtures[i];
    const outcome = classifyTargetData(fixture.targetDataVersion, Bytes.fromHexString(fixture.targetData));
    assert(
      outcome.classification == fixture.expectedClassification,
      "fixture '" +
        fixture.name +
        "' expected " +
        fixture.expectedClassification +
        " but classified as " +
        outcome.classification,
    );
    assert(
      (outcome.metadata !== null) == (fixture.expectedClassification == CLASSIFICATION_VALID),
      "fixture '" + fixture.name + "' projection presence must match VALID classification",
    );
  }
});

test("valid v0 projects the core fields exactly as written", () => {
  const fixtures = targetDataClassificationFixtures();
  const genericWeb = classifyTargetData(1, Bytes.fromHexString(fixtures[0].targetData));
  const metadata = genericWeb.metadata;
  assert(metadata !== null, "generic-web fixture must produce a projection");
  if (metadata !== null) {
    assert(metadata.title == "Ethereum Tag Service", "title projection");
    assert(metadata.description == "A protocol for attributable, onchain tagging.", "description projection");
    assert(metadata.image == "ipfs://bafybeigdyrztx/example.png", "image projection");
    assert(metadata.contentType == "text/html", "contentType projection");
    assert(metadata.semanticType == "https://schema.org/Article", "semanticType projection");
    assert(metadata.publishedAt == "2026-10-23T05:30:00Z", "publishedAt projection");
    assert(metadata.language == "en", "language projection");
    assert(
      metadata.contentDigest == "zQmQ6nLJvn3V8zWiMQaK8edUz5F6u5RUziytwr5ZZe8yXke",
      "contentDigest projection",
    );
  }

  // Unicode bytes survive exactly (no normalization at any layer).
  const unicode = classifyTargetData(1, Bytes.fromHexString(fixtures[2].targetData));
  const unicodeMetadata = unicode.metadata;
  assert(unicodeMetadata !== null, "unicode fixture must produce a projection");
  if (unicodeMetadata !== null) {
    assert(unicodeMetadata.description == "café", "NFC description preserved");
    assert(unicodeMetadata.title == "東京 \u{1F6F0}️", "unicode title preserved");
  }
});

test("hostile and malformed payloads classify as MALFORMED without halting", () => {
  // Invalid UTF-8 is invalid v0, caught before decoding.
  const invalidUtf8 = classifyTargetData(1, Bytes.fromHexString("0xff00fe"));
  assert(invalidUtf8.classification == CLASSIFICATION_MALFORMED, "invalid UTF-8 → MALFORMED");

  // Overlong encoding of '/' (0xc0 0xaf) is invalid UTF-8.
  const overlong = classifyTargetData(1, Bytes.fromHexString("0xc0af"));
  assert(overlong.classification == CLASSIFICATION_MALFORMED, "overlong UTF-8 → MALFORMED");

  // Surrogate range ED A0 80 is invalid UTF-8.
  const surrogate = classifyTargetData(1, Bytes.fromHexString("0xeda080"));
  assert(surrogate.classification == CLASSIFICATION_MALFORMED, "UTF-8 surrogate → MALFORMED");

  assert(classificationOf(1, "[]") == CLASSIFICATION_MALFORMED, "non-object JSON → MALFORMED");
  assert(classificationOf(1, '"title"') == CLASSIFICATION_MALFORMED, "scalar JSON → MALFORMED");
  assert(classificationOf(1, "{}") == CLASSIFICATION_MALFORMED, "no core field or extension → MALFORMED");
  assert(classificationOf(1, '{"surprise":"x"}') == CLASSIFICATION_MALFORMED, "unknown top-level key → MALFORMED");
  assert(classificationOf(1, '{"title":1}') == CLASSIFICATION_MALFORMED, "non-string core field → MALFORMED");
  assert(classificationOf(1, '{"title":null}') == CLASSIFICATION_MALFORMED, "null core field → MALFORMED");
  assert(classificationOf(1, '{"title":""}') == CLASSIFICATION_MALFORMED, "empty core field → MALFORMED");

  let longTitle = "";
  for (let i = 0; i < 257; i++) {
    longTitle += "a";
  }
  assert(
    classificationOf(1, '{"title":"' + longTitle + '"}') == CLASSIFICATION_MALFORMED,
    "title over 256 UTF-8 bytes → MALFORMED",
  );
  assert(
    classificationOf(1, '{"title":"line\\nbreak"}') == CLASSIFICATION_MALFORMED,
    "control character in title → MALFORMED",
  );
  assert(
    classificationOf(1, '{"title":"bidi\\u202Eattack"}') == CLASSIFICATION_MALFORMED,
    "bidi control in title → MALFORMED",
  );
});

test("field format rules match the canonical validator", () => {
  // image: only non-executable reference schemes; data: only with image/*.
  assert(classificationOf(1, '{"image":"https://a.example/x.png"}') == CLASSIFICATION_VALID, "https image valid");
  assert(classificationOf(1, '{"image":"data:image/png;base64,AAAA"}') == CLASSIFICATION_VALID, "data:image valid");
  assert(
    classificationOf(1, '{"image":"javascript:alert(1)"}') == CLASSIFICATION_MALFORMED,
    "javascript: image → MALFORMED",
  );
  assert(
    classificationOf(1, '{"image":"data:text/html,<script>"}') == CLASSIFICATION_MALFORMED,
    "data:text/html image → MALFORMED",
  );
  assert(classificationOf(1, '{"image":"relative/path.png"}') == CLASSIFICATION_MALFORMED, "relative image URI");

  // contentType: lowercase type/subtype, no parameters.
  assert(classificationOf(1, '{"contentType":"Text/HTML"}') == CLASSIFICATION_MALFORMED, "uppercase contentType");
  assert(
    classificationOf(1, '{"contentType":"text/html; charset=utf-8"}') == CLASSIFICATION_MALFORMED,
    "contentType parameters rejected",
  );

  // semanticType: absolute URI only.
  assert(classificationOf(1, '{"semanticType":"not a uri"}') == CLASSIFICATION_MALFORMED, "non-URI semanticType");

  // publishedAt: exact UTC format, calendar-checked.
  assert(classificationOf(1, '{"publishedAt":"2024-02-29T00:00:00Z"}') == CLASSIFICATION_VALID, "leap day valid");
  assert(
    classificationOf(1, '{"publishedAt":"2025-02-29T00:00:00Z"}') == CLASSIFICATION_MALFORMED,
    "non-leap Feb 29 → MALFORMED",
  );
  assert(
    classificationOf(1, '{"publishedAt":"2026-01-01T24:00:00Z"}') == CLASSIFICATION_MALFORMED,
    "hour 24 → MALFORMED",
  );
  assert(
    classificationOf(1, '{"publishedAt":"2026-10-23 05:30:00Z"}') == CLASSIFICATION_MALFORMED,
    "space separator → MALFORMED",
  );

  // language: lowercase well-formed BCP 47 or private-use.
  assert(classificationOf(1, '{"language":"pt-br"}') == CLASSIFICATION_VALID, "region subtag valid");
  assert(classificationOf(1, '{"language":"x-private"}') == CLASSIFICATION_VALID, "private-use tag valid");
  assert(classificationOf(1, '{"language":"EN"}') == CLASSIFICATION_MALFORMED, "uppercase language → MALFORMED");
  assert(classificationOf(1, '{"language":"x"}') == CLASSIFICATION_MALFORMED, "bare x → MALFORMED");
  assert(classificationOf(1, '{"language":"a"}') == CLASSIFICATION_MALFORMED, "one-letter primary → MALFORMED");

  // contentDigest: base58btc multibase SHA-256 multihash.
  assert(classificationOf(1, '{"contentDigest":"zNotAHash"}') == CLASSIFICATION_MALFORMED, "bad digest → MALFORMED");
  assert(classificationOf(1, '{"contentDigest":"Qm0OIl"}') == CLASSIFICATION_MALFORMED, "no multibase z prefix");

  // extensions: object keyed by absolute URI, object values only.
  assert(
    classificationOf(1, '{"extensions":{"not-a-uri":{"a":1}}}') == CLASSIFICATION_MALFORMED,
    "non-URI extension key → MALFORMED",
  );
  assert(
    classificationOf(1, '{"extensions":{"https://a.example/v1":[1]}}') == CLASSIFICATION_MALFORMED,
    "array extension value → MALFORMED",
  );
  assert(classificationOf(1, '{"extensions":[]}') == CLASSIFICATION_MALFORMED, "extensions not an object");
});

test("non-v0 versions are retained as UNKNOWN and never parsed", () => {
  const fixtures = targetDataClassificationFixtures();

  // Perfectly valid v0 bytes under an unknown version stay UNKNOWN.
  const futureVersion = classifyTargetData(7, Bytes.fromHexString(fixtures[0].targetData));
  assert(futureVersion.classification == CLASSIFICATION_UNKNOWN, "version 7 → UNKNOWN");
  assert(futureVersion.metadata === null, "unknown version must not project v0 fields");

  // Version 0 never reaches an indexer (spec §7, contract-enforced); if it
  // ever did, it is retained defensively as UNKNOWN.
  const versionZero = classifyTargetData(0, Bytes.fromHexString("0x7b"));
  assert(versionZero.classification == CLASSIFICATION_UNKNOWN, "version 0 → UNKNOWN (defensive)");
});
