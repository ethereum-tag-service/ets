#!/usr/bin/env node
/**
 * Checks `apps/data-api/CHANGELOG.md`, the changelog of published subgraph
 * versions. It checks that entries exist and are complete in structure. It
 * does not check what an entry says.
 *
 *   node apps/data-api/scripts/check-changelog.mjs
 *   node apps/data-api/scripts/check-changelog.mjs --base <git ref>
 *   node apps/data-api/scripts/check-changelog.mjs --publishing 0.1.5
 *
 * The version label has one source: `apps/data-api/src/version.ts`.
 * `scripts/deploy.ts` labels a Studio deploy `v<version>` from it, and
 * `scripts/stack/services/cloud-subgraph.sh` bumps it for the deploy. The
 * committed value is the latest published version.
 *
 * Every mode checks structure:
 * - published-version entries (`## vX.Y.Z`) are in descending order with no
 *   duplicates;
 * - each has `Deployed to Graph Studio`, `Published to The Graph Network` and
 *   `Deployment ID` lines and non-empty `### What changed` and
 *   `### Query changes` sections;
 * - the entry for the version in `version.ts`, and every older one, states
 *   each date (or `Not recorded.`) and a deployment ID. Only an entry newer
 *   than `version.ts`, written before its version is published, may hold the
 *   `TO BE FILLED AT PUBLISH` placeholders.
 *
 * Without arguments (CI on every run): the version in `version.ts` has an
 * entry.
 *
 * With `--base <git ref>` (CI on pull requests): when a file that decides
 * what the subgraph serves differs from the merge base with that ref
 * (SUBGRAPH_SOURCES below; renames count under both paths), the changelog
 * has an entry for a version newer than the one in `version.ts`, and
 * CHANGELOG.md itself differs from the merge base. A missing ref is an
 * error.
 *
 * With `--publishing <version>` (run by `scripts/deploy.ts` and
 * `cloud-subgraph.sh` before a Studio deploy): that version has an entry.
 * Its dates and deployment ID may be placeholders, because the deployment ID
 * exists only after the deploy.
 */

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_CHANGELOG = path.join(SCRIPT_DIR, "..", "CHANGELOG.md");
const DEFAULT_VERSION_FILE = path.join(SCRIPT_DIR, "..", "src", "version.ts");
const REPO_ROOT = path.join(SCRIPT_DIR, "..", "..", "..");

export const PLACEHOLDER = "TO BE FILLED AT PUBLISH";

export const CHANGELOG_PATH = "apps/data-api/CHANGELOG.md";

/**
 * Repository paths whose change means the next published version differs.
 * A `prefix` covers every file under a directory; `suffix` narrows it.
 */
export const SUBGRAPH_SOURCES = [
  { path: "apps/data-api/schema.graphql" },
  { prefix: "apps/data-api/src/mappings/" },
  { prefix: "apps/data-api/src/entities/" },
  { prefix: "apps/data-api/src/utils/" },
  { path: "apps/data-api/templates/subgraph.yaml.mustache" },
  // Fills the manifest template: data sources, addresses, start blocks, ABI paths.
  { path: "apps/data-api/scripts/generate-yaml.ts" },
  // The committed contract ABIs. An event or function the subgraph binds to
  // changes here when the contract changes.
  { prefix: "packages/contracts/src/abi-data/", suffix: ".abi.json" },
];

const REQUIRED_SECTIONS = ["### What changed", "### Query changes"];
const DATE_OR_NOT_RECORDED = (text) => /^\d{4}-\d{2}-\d{2}$/.test(text) || /^Not recorded\./.test(text);
const REQUIRED_FIELDS = [
  { label: "Deployed to Graph Studio", isComplete: DATE_OR_NOT_RECORDED },
  { label: "Published to The Graph Network", isComplete: DATE_OR_NOT_RECORDED },
  { label: "Deployment ID", isComplete: (text) => /^`Qm[1-9A-HJ-NP-Za-km-z]{44}`$/.test(text) },
];

/** "0.1.5" or "v0.1.5" -> [0, 1, 5]. Throws on anything else. */
export function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(String(text).trim());
  if (!match) throw new Error(`"${text}" is not a version like 0.1.5`);
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

const formatVersion = (version) => `v${version.join(".")}`;

