import assert from "node:assert/strict";
import test from "node:test";
import { hexToString } from "viem";
import { stringToHex } from "viem";
import {
  MAX_JSON_NESTING_DEPTH,
  a2aAgentTargetMetadata,
  a2aAgentTargetMetadataBytes,
  classifyTargetData,
  encodeTargetMetadataV0,
  findDuplicateJsonMemberNames,
  genericWebTargetMetadata,
  genericWebTargetMetadataBytes,
  nestingDepthOver128Bytes,
  numberOutsideF64RangeBytes,
  targetDataClassificationFixtures,
  unicodeTargetMetadata,
  unicodeTargetMetadataBytes,
  validateTargetMetadataV0Bytes,
  validateTargetMetadataV0Object,
} from "../dist/index.js";

test("compact encoder reproduces the pinned ADR-002 fixture bytes", () => {
  assert.equal(encodeTargetMetadataV0(genericWebTargetMetadata), genericWebTargetMetadataBytes);
  assert.equal(encodeTargetMetadataV0(a2aAgentTargetMetadata), a2aAgentTargetMetadataBytes);
  assert.equal(encodeTargetMetadataV0(unicodeTargetMetadata), unicodeTargetMetadataBytes);
});

test("unicode bytes are preserved exactly with no normalization", () => {
  const roundTripped = JSON.parse(hexToString(unicodeTargetMetadataBytes));
  assert.equal(roundTripped.title, "東京 \u{1F6F0}️");
  assert.equal(roundTripped.description, "café");
  // NFC description must not validate-or-encode into the NFD byte form.
  const nfd = encodeTargetMetadataV0({ ...unicodeTargetMetadata, description: "café" });
  assert.notEqual(nfd, unicodeTargetMetadataBytes);
});

test("classification fixtures classify per spec §11.2", () => {
  for (const fixture of targetDataClassificationFixtures) {
    const result = classifyTargetData(fixture.targetDataVersion, fixture.targetData);
    assert.equal(result.classification, fixture.expectedClassification, fixture.name);
    if (fixture.expectedClassification === "malformed") {
      assert.ok(result.errors.length > 0, `${fixture.name} should report errors`);
    }
  }
});

test("classifier never throws: version 0 is none, bad transport is malformed", () => {
  assert.deepEqual(classifyTargetData(0, "0x"), { classification: "none" });

  for (const badTransport of ["not-hex", "0x123", "0xzz", ""]) {
    const result = classifyTargetData(1, badTransport);
    assert.equal(result.classification, "malformed", JSON.stringify(badTransport));
    assert.ok(result.errors.length > 0);
  }
  assert.equal(validateTargetMetadataV0Bytes("not-hex").valid, false);
});

test("image rejects executable schemes and accepts non-executable image URIs", () => {
  const rejected = [
    "javascript:alert(1)",
    "vbscript:msgbox(1)",
    "data:text/html,<script>alert(1)</script>",
    "data:application/svg+xml,payload",
    "file:///etc/passwd",
  ];
  for (const image of rejected) {
    assert.equal(validateTargetMetadataV0Object({ image }).valid, false, image);
  }

  const accepted = [
    "https://example.com/a.png",
    "http://example.com/a.png",
    "ipfs://bafybeigdyrztx/example.png",
    "ar://abc123",
    "data:image/png;base64,iVBORw0KGgo=",
  ];
  for (const image of accepted) {
    assert.equal(validateTargetMetadataV0Object({ image }).valid, true, image);
  }
});

test("plain-text fields reject C1, bidi, and line-separator code points", () => {
  for (const title of ["a\u0085b", "a‮b", "a⁦b", "a b", "a b", "a‏b", "a؜b"]) {
    assert.equal(validateTargetMetadataV0Object({ title }).valid, false, JSON.stringify(title));
  }
  assert.equal(validateTargetMetadataV0Object({ title: "café 東京" }).valid, true);
});

test("language accepts private-use tags and still rejects irregular grandfathered tags", () => {
  assert.equal(validateTargetMetadataV0Object({ language: "x-klingon" }).valid, true);
  assert.equal(validateTargetMetadataV0Object({ language: "en-x-private" }).valid, true);
  assert.equal(validateTargetMetadataV0Object({ language: "i-klingon" }).valid, false);
  assert.equal(validateTargetMetadataV0Object({ language: "x-" }).valid, false);
});

test("encoder refuses values JSON.stringify would not represent faithfully", () => {
  const cases = [
    { pad: 1n },
    { when: new Date(0) },
    { n: Number.NaN },
    { n: Number.POSITIVE_INFINITY },
    { missing: undefined },
    { deep: [{ when: new Date(0) }] },
  ];
  for (const extensionValue of cases) {
    assert.throws(
      () => encodeTargetMetadataV0({ extensions: { "https://example.com/v1": extensionValue } }),
      TypeError,
      JSON.stringify(Object.keys(extensionValue)),
    );
  }
});

test("encoder orders member names by code point, not UTF-16 code units", () => {
  const bmpKey = "https://example.com/�";
  const astralKey = "https://example.com/\u{10400}";
  const encoded = hexToString(encodeTargetMetadataV0({ extensions: { [astralKey]: {}, [bmpKey]: {} } }));
  assert.ok(encoded.indexOf(bmpKey) !== -1 && encoded.indexOf(astralKey) !== -1);
  // U+FFFD (0xFFFD) sorts before U+10400 by code point; UTF-16 code units
  // (0xD801 < 0xFFFD) would order them the other way around.
  assert.ok(encoded.indexOf(bmpKey) < encoded.indexOf(astralKey));
});

