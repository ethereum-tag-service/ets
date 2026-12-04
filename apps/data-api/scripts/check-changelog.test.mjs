/**
 * Rules of the subgraph changelog check. Run with
 * `pnpm check:subgraph-changelog:test` (node:test).
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  CHANGELOG_PATH,
  PLACEHOLDER,
  SUBGRAPH_SOURCES,
  checkChangelog,
  compareVersions,
  filesChangedSince,
  parseArguments,
  parseEntries,
  parseVersion,
  readVersionSource,
  runCli,
  subgraphSourcesIn,
} from "./check-changelog.mjs";

const DATA_API_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const DEPLOYMENT_A = "`QmbZnxwsR8QwBQrTKRx4Dxdwfeje9xDdjUdK8QL5yhuxcD`";
const DEPLOYMENT_B = "`QmXrYCBYcn2gzJuHBVCHzjnE9De7FYVcmZD61hycDTgx4r`";

function entry(
  version,
  { studio = "2026-12-02", network = "2026-12-03", deploymentId = DEPLOYMENT_A, sections = true } = {},
) {
  const lines = [`## ${version}`, ""];
  if (studio !== null) lines.push(`- **Deployed to Graph Studio:** ${studio}`);
  if (network !== null) lines.push(`- **Published to The Graph Network:** ${network}`);
  if (deploymentId !== null) lines.push(`- **Deployment ID:** ${deploymentId}`);
  if (sections) {
    lines.push(
      "",
      "### What changed",
      "",
      "A field was added.",
      "",
      "### Query changes",
      "",
      "No query changes needed.",
    );
  }
  return lines.join("\n");
}

function changelog(...entries) {
  return ["# Subgraph", "", ...entries, "", "## 2025-10-15", "", "### Changed", "- Older history."].join("\n\n");
}

const unpublished = (version) =>
  entry(version, {
    studio: `${PLACEHOLDER} (date, YYYY-MM-DD)`,
    network: `${PLACEHOLDER} (date, YYYY-MM-DD)`,
    deploymentId: `${PLACEHOLDER} (Qm…)`,
  });

test("parses and orders versions", () => {
  assert.deepEqual(parseVersion("v0.1.5"), [0, 1, 5]);
  assert.deepEqual(parseVersion("0.1.5"), [0, 1, 5]);
  assert.throws(() => parseVersion("0.1"), /not a version/);
  assert.ok(compareVersions([0, 1, 10], [0, 1, 9]) > 0);
  assert.equal(compareVersions([0, 1, 4], [0, 1, 4]), 0);
});

test("reads the version label from version.ts text", () => {
  assert.deepEqual(readVersionSource('export const version = "0.1.4";\n'), [0, 1, 4]);
  assert.throws(() => readVersionSource("export const other = 1;"), /does not contain/);
});

test("reads published-version entries and ignores other headings", () => {
  const entries = parseEntries(changelog(entry("v0.1.4"), entry("v0.1.3", { deploymentId: DEPLOYMENT_B })));
  assert.deepEqual(
    entries.map((item) => item.version.join(".")),
    ["0.1.4", "0.1.3"],
  );
  assert.equal(entries[0].fields["Deployed to Graph Studio"], "2026-12-02");
  assert.equal(entries[0].fields["Published to The Graph Network"], "2026-12-03");
  assert.equal(entries[1].fields["Deployment ID"], DEPLOYMENT_B);
});

test("passes when the version in version.ts has a complete entry", () => {
  assert.deepEqual(checkChangelog(changelog(entry("v0.1.4"), entry("v0.1.3")), { current: [0, 1, 4] }), []);
});

test("fails when the version in version.ts has no entry", () => {
  const problems = checkChangelog(changelog(entry("v0.1.4"), entry("v0.1.3")), { current: [0, 1, 5] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /No entry for v0\.1\.5, the version in apps\/data-api\/src\/version\.ts/);
});

test("fails when there is no published-version entry at all", () => {
  const problems = checkChangelog("# Subgraph\n\n## 0.0.6\n\n- old\n", { current: [0, 1, 4] });
  assert.match(problems[0], /no published-version entry/);
});

test("allows placeholders only on an entry newer than version.ts", () => {
  const text = changelog(unpublished("v0.1.5"), entry("v0.1.4"));
  assert.deepEqual(checkChangelog(text, { current: [0, 1, 4] }), []);

  // Once version.ts moves to 0.1.5 the entry must carry the real dates and ID.
  const problems = checkChangelog(text, { current: [0, 1, 5] });
  assert.deepEqual(problems, [
    'v0.1.5 is the version in src/version.ts or older, and its "Deployed to Graph Studio" holds the placeholder "TO BE FILLED AT PUBLISH".',
    'v0.1.5 is the version in src/version.ts or older, and its "Published to The Graph Network" holds the placeholder "TO BE FILLED AT PUBLISH".',
    'v0.1.5 is the version in src/version.ts or older, and its "Deployment ID" holds the placeholder "TO BE FILLED AT PUBLISH".',
  ]);
});

test("accepts a date that was not recorded, for either date", () => {
  const text = changelog(
    entry("v0.1.4", { studio: "Not recorded. Between 2026-12-02 and 2026-12-03.", network: "Not recorded." }),
  );
  assert.deepEqual(checkChangelog(text, { current: [0, 1, 4] }), []);
});

test("rejects unreadable or missing facts", () => {
  const badStudio = checkChangelog(changelog(entry("v0.1.4", { studio: "last week" })), { current: [0, 1, 4] });
  assert.deepEqual(badStudio, ['v0.1.4 has an unreadable "Deployed to Graph Studio" value: "last week".']);

  const badNetwork = checkChangelog(changelog(entry("v0.1.4", { network: "2026-12-03 or so" })), {
    current: [0, 1, 4],
  });
  assert.match(badNetwork[0], /unreadable "Published to The Graph Network" value/);

  const badId = checkChangelog(changelog(entry("v0.1.4", { deploymentId: "Qm123" })), { current: [0, 1, 4] });
  assert.match(badId[0], /unreadable "Deployment ID" value/);

  const missing = checkChangelog(changelog(entry("v0.1.4", { studio: null, network: null, deploymentId: null })), {
    current: [0, 1, 4],
  });
  assert.deepEqual(missing, [
    'v0.1.4 has no "- **Deployed to Graph Studio:**" line.',
    'v0.1.4 has no "- **Published to The Graph Network:**" line.',
    'v0.1.4 has no "- **Deployment ID:**" line.',
  ]);
});

test("requires both sections, with content", () => {
  const none = checkChangelog(changelog(entry("v0.1.4", { sections: false })), { current: [0, 1, 4] });
  assert.deepEqual(none, ['v0.1.4 has no "### What changed" section.', 'v0.1.4 has no "### Query changes" section.']);

  const empty = `${entry("v0.1.4", { sections: false })}\n\n### What changed\n\n### Query changes\n\nNo query changes needed.`;
  assert.deepEqual(checkChangelog(changelog(empty), { current: [0, 1, 4] }), [
    'v0.1.4 has an empty "### What changed" section.',
  ]);
});

test("requires newest first, without duplicates", () => {
  const outOfOrder = checkChangelog(changelog(entry("v0.1.3"), entry("v0.1.4")), { current: [0, 1, 4] });
  assert.deepEqual(outOfOrder, ["Entries are not newest first: v0.1.3 and v0.1.4."]);

  const duplicate = checkChangelog(changelog(entry("v0.1.4"), entry("v0.1.4")), { current: [0, 1, 4] });
  assert.deepEqual(duplicate, ["v0.1.4 has two entries."]);
});

test("--publishing requires an entry for the version being deployed", () => {
  const withoutNext = changelog(entry("v0.1.4"));
  const problems = checkChangelog(withoutNext, { current: [0, 1, 4], publishing: [0, 1, 5] });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /No entry for v0\.1\.5, the version being published/);

  // The deployment ID does not exist before the deploy, so placeholders pass
  // here, whether or not version.ts has already been moved to that version.
  const withNext = changelog(unpublished("v0.1.5"), entry("v0.1.4"));
  assert.deepEqual(checkChangelog(withNext, { current: [0, 1, 4], publishing: [0, 1, 5] }), []);
  assert.deepEqual(checkChangelog(withNext, { current: [0, 1, 5], publishing: [0, 1, 5] }), []);

  // An older entry must still be complete while publishing.
  const olderIncomplete = changelog(unpublished("v0.1.5"), unpublished("v0.1.4"));
  assert.equal(checkChangelog(olderIncomplete, { current: [0, 1, 5], publishing: [0, 1, 5] }).length, 3);
});

test("pull-request mode: subgraph sources changed and no next entry fails", () => {
  const problems = checkChangelog(changelog(entry("v0.1.4")), {
    current: [0, 1, 4],
    changedSources: ["apps/data-api/schema.graphql", "apps/data-api/src/mappings/ETSChannel.ts"],
  });
  assert.deepEqual(problems, [
    "These files change what the subgraph serves: apps/data-api/schema.graphql, apps/data-api/src/mappings/ETSChannel.ts. " +
      "Add an entry for the next version (newer than v0.1.4) to apps/data-api/CHANGELOG.md.",
  ]);
});

test("pull-request mode: subgraph sources changed, next entry present and changelog changed passes", () => {
  const text = changelog(unpublished("v0.1.5"), entry("v0.1.4"));
  assert.deepEqual(
    checkChangelog(text, {
      current: [0, 1, 4],
      changedSources: ["apps/data-api/schema.graphql"],
      changelogChanged: true,
    }),
    [],
  );
});

test("pull-request mode: a next entry already on the base does not cover a new change", () => {
  // v0.1.5 sits on main with placeholders; a later pull request edits a
  // mapping and leaves CHANGELOG.md alone.
  const text = changelog(unpublished("v0.1.5"), entry("v0.1.4"));
  const problems = checkChangelog(text, {
    current: [0, 1, 4],
    changedSources: ["apps/data-api/src/mappings/ETS.ts"],
    changelogChanged: false,
  });
  assert.deepEqual(problems, [
    "These files change what the subgraph serves: apps/data-api/src/mappings/ETS.ts. " +
      "apps/data-api/CHANGELOG.md does not differ from the base. Describe this change in the entry for the next version.",
  ]);
});

test("pull-request mode: changing the changelog without a next entry still fails", () => {
  const problems = checkChangelog(changelog(entry("v0.1.4")), {
    current: [0, 1, 4],
    changedSources: ["apps/data-api/schema.graphql"],
    changelogChanged: true,
  });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /Add an entry for the next version \(newer than v0\.1\.4\)/);
});

test("pull-request mode: subgraph sources unchanged passes without a next entry", () => {
  assert.deepEqual(checkChangelog(changelog(entry("v0.1.4")), { current: [0, 1, 4], changedSources: [] }), []);
});

test("picks the subgraph sources out of a list of changed files", () => {
  assert.deepEqual(
    subgraphSourcesIn([
      "apps/data-api/schema.graphql",
      "apps/data-api/src/mappings/ETS.ts",
      "apps/data-api/src/entities/Tag.ts",
      "apps/data-api/src/utils/helpers.ts",
      "apps/data-api/templates/subgraph.yaml.mustache",
      "apps/data-api/scripts/generate-yaml.ts",
      "packages/contracts/src/abi-data/ETSChannel.abi.json",
      "apps/data-api/src/version.ts",
      "apps/data-api/CHANGELOG.md",
      "apps/data-api/tests/channel/ets-channel.test.ts",
      "apps/data-api/scripts/deploy.ts",
      "apps/explorer/lib/subgraph.ts",
      // Not ABI files, and not under abi-data.
      "packages/contracts/src/abi-data/README.md",
      "packages/contracts/src/abis.ts",
      "packages/contracts/src/deployments.ts",
    ]),
    [
      "apps/data-api/schema.graphql",
      "apps/data-api/src/mappings/ETS.ts",
      "apps/data-api/src/entities/Tag.ts",
      "apps/data-api/src/utils/helpers.ts",
      "apps/data-api/templates/subgraph.yaml.mustache",
      "apps/data-api/scripts/generate-yaml.ts",
      "packages/contracts/src/abi-data/ETSChannel.abi.json",
    ],
  );
  assert.equal(SUBGRAPH_SOURCES.length, 7);
  assert.equal(CHANGELOG_PATH, "apps/data-api/CHANGELOG.md");
});

test("a file renamed out of a covered directory still counts, because renames are not paired", () => {
  // With --no-renames git lists the old path (deleted) and the new path
  // (added). With rename detection it would list only the new path.
  const fakeGit = (args) => {
    if (args[0] === "diff") {
      assert.ok(args.includes("--no-renames"), "the diff must not pair renames");
      return "apps/data-api/src/mappings/ETS.ts\napps/data-api/src/handlers/ETS.ts";
    }
    return "abc";
  };
  const changed = filesChangedSince("origin/main", fakeGit);
  assert.deepEqual(subgraphSourcesIn(changed), ["apps/data-api/src/mappings/ETS.ts"]);
});

test("lists files changed since the merge base, and fails on a base ref that cannot be compared", () => {
  const calls = [];
  const fakeGit = (args) => {
    calls.push(args.join(" "));
    if (args[0] === "rev-parse") return "abc";
    if (args[0] === "merge-base") return "base123";
    return "apps/data-api/schema.graphql\nREADME.md";
  };
  assert.deepEqual(filesChangedSince("origin/main", fakeGit), ["apps/data-api/schema.graphql", "README.md"]);
  assert.deepEqual(calls, [
    "rev-parse --verify --quiet origin/main^{commit}",
    "merge-base origin/main HEAD",
    "diff --name-only --no-renames base123 --",
  ]);

  assert.deepEqual(
    filesChangedSince("origin/main", (args) => (args[0] === "diff" ? "" : "x")),
    [],
  );

  const missingRef = () => {
    throw new Error("fatal: Needed a single revision");
  };
  assert.throws(() => filesChangedSince("no-such-ref", missingRef), /cannot compare with base ref "no-such-ref"/);

  // A shallow checkout resolves the ref but has no merge base.
  const noMergeBase = (args) => {
    if (args[0] === "merge-base") throw new Error("exit 1");
    return "abc";
  };
  assert.throws(() => filesChangedSince("origin/main", noMergeBase), /shares no history with HEAD/);
});

test("parses command-line arguments", () => {
  const options = parseArguments([
    "--publishing",
    "0.1.5",
    "--base",
    "origin/main",
    "--changelog",
    "a.md",
    "--version-file",
    "v.ts",
  ]);
  assert.deepEqual(options, { publishing: [0, 1, 5], base: "origin/main", changelog: "a.md", versionFile: "v.ts" });
  assert.throws(() => parseArguments(["--publishing"]), /Unknown or incomplete argument/);
  assert.throws(() => parseArguments(["--base", ""]), /Unknown or incomplete argument/);
  assert.throws(() => parseArguments(["--other", "x"]), /Unknown or incomplete argument/);
});

test("the repository's changelog passes for the version in version.ts", () => {
  const current = readVersionSource(readFileSync(join(DATA_API_DIR, "src/version.ts"), "utf8"));
  const text = readFileSync(join(DATA_API_DIR, "CHANGELOG.md"), "utf8");
  assert.deepEqual(checkChangelog(text, { current }), []);
});

test("runCli reports problems and exits 1; passes and exits 0", () => {
  const lines = [];
  const output = { log: (line) => lines.push(line), error: (line) => lines.push(line) };

  assert.equal(runCli([], output), 0);
  assert.match(lines.join("\n"), /Subgraph changelog has an entry for v\d+\.\d+\.\d+/);

  lines.length = 0;
  assert.equal(runCli(["--publishing", "9.9.9"], output), 1);
  assert.match(lines.join("\n"), /No entry for v9\.9\.9, the version being published/);

  lines.length = 0;
  assert.equal(runCli(["--changelog", join(DATA_API_DIR, "does-not-exist.md")], output), 1);
  assert.match(lines.join("\n"), /check-changelog: /);
});

test("runCli --base with a ref that does not exist is an error, not a pass", () => {
  const lines = [];
  const output = { log: (line) => lines.push(line), error: (line) => lines.push(line) };

  assert.equal(runCli(["--base", "refs/heads/no-such-branch-for-check-changelog"], output), 1);
  assert.match(lines.join("\n"), /check-changelog: cannot compare with base ref/);
});
