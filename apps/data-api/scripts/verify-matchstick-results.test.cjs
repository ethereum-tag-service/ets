const assert = require("node:assert/strict");
const test = require("node:test");

const { parseArguments, parseMatchstickResults, runCli } = require("./verify-matchstick-results.cjs");

const SUCCESS_LOG = `
Compiling...
perf/perf-ops
All 3 tests passed! 😎
`;

test("accepts one non-empty all-pass summary", () => {
  assert.deepEqual(parseMatchstickResults(SUCCESS_LOG), { failed: 0, passed: 3, total: 3 });
});

test("accepts ANSI-decorated output and exact expectations", () => {
  const log = "\u001b[32mperf/perf-ops\u001b[0m\n\u001b[32mAll 3 tests passed! 😎\u001b[0m";
  assert.equal(parseMatchstickResults(log, { expectedSuite: "perf/perf-ops", expectedTests: 3 }).total, 3);
});

test("rejects a failure summary even when the producer exits zero", () => {
  const log = "perf/perf-ops\nFailed tests:\n3 failed, 0 passed, 3 total\n";
  assert.throws(() => parseMatchstickResults(log), /reported 3 failed/);
});

test("rejects zero-test and missing summaries", () => {
  assert.throws(() => parseMatchstickResults("All 0 tests passed!"), /zero tests/);
  assert.throws(() => parseMatchstickResults("Compiling..."), /exactly one/);
});

test("rejects multiple or inconsistent summaries", () => {
  assert.throws(() => parseMatchstickResults("All 3 tests passed!\n1 failed, 2 passed, 3 total"), /exactly one/);
  assert.throws(() => parseMatchstickResults("0 failed, 2 passed, 3 total"), /inconsistent/);
});

test("rejects expected count and suite mismatches", () => {
  assert.throws(() => parseMatchstickResults(SUCCESS_LOG, { expectedTests: 4 }), /expected 4 tests/);
  assert.throws(() => parseMatchstickResults(SUCCESS_LOG, { expectedSuite: "tag/tag" }), /expected Matchstick suite/);
});

test("CLI exits nonzero for a failed Matchstick log", () => {
  const errors = [];
  const status = runCli(["matchstick.log"], {
    readFile: () => "1 failed, 0 passed, 1 total\n",
    writeError: (message) => errors.push(message),
    writeOutput: () => assert.fail("failure output must not be accepted"),
  });

  assert.equal(status, 1);
  assert.match(errors[0], /Invalid Matchstick results/);
});

test("CLI enforces expected suite and test-count flags", () => {
  const outputs = [];
  const errors = [];
  const dependencies = {
    readFile: () => SUCCESS_LOG,
    writeError: (message) => errors.push(message),
    writeOutput: (message) => outputs.push(message),
  };

  assert.equal(
    runCli(["matchstick.log", "--expected-tests", "3", "--expected-suite", "perf/perf-ops"], dependencies),
    0,
  );
  assert.match(outputs[0], /3\/3 tests passed/);

  assert.equal(runCli(["matchstick.log", "--expected-tests", "4"], dependencies), 1);
  assert.equal(runCli(["matchstick.log", "--expected-suite", "tag/tag"], dependencies), 1);
  assert.equal(errors.length, 2);
});

test("argument parser rejects missing or invalid expectation values", () => {
  assert.throws(() => parseArguments(["matchstick.log", "--expected-tests"]), /positive integer/);
  assert.throws(() => parseArguments(["matchstick.log", "--expected-tests", "0"]), /positive integer/);
  assert.throws(() => parseArguments(["matchstick.log", "--expected-suite"]), /requires a suite name/);
  assert.throws(() => parseArguments(["matchstick.log", "extra.log"]), /unexpected argument/);
});