test("byte-level duplicate detection decodes escaped member names at every depth", () => {
  assert.deepEqual(findDuplicateJsonMemberNames('{"title":"a","description":"b"}'), []);
  assert.deepEqual(findDuplicateJsonMemberNames('{"title":"a","title":"b"}'), ["title"]);
  assert.deepEqual(findDuplicateJsonMemberNames('{"title":"a","\\u0074itle":"b"}'), ["title"]);
  assert.deepEqual(findDuplicateJsonMemberNames('{"a":{"b":[{"c":1,"c":2}]}}'), ["c"]);
  // String *values* that repeat are not member names.
  assert.deepEqual(findDuplicateJsonMemberNames('{"a":"x","b":"x","c":["x","x"]}'), []);
  // Same key in sibling objects is legal.
  assert.deepEqual(findDuplicateJsonMemberNames('{"a":{"k":1},"b":{"k":2}}'), []);
});

test("serde-parity rules reject what JSON.parse alone would accept", () => {
  const overflow = validateTargetMetadataV0Bytes(numberOutsideF64RangeBytes);
  assert.equal(overflow.valid, false);
  assert.ok(overflow.errors.some((error) => error.includes("finite f64 range")));
  // Negative overflow and nested placement reject identically.
  const negative = validateTargetMetadataV0Bytes(
    stringToHex('{"extensions":{"https://agent.example/schemas/v1":{"a":[-1e999]}}}'),
  );
  assert.equal(negative.valid, false);
  assert.ok(negative.errors.some((error) => error.includes("finite f64 range")));

  const tooDeep = validateTargetMetadataV0Bytes(nestingDepthOver128Bytes);
  assert.equal(tooDeep.valid, false);
  assert.ok(tooDeep.errors.some((error) => error.includes(`${MAX_JSON_NESTING_DEPTH} levels`)));

  // The cap is <= MAX_JSON_NESTING_DEPTH, not < it: three wrapping containers
  // plus 125 arrays is exactly 128 levels and stays valid.
  const atLimit = stringToHex(
    `{"extensions":{"https://agent.example/schemas/v1":{"a":${"[".repeat(125)}${"]".repeat(125)}}}}`,
  );
  assert.equal(validateTargetMetadataV0Bytes(atLimit).valid, true);

  // Large-but-finite numbers remain valid JSON values.
  const finite = stringToHex('{"extensions":{"https://agent.example/schemas/v1":{"n":1e308}}}');
  assert.equal(validateTargetMetadataV0Bytes(finite).valid, true);
});

test("invalid UTF-8 and non-JSON bytes are invalid v0", () => {
  assert.deepEqual(validateTargetMetadataV0Bytes("0xff"), {
    valid: false,
    errors: ["targetData is not valid UTF-8"],
  });
  assert.deepEqual(validateTargetMetadataV0Bytes("0x7b"), {
    valid: false,
    errors: ["targetData is not valid JSON"],
  });
});

test("object validation enforces every v0 field rule", () => {
  const invalidCases = [
    [{}, "at least one core field"],
    [{ title: "a", unknownField: "x" }, "unknown top-level key"],
    [{ title: null }, "non-empty string"],
    [{ title: "" }, "non-empty string"],
    [{ title: "a".repeat(257) }, "exceeds 256"],
    [{ description: "a".repeat(1025) }, "exceeds 1024"],
    [{ title: "line\u0000break" }, "plain text"],
    [{ image: "/relative/path.png" }, "absolute URI"],
    [{ image: "https://example.com/a b.png" }, "absolute URI"],
    [{ semanticType: "Article" }, "absolute URI"],
    [{ contentType: "Text/HTML" }, "lowercase type/subtype"],
    [{ contentType: "text/html; charset=utf-8" }, "lowercase type/subtype"],
    [{ contentType: "texthtml" }, "lowercase type/subtype"],
    [{ publishedAt: "2026-13-01T00:00:00Z" }, "publishedAt"],
    [{ publishedAt: "2026-10-23T05:30:00+00:00" }, "publishedAt"],
    [{ publishedAt: "2026-10-23" }, "publishedAt"],
    [{ language: "EN" }, "BCP 47"],
    [{ language: "123" }, "BCP 47"],
    [{ contentDigest: "QmMissingMultibasePrefix" }, "multihash"],
    [{ contentDigest: "zNotBase58!!!" }, "multihash"],
    [{ extensions: [] }, "extensions"],
    [{ extensions: { "not-a-uri": { a: 1 } } }, "absolute URI"],
    [{ extensions: { "https://example.com/v1": "not-an-object" } }, "JSON object"],
    [{ extensions: {} }, "at least one core field"],
  ];

  for (const [value, needle] of invalidCases) {
    const result = validateTargetMetadataV0Object(value);
    assert.equal(result.valid, false, JSON.stringify(value));
    assert.ok(
      result.errors.some((error) => error.includes(needle)),
      `${JSON.stringify(value)} should mention "${needle}": ${JSON.stringify(result.errors)}`,
    );
  }

  assert.equal(validateTargetMetadataV0Object({ title: "a" }).valid, true);
  assert.equal(validateTargetMetadataV0Object({ extensions: { "https://example.com/v1": {} } }).valid, true);
  assert.equal(validateTargetMetadataV0Object(genericWebTargetMetadata).valid, true);
  assert.equal(validateTargetMetadataV0Object(a2aAgentTargetMetadata).valid, true);
});

test("encoder refuses invalid v0", () => {
  assert.throws(() => encodeTargetMetadataV0({ title: "" }), TypeError);
  assert.throws(() => encodeTargetMetadataV0({}), TypeError);
});

test("validator accepts the wire bytes of the pinned valid fixtures", () => {
  for (const bytes of [genericWebTargetMetadataBytes, a2aAgentTargetMetadataBytes, unicodeTargetMetadataBytes]) {
    assert.equal(validateTargetMetadataV0Bytes(bytes).valid, true);
  }
});
