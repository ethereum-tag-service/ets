/**
 * Placeholder rules of the consumer check: a runtime part counts as checked
 * only where the parsed document has a value. Run with
 * `pnpm check:graphql:test` (node:test).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { DYNAMIC, prepareDocument, validateDocument } from "./check-consumer-queries.mjs";
import { ROOT } from "./repo-module-loader.mjs";
import { buildSubgraphApiSchema } from "./subgraph-api-schema.mjs";

const schema = buildSubgraphApiSchema(readFileSync(join(ROOT, "apps/data-api/schema.graphql"), "utf8"));

/** An evaluated literal whose `${...}` parts are runtime values named in `sources`. */
function literal(strings, ...sources) {
  return { text: strings.join(DYNAMIC), dynamic: sources };
}

function check(alternative) {
  const prepared = prepareDocument(alternative);
  const errors = validateDocument(schema, { file: join(ROOT, "fixture.ts"), line: 1, ...prepared });
  return { ...prepared, errors };
}

test("a runtime filter key is not a value (P3)", () => {
  const result = check(literal`query P3 { tags(where: { id_gt: "0", ${"runtimeKey"}: true }) { id } }`);
  assert.deepEqual(result.unresolved, ["runtimeKey"]);
});

test("a runtime field after a comma is not a value (P6)", () => {
  const result = check(literal`query P6 { tags(first: 5) { id, ${"runtimeFields"} } }`);
  assert.deepEqual(result.unresolved, ["runtimeFields"]);
});

test("a runtime selection with no separator is not a value", () => {
  const result = check(literal`query P7 { tags(first: 5) { id ${"runtimeFields"} } }`);
  assert.deepEqual(result.unresolved, ["runtimeFields"]);
});

test("a runtime argument value is checked around", () => {
  const result = check(literal`{ users(first: ${"PAGE_SIZE"}, where: { isSponsor: true }, orderBy: id) { id } }`);
  assert.deepEqual(result.unresolved, []);
  assert.equal(result.placeholders.length, 1);
  assert.deepEqual(result.errors, []);
});

test("a runtime value inside a string is checked around", () => {
  const result = check(
    literal`{ taggingRecordOperations(where: { feeSponsorUser: "${"sponsor.id"}", id_gt: "${"lastId"}" }) { id } }`,
  );
  assert.deepEqual(result.unresolved, []);
  assert.equal(result.placeholders.length, 2);
  assert.deepEqual(result.errors, []);
});

test("a runtime list item is checked around", () => {
  const result = check(literal`{ taggingRecordOperations(where: { id_in: [${"idList"}] }) { id } }`);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(result.errors, []);
});

test("a runtime value for a non-null argument is checked around", () => {
  const result = check(literal`{ tag(id: ${"tagId"}) { id status } }`);
  assert.deepEqual(result.unresolved, []);
  assert.deepEqual(result.errors, []);
});

test("names around a runtime value are still checked", () => {
  const result = check(literal`{ tags(first: ${"n"}, where: { status: MINTED, nope_gt: "${"x"}" }) { id gone } }`);
  assert.deepEqual(result.unresolved, []);
  const messages = result.errors.map((e) => e.message);
  assert.ok(messages.some((m) => m.includes('Value "MINTED" does not exist in "TagStatus" enum')));
  assert.ok(messages.some((m) => m.includes('Field "nope_gt" is not defined by type "Tag_filter"')));
  assert.ok(messages.some((m) => m.includes('Cannot query field "gone" on type "Tag"')));
});
