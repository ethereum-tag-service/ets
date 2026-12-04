// Drift guard for the AssemblyScript copy of the target-data classification
// fixtures. The canonical rows live in
// packages/channel-api-types/src/targetDataFixtures.ts
// (targetDataClassificationFixtures); AssemblyScript tests cannot import that
// package, so tests/shared/targetDataClassificationFixtures.ts carries a
// literal copy. This test fails when the copy diverges from the canonical
// export in any row, order, byte, or classification.
//
// Run via `pnpm test:classification-fixtures`, which builds the
// channel-api-types package first.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const packageEntry = path.resolve(here, "../../../packages/channel-api-types/dist/index.js");
const assemblyScriptCopyPath = path.resolve(here, "../tests/shared/targetDataClassificationFixtures.ts");

const CLASSIFICATION_TO_SCHEMA_ENUM = {
  valid: "VALID",
  malformed: "MALFORMED",
  unknown: "UNKNOWN",
};

function parseAssemblyScriptRows(source) {
  const rowPattern = /new ClassificationFixture\(\s*"([^"]+)",\s*(\d+),\s*"(0x[0-9a-fA-F]*)",\s*"(\w+)",?\s*\)/g;
  const rows = [];
  for (const match of source.matchAll(rowPattern)) {
    rows.push({
      name: match[1],
      targetDataVersion: Number(match[2]),
      targetData: match[3].toLowerCase(),
      expectedClassification: match[4],
    });
  }
  return rows;
}

test("AssemblyScript fixture copy matches the canonical channel-api-types rows exactly", async () => {
  let packageModule;
  try {
    packageModule = await import(pathToFileURL(packageEntry).href);
  } catch (error) {
    assert.fail(
      `Could not import ${packageEntry} — build it first: ` +
        `pnpm --filter @ethereum-tag-service/channel-api-types build (${error.message})`,
    );
  }

  const canonicalRows = packageModule.targetDataClassificationFixtures;
  assert.ok(Array.isArray(canonicalRows) && canonicalRows.length > 0, "canonical fixture export must be non-empty");

  const copiedRows = parseAssemblyScriptRows(readFileSync(assemblyScriptCopyPath, "utf8"));
  assert.equal(
    copiedRows.length,
    canonicalRows.length,
    "AssemblyScript copy must carry every canonical fixture row (same order)",
  );

  canonicalRows.forEach((canonical, index) => {
    const copied = copiedRows[index];
    const expectedEnum = CLASSIFICATION_TO_SCHEMA_ENUM[canonical.expectedClassification];
    assert.ok(expectedEnum, `unmapped canonical classification '${canonical.expectedClassification}'`);
    assert.deepEqual(
      copied,
      {
        name: canonical.name,
        targetDataVersion: canonical.targetDataVersion,
        targetData: canonical.targetData.toLowerCase(),
        expectedClassification: expectedEnum,
      },
      `fixture row ${index} ('${canonical.name}') drifted from the canonical package export`,
    );
  });
});