/** Reads `export const version = "x.y.z"` from the text of version.ts. */
export function readVersionSource(text) {
  const match = /export const version\s*=\s*"([^"]+)"/.exec(text);
  if (!match) throw new Error('version.ts does not contain `export const version = "x.y.z"`');
  return parseVersion(match[1]);
}

/**
 * Published-version entries of the changelog, in file order. An entry starts
 * at a `## vX.Y.Z` heading and ends at the next `## ` heading.
 */
export function parseEntries(changelog) {
  const entries = [];
  let current = null;
  for (const line of changelog.split(/\r?\n/)) {
    if (line.startsWith("## ")) {
      const heading = /^## (v\d+\.\d+\.\d+)\s*$/.exec(line);
      current = heading ? { version: parseVersion(heading[1]), lines: [] } : null;
      if (current) entries.push(current);
      continue;
    }
    if (current) current.lines.push(line);
  }
  return entries.map((entry) => ({
    version: entry.version,
    fields: Object.fromEntries(REQUIRED_FIELDS.map(({ label }) => [label, fieldValue(entry.lines, label)])),
    sectionBodies: Object.fromEntries(REQUIRED_SECTIONS.map((section) => [section, sectionBody(entry.lines, section)])),
  }));
}

function fieldValue(lines, name) {
  const prefix = `- **${name}:**`;
  const line = lines.find((candidate) => candidate.startsWith(prefix));
  return line === undefined ? null : line.slice(prefix.length).trim();
}

/** Text of a section, or null when the entry has no such heading. */
function sectionBody(lines, section) {
  const start = lines.findIndex((line) => line.trim() === section);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith("### "));
  return (end === -1 ? rest : rest.slice(0, end)).join("\n").trim();
}

/**
 * Problems with the changelog, as a list of sentences. Empty when it passes.
 * - `current`: the version in version.ts.
 * - `publishing`: the version about to be deployed, or null.
 * - `changedSources`: in pull-request mode, the SUBGRAPH_SOURCES files that
 *   differ from the base (an empty list when none do); otherwise null.
 * - `changelogChanged`: in pull-request mode, whether CHANGELOG.md itself
 *   differs from the base.
 */
export function checkChangelog(
  changelog,
  { current, publishing = null, changedSources = null, changelogChanged = false },
) {
  const problems = [];
  const entries = parseEntries(changelog);

  if (entries.length === 0) {
    return ["CHANGELOG.md has no published-version entry (a `## vX.Y.Z` heading)."];
  }

  for (let index = 1; index < entries.length; index += 1) {
    const order = compareVersions(entries[index - 1].version, entries[index].version);
    const pair = `${formatVersion(entries[index - 1].version)} and ${formatVersion(entries[index].version)}`;
    if (order === 0) problems.push(`${formatVersion(entries[index].version)} has two entries.`);
    if (order < 0) problems.push(`Entries are not newest first: ${pair}.`);
  }

  for (const entry of entries) {
    const name = formatVersion(entry.version);
    // cloud-subgraph.sh bumps version.ts to the version being published for
    // the deploy, so that version counts as unpublished too.
    const unpublished =
      compareVersions(entry.version, current) > 0 ||
      (publishing !== null && compareVersions(entry.version, publishing) >= 0);

    for (const section of REQUIRED_SECTIONS) {
      const body = entry.sectionBodies[section];
      if (body === null) problems.push(`${name} has no "${section}" section.`);
      else if (body === "") problems.push(`${name} has an empty "${section}" section.`);
    }

    for (const { label, isComplete } of REQUIRED_FIELDS) {
      const value = entry.fields[label];
      if (value === null) {
        problems.push(`${name} has no "- **${label}:**" line.`);
      } else if (value.includes(PLACEHOLDER)) {
        if (!unpublished) {
          problems.push(
            `${name} is the version in src/version.ts or older, and its "${label}" holds the placeholder "${PLACEHOLDER}".`,
          );
        }
      } else if (!isComplete(value)) {
        problems.push(`${name} has an unreadable "${label}" value: "${value}".`);
      }
    }
  }

  const required = publishing ?? current;
  if (!entries.some((entry) => compareVersions(entry.version, required) === 0)) {
    problems.push(
      publishing
        ? `No entry for ${formatVersion(required)}, the version being published. Add "## ${formatVersion(required)}" to apps/data-api/CHANGELOG.md before deploying.`
        : `No entry for ${formatVersion(required)}, the version in apps/data-api/src/version.ts.`,
    );
  }

  if (changedSources !== null && changedSources.length > 0) {
    const hasNext = entries.some((entry) => compareVersions(entry.version, current) > 0);
    if (!hasNext) {
      problems.push(
        `These files change what the subgraph serves: ${changedSources.join(", ")}. ` +
          `Add an entry for the next version (newer than ${formatVersion(current)}) to ${CHANGELOG_PATH}.`,
      );
    } else if (!changelogChanged) {
      // An unpublished entry can already be on the base, written for an
      // earlier change. This change has to be described in it too.
      problems.push(
        `These files change what the subgraph serves: ${changedSources.join(", ")}. ` +
          `${CHANGELOG_PATH} does not differ from the base. Describe this change in the entry for the next version.`,
      );
    }
  }

  return problems;
}

