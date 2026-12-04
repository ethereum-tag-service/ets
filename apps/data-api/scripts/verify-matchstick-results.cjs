#!/usr/bin/env node

const fs = require("node:fs");

function stripAnsi(value) {
  let result = "";

  for (let index = 0; index < value.length; index += 1) {
    if (value.charCodeAt(index) === 27 && value[index + 1] === "[") {
      index += 2;
      while (index < value.length) {
        const code = value.charCodeAt(index);
        if (code >= 0x40 && code <= 0x7e) {
          break;
        }
        index += 1;
      }
      continue;
    }
    result += value[index];
  }

  return result;
}

function normalizedLines(log) {
  return log
    .split(/\r?\n/)
    .map(stripAnsi)
    .map((line) => line.trim());
}

function parseMatchstickResults(log, options = {}) {
  const lines = normalizedLines(log);
  const summaries = [];

  for (const line of lines) {
    const success = line.match(/^All (\d+) tests passed!(?:\s.*)?$/);
    if (success) {
      const total = Number.parseInt(success[1], 10);
      summaries.push({ failed: 0, passed: total, total });
      continue;
    }

    const result = line.match(/^(\d+) failed, (\d+) passed, (\d+) total$/);
    if (result) {
      summaries.push({
        failed: Number.parseInt(result[1], 10),
        passed: Number.parseInt(result[2], 10),
        total: Number.parseInt(result[3], 10),
      });
    }
  }

  if (summaries.length !== 1) {
    throw new Error(`expected exactly one Matchstick result summary, found ${summaries.length}`);
  }

  const summary = summaries[0];
  if (summary.total === 0) {
    throw new Error("Matchstick reported zero tests");
  }
  if (summary.failed + summary.passed !== summary.total) {
    throw new Error("Matchstick result counts are inconsistent");
  }
  if (summary.failed !== 0 || lines.includes("Failed tests:")) {
    throw new Error(`Matchstick reported ${summary.failed} failed test(s)`);
  }
  if (summary.passed !== summary.total) {
    throw new Error("Matchstick did not report every test as passing");
  }

  if (options.expectedTests !== undefined && summary.total !== options.expectedTests) {
    throw new Error(`expected ${options.expectedTests} tests, Matchstick reported ${summary.total}`);
  }
  if (options.expectedSuite && !lines.includes(options.expectedSuite)) {
    throw new Error(`expected Matchstick suite ${options.expectedSuite}`);
  }

  return summary;
}

function parseArguments(argv) {
  const options = {};
  let logPath;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === "--expected-tests") {
      const value = argv[index + 1];
      if (!value || !/^[1-9]\d*$/.test(value)) {
        throw new Error("--expected-tests requires a positive integer");
      }
      options.expectedTests = Number.parseInt(value, 10);
      index += 1;
    } else if (argument === "--expected-suite") {
      const value = argv[index + 1];
      if (!value) {
        throw new Error("--expected-suite requires a suite name");
      }
      options.expectedSuite = value;
      index += 1;
    } else if (!logPath) {
      logPath = argument;
    } else {
      throw new Error(`unexpected argument: ${argument}`);
    }
  }

  if (!logPath) {
    throw new Error("usage: verify-matchstick-results.cjs <log> [--expected-tests N] [--expected-suite NAME]");
  }

  return { logPath, options };
}

function runCli(argv, dependencies = {}) {
  const readFile = dependencies.readFile || ((file) => fs.readFileSync(file, "utf8"));
  const writeOutput = dependencies.writeOutput || console.log;
  const writeError = dependencies.writeError || console.error;

  try {
    const { logPath, options } = parseArguments(argv);
    const summary = parseMatchstickResults(readFile(logPath), options);
    writeOutput(`Verified Matchstick results: ${summary.passed}/${summary.total} tests passed`);
    return 0;
  } catch (error) {
    writeError(`Invalid Matchstick results: ${error.message}`);
    return 1;
  }
}

if (require.main === module) {
  process.exitCode = runCli(process.argv.slice(2));
}

module.exports = { parseArguments, parseMatchstickResults, runCli };