/** The SUBGRAPH_SOURCES files among `files` (repository-relative paths). */
export function subgraphSourcesIn(files) {
  return files.filter((file) =>
    SUBGRAPH_SOURCES.some((source) =>
      source.path !== undefined
        ? file === source.path
        : file.startsWith(source.prefix) && (source.suffix === undefined || file.endsWith(source.suffix)),
    ),
  );
}

function git(args) {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

/**
 * Repository-relative paths that differ between the merge base of `base` and
 * HEAD, and the working tree. Throws when `base` cannot be resolved or has no
 * merge base with HEAD, so a shallow checkout fails instead of passing.
 */
export function filesChangedSince(base, runGit = git) {
  let mergeBase;
  try {
    runGit(["rev-parse", "--verify", "--quiet", `${base}^{commit}`]);
    mergeBase = runGit(["merge-base", base, "HEAD"]);
  } catch {
    throw new Error(
      `cannot compare with base ref "${base}": it is not in this checkout or shares no history with HEAD. Fetch it with full history (fetch-depth: 0).`,
    );
  }
  if (mergeBase === "") {
    throw new Error(`cannot compare with base ref "${base}": no merge base with HEAD.`);
  }
  // --no-renames: a file renamed out of a covered directory is listed under
  // its old path as well, so the rename counts as a change to that directory.
  const output = runGit(["diff", "--name-only", "--no-renames", mergeBase, "--"]);
  return output === "" ? [] : output.split("\n");
}

export function parseArguments(argv) {
  const options = { publishing: null, base: null, changelog: DEFAULT_CHANGELOG, versionFile: DEFAULT_VERSION_FILE };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    const value = argv[index + 1];
    if (value === undefined || value === "") throw new Error(`Unknown or incomplete argument: ${flag}`);
    if (flag === "--publishing") options.publishing = parseVersion(value);
    else if (flag === "--base") options.base = value;
    else if (flag === "--changelog") options.changelog = value;
    else if (flag === "--version-file") options.versionFile = value;
    else throw new Error(`Unknown or incomplete argument: ${flag}`);
    index += 1;
  }
  return options;
}

export function runCli(argv, output = console) {
  let options;
  let current;
  let changelog;
  let changedSources = null;
  let changelogChanged = false;
  try {
    options = parseArguments(argv);
    current = readVersionSource(fs.readFileSync(options.versionFile, "utf8"));
    changelog = fs.readFileSync(options.changelog, "utf8");
    if (options.base !== null) {
      const changedFiles = filesChangedSince(options.base);
      changedSources = subgraphSourcesIn(changedFiles);
      changelogChanged = changedFiles.includes(CHANGELOG_PATH);
    }
  } catch (error) {
    output.error(`check-changelog: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  const problems = checkChangelog(changelog, {
    current,
    publishing: options.publishing,
    changedSources,
    changelogChanged,
  });
  if (problems.length > 0) {
    output.error("Subgraph changelog check failed (apps/data-api/CHANGELOG.md):");
    for (const problem of problems) output.error(`  - ${problem}`);
    output.error('See docs/deployment/DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes".');
    return 1;
  }

  const checked = options.publishing ?? current;
  output.log(
    `Subgraph changelog has an entry for ${formatVersion(checked)}; ${parseEntries(changelog).length} entries valid.`,
  );
  if (changedSources !== null) {
    output.log(
      changedSources.length === 0
        ? `No subgraph source differs from ${options.base}; no entry for a next version is required.`
        : `${changedSources.length} subgraph source file(s) differ from ${options.base}; an entry newer than ${formatVersion(current)} is present and ${CHANGELOG_PATH} differs too.`,
    );
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(runCli(process.argv.slice(2)));
}
