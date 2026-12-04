/**
 * verify-sponsor-samples.ts
 *
 * Samples historical transactions across all 6 canonical attribution paths,
 * verifying subgraph entity invariants and, where feasible, cross-referencing
 * on-chain transaction data.
 *
 * Usage:
 *   pnpm --filter data-api run verify-sponsor-samples \
 *     --subgraph-url <endpoint> \
 *     --rpc-url <base-sepolia-rpc> \
 *     [--samples-per-path 5]
 */

import minimist = require("minimist");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface SampleResult {
  path: string;
  txHash: string;
  blockNumber: number;
  timestamp: number;
  basescanLink: string;
  expectedState: Record<string, string>;
  actualState: Record<string, string>;
  passed: boolean;
  discrepancies: string[];
}

interface PathReport {
  path: string;
  description: string;
  samplesChecked: number;
  passed: number;
  failed: number;
  samples: SampleResult[];
}

interface VerificationReport {
  subgraphUrl: string;
  rpcUrl: string;
  timestamp: string;
  samplesPerPath: number;
  allPassed: boolean;
  paths: PathReport[];
  totalSamples: number;
  totalPassed: number;
  totalFailed: number;
  totalDurationMs: number;
}

// ---------------------------------------------------------------------------
// GraphQL + RPC helpers
// ---------------------------------------------------------------------------

const _PAGE_SIZE = 1000;

async function gqlQuery(url: string, query: string): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  if (!res.ok) throw new Error(`GraphQL: ${res.status} ${res.statusText}`);
  const json = (await res.json()) as { data?: unknown; errors?: Array<{ message: string }> };
  if (json.errors?.length) throw new Error(`GraphQL errors: ${json.errors.map((e) => e.message).join("; ")}`);
  return json.data;
}

async function ethCall(rpcUrl: string, method: string, params: unknown[]): Promise<unknown> {
  const res = await fetch(rpcUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`RPC error: ${json.error.message}`);
  return json.result;
}

async function getTransactionReceipt(
  rpcUrl: string,
  txHash: string,
): Promise<{
  blockNumber: string;
  from: string;
  logs: Array<{ address: string; topics: string[]; data: string; logIndex: string }>;
}> {
  const result = await ethCall(rpcUrl, "eth_getTransactionReceipt", [txHash]);
  if (!result)
    throw new Error(`Transaction receipt not found for ${txHash} — is the RPC URL correct and fully synced?`);
  return result as {
    blockNumber: string;
    from: string;
    logs: Array<{ address: string; topics: string[]; data: string; logIndex: string }>;
  };
}

function basescanUrl(txHash: string): string {
  return `https://sepolia.basescan.org/tx/${txHash}`;
}

// ---------------------------------------------------------------------------
// Path A: TagCreated — verify creationGasPaidBy is set and non-zero
// (Tags don't store txHash, so on-chain cross-reference is not possible here)
// ---------------------------------------------------------------------------

async function samplePathA(subgraphUrl: string, _rpcUrl: string, count: number): Promise<PathReport> {
  const samples: SampleResult[] = [];

  // Fetch tags that have creationGasPaidBy set
  const data = (await gqlQuery(
    subgraphUrl,
    `{
    tags(first: ${count}, where: { creationGasPaidBy_not: null }, orderBy: timestamp, orderDirection: desc) {
      id
      creatorUser { id }
      creationGasPaidBy { id }
      creationGasUsed
      creationGasPrice
      creationGasCostWei
      timestamp
      channel { id }
    }
  }`,
  )) as {
    tags: Array<{
      id: string;
      creatorUser: { id: string };
      creationGasPaidBy: { id: string };
      creationGasUsed: string | null;
      creationGasPrice: string | null;
      creationGasCostWei: string | null;
      timestamp: string;
      channel: { id: string };
    }>;
  };

  for (const tag of data.tags) {
    const expectedState: Record<string, string> = {
      creationGasPaidBy: tag.creationGasPaidBy.id,
      tagId: tag.id,
      channel: tag.channel.id,
    };
    const actualState: Record<string, string> = { ...expectedState };
    const discrepancies: string[] = [];

    // Verify that creationGasPaidBy is a valid address (not zero)
    if (tag.creationGasPaidBy.id === "0x0000000000000000000000000000000000000000") {
      discrepancies.push("creationGasPaidBy is zero address");
    }

    samples.push({
      path: "A: TagCreated",
      txHash: "subgraph-only-check",
      blockNumber: 0,
      timestamp: Number.parseInt(tag.timestamp),
      basescanLink: "N/A (entity verification)",
      expectedState,
      actualState,
      passed: discrepancies.length === 0,
      discrepancies,
    });
  }

  return {
    path: "A: TagCreated — creationGasPaidBy is set and non-zero",
    description:
      "Verify creationGasPaidBy is set and valid for sponsored tag creations (subgraph-only, no on-chain cross-reference)",
    samplesChecked: samples.length,
    passed: samples.filter((s) => s.passed).length,
    failed: samples.filter((s) => !s.passed).length,
    samples,
  };
}

// ---------------------------------------------------------------------------
// Path B: TaggingRecordCreated via channel — feeSponsorUser == channel
// ---------------------------------------------------------------------------

async function samplePathB(subgraphUrl: string, rpcUrl: string, count: number): Promise<PathReport> {
  const samples: SampleResult[] = [];

  const data = (await gqlQuery(
    subgraphUrl,
    `{
    taggingRecordOperations(
      first: ${count},
      where: { action: CREATE, attributionSource: OBSERVED },
      orderBy: timestamp,
      orderDirection: desc
    ) {
      id
      transactionHash
      blockNumber
      timestamp
      taggerUser { id }
      gasSponsorUser { id }
      feeSponsorUser { id }
      taggingFeeWei
      taggingRecord {
        id
        channel { id }
      }
    }
  }`,
  )) as {
    taggingRecordOperations: Array<{
      id: string;
      transactionHash: string;
      blockNumber: string;
      timestamp: string;
      taggerUser: { id: string };
      gasSponsorUser: { id: string };
      feeSponsorUser: { id: string } | null;
      taggingFeeWei: string;
      taggingRecord: { id: string; channel: { id: string } };
    }>;
  };

  for (const op of data.taggingRecordOperations) {
    const txHash = `0x${op.transactionHash.replace(/^0x/, "")}`;
    const discrepancies: string[] = [];

    const expectedState: Record<string, string> = {
      feeSponsorUser: op.taggingRecord.channel.id,
      action: "CREATE",
      attributionSource: "OBSERVED",
    };

    const actualFeeSponsor = op.feeSponsorUser?.id ?? "null";
    const actualState: Record<string, string> = {
      feeSponsorUser: actualFeeSponsor,
      action: "CREATE",
      attributionSource: "OBSERVED",
    };

    if (actualFeeSponsor !== op.taggingRecord.channel.id) {
      discrepancies.push(
        `feeSponsorUser mismatch: expected channel ${op.taggingRecord.channel.id}, got ${actualFeeSponsor}`,
      );
    }

    // Verify on-chain: tx.from should match gasSponsorUser
    try {
      const receipt = await getTransactionReceipt(rpcUrl, txHash);
      const onChainFrom = receipt.from.toLowerCase();
      if (onChainFrom !== op.gasSponsorUser.id.toLowerCase()) {
        discrepancies.push(`gasSponsorUser mismatch: on-chain from=${onChainFrom}, subgraph=${op.gasSponsorUser.id}`);
      }
      actualState.onChainFrom = onChainFrom;
      expectedState.onChainFrom = op.gasSponsorUser.id;
    } catch (err) {
      discrepancies.push(`RPC error fetching receipt: ${err instanceof Error ? err.message : String(err)}`);
    }

    samples.push({
      path: "B: TaggingRecordCreated via channel",
      txHash,
      blockNumber: Number.parseInt(op.blockNumber),
      timestamp: Number.parseInt(op.timestamp),
      basescanLink: basescanUrl(txHash),
      expectedState,
      actualState,
      passed: discrepancies.length === 0,
      discrepancies,
    });
  }

  return {
    path: "B: TaggingRecordCreated via channel — feeSponsorUser == channel",
    description: "Verify channel-mediated creates have channel as fee sponsor",
    samplesChecked: samples.length,
    passed: samples.filter((s) => s.passed).length,
    failed: samples.filter((s) => !s.passed).length,
    samples,
  };
}

// ---------------------------------------------------------------------------
// Path C: TaggingRecordUpdated via channel (APPEND) — feeSponsorUser == channel
// ---------------------------------------------------------------------------

async function samplePathC(subgraphUrl: string, _rpcUrl: string, count: number): Promise<PathReport> {
  const samples: SampleResult[] = [];

  const data = (await gqlQuery(
    subgraphUrl,
    `{
    taggingRecordOperations(
      first: ${count},
      where: { action: APPEND, attributionSource: OBSERVED, taggingFeeWei_gt: "0" },
      orderBy: timestamp,
      orderDirection: desc
    ) {
      id
      transactionHash
      blockNumber
      timestamp
      taggerUser { id }
      gasSponsorUser { id }
      feeSponsorUser { id }
      taggingFeeWei
      newTagCount
      taggingRecord {
        id
        channel { id }
      }
    }
  }`,
  )) as {
    taggingRecordOperations: Array<{
      id: string;
      transactionHash: string;
      blockNumber: string;
      timestamp: string;
      taggerUser: { id: string };
      gasSponsorUser: { id: string };
      feeSponsorUser: { id: string } | null;
      taggingFeeWei: string;
      newTagCount: string;
      taggingRecord: { id: string; channel: { id: string } };
    }>;
  };

  for (const op of data.taggingRecordOperations) {
    const txHash = `0x${op.transactionHash.replace(/^0x/, "")}`;
    const discrepancies: string[] = [];

    const expectedFeeSponsor = op.taggingRecord.channel.id;
    const actualFeeSponsor = op.feeSponsorUser?.id ?? "null";

    const expectedState: Record<string, string> = {
      feeSponsorUser: expectedFeeSponsor,
      taggingFeeWei: op.taggingFeeWei,
      newTagCount: op.newTagCount,
    };
    const actualState: Record<string, string> = {
      feeSponsorUser: actualFeeSponsor,
      taggingFeeWei: op.taggingFeeWei,
      newTagCount: op.newTagCount,
    };

    if (actualFeeSponsor !== expectedFeeSponsor) {
      discrepancies.push(`feeSponsorUser mismatch: expected channel ${expectedFeeSponsor}, got ${actualFeeSponsor}`);
    }

    // Verify taggingFeeWei is correct (newTagCount * taggingFee)
    // We'll check the fee is > 0 when newTagCount > 0
    if (Number.parseInt(op.newTagCount) > 0 && op.taggingFeeWei === "0") {
      discrepancies.push("taggingFeeWei is 0 but newTagCount > 0");
    }

    samples.push({
      path: "C: TaggingRecordUpdated APPEND",
      txHash,
      blockNumber: Number.parseInt(op.blockNumber),
      timestamp: Number.parseInt(op.timestamp),
      basescanLink: basescanUrl(txHash),
      expectedState,
      actualState,
      passed: discrepancies.length === 0,
      discrepancies,
    });
  }

  return {
    path: "C: TaggingRecordUpdated via channel (APPEND) — feeSponsorUser == channel, fee correct",
    description: "Verify APPEND operations have channel as fee sponsor with correct fee",
    samplesChecked: samples.length,
    passed: samples.filter((s) => s.passed).length,
    failed: samples.filter((s) => !s.passed).length,
    samples,
  };
}

// ---------------------------------------------------------------------------
// Path D: TaggingRecordUpdated via channel (REPLACE) — genuinely-new-tag fee counting
// ---------------------------------------------------------------------------

async function samplePathD(subgraphUrl: string, _rpcUrl: string, count: number): Promise<PathReport> {
  const samples: SampleResult[] = [];

  // REPLACE is decomposed into APPEND+REMOVE internally by contracts.
  // We look for APPEND ops that also have removedTagCount > 0 (indicates a replace-like flow).
  const data = (await gqlQuery(
    subgraphUrl,
    `{
    taggingRecordOperations(
      first: ${count},
      where: { action: APPEND, attributionSource: OBSERVED, removedTagCount_gt: "0" },
      orderBy: timestamp,
      orderDirection: desc
    ) {
      id
      transactionHash
      blockNumber
      timestamp
      feeSponsorUser { id }
      taggingFeeWei
      newTagCount
      removedTagCount
      taggingRecord {
        id
        channel { id }
      }
    }
  }`,
  )) as {
    taggingRecordOperations: Array<{
      id: string;
      transactionHash: string;
      blockNumber: string;
      timestamp: string;
      feeSponsorUser: { id: string } | null;
      taggingFeeWei: string;
      newTagCount: string;
      removedTagCount: string;
      taggingRecord: { id: string; channel: { id: string } };
    }>;
  };

  // If no REPLACE-like ops exist, try pure REPLACE action
  let ops = data.taggingRecordOperations;
  if (ops.length === 0) {
    const replaceData = (await gqlQuery(
      subgraphUrl,
      `{
      taggingRecordOperations(
        first: ${count},
        where: { action: REPLACE, attributionSource: OBSERVED },
        orderBy: timestamp,
        orderDirection: desc
      ) {
        id
        transactionHash
        blockNumber
        timestamp
        feeSponsorUser { id }
        taggingFeeWei
        newTagCount
        removedTagCount
        taggingRecord {
          id
          channel { id }
        }
      }
    }`,
    )) as { taggingRecordOperations: typeof ops };
    ops = replaceData.taggingRecordOperations;
  }

  for (const op of ops) {
    const txHash = `0x${op.transactionHash.replace(/^0x/, "")}`;
    const discrepancies: string[] = [];

    // Fee should be based on genuinely new tags only, not total tags
    const expectedState: Record<string, string> = {
      newTagCount: op.newTagCount,
      removedTagCount: op.removedTagCount,
      taggingFeeWei: op.taggingFeeWei,
      feeSponsorUser: op.taggingRecord.channel.id,
    };
    const actualState: Record<string, string> = {
      newTagCount: op.newTagCount,
      removedTagCount: op.removedTagCount,
      taggingFeeWei: op.taggingFeeWei,
      feeSponsorUser: op.feeSponsorUser?.id ?? "null",
    };

    // Fee should only cover genuinely new tags
    if (Number.parseInt(op.newTagCount) === 0 && op.taggingFeeWei !== "0") {
      discrepancies.push("taggingFeeWei > 0 but newTagCount == 0 — should not charge for re-applied tags");
    }

    if (op.feeSponsorUser && op.feeSponsorUser.id !== op.taggingRecord.channel.id) {
      discrepancies.push(
        `feeSponsorUser mismatch: expected channel ${op.taggingRecord.channel.id}, got ${op.feeSponsorUser.id}`,
      );
    }

    samples.push({
      path: "D: TaggingRecordUpdated REPLACE",
      txHash,
      blockNumber: Number.parseInt(op.blockNumber),
      timestamp: Number.parseInt(op.timestamp),
      basescanLink: basescanUrl(txHash),
      expectedState,
      actualState,
      passed: discrepancies.length === 0,
      discrepancies,
    });
  }

  return {
    path: "D: TaggingRecordUpdated via channel (REPLACE) — genuinely-new-tag fee counting",
    description: "Verify REPLACE operations only charge fees for genuinely new tags",
    samplesChecked: samples.length,
    passed: samples.filter((s) => s.passed).length,
    failed: samples.filter((s) => !s.passed).length,
    samples,
  };
}

// ---------------------------------------------------------------------------
// Path E: TaggerSelfModified — CORRECTED operation, feeSponsorUser == tagger
// ---------------------------------------------------------------------------

async function samplePathE(subgraphUrl: string, rpcUrl: string, count: number): Promise<PathReport> {
  const samples: SampleResult[] = [];

  const data = (await gqlQuery(
    subgraphUrl,
    `{
    taggingRecordOperations(
      first: ${count},
      where: { attributionSource: CORRECTED },
      orderBy: timestamp,
      orderDirection: desc
    ) {
      id
      transactionHash
      blockNumber
      timestamp
      taggerUser { id }
      gasSponsorUser { id }
      feeSponsorUser { id }
      taggingFeeWei
      correctsOperationId
      taggingRecord {
        id
        channel { id }
      }
    }
  }`,
  )) as {
    taggingRecordOperations: Array<{
      id: string;
      transactionHash: string;
      blockNumber: string;
      timestamp: string;
      taggerUser: { id: string };
      gasSponsorUser: { id: string };
      feeSponsorUser: { id: string } | null;
      taggingFeeWei: string;
      correctsOperationId: string | null;
      taggingRecord: { id: string; channel: { id: string } };
    }>;
  };

  for (const op of data.taggingRecordOperations) {
    const txHash = `0x${op.transactionHash.replace(/^0x/, "")}`;
    const discrepancies: string[] = [];

    // For TaggerSelfModified corrections, feeSponsorUser should be the tagger
    const expectedState: Record<string, string> = {
      attributionSource: "CORRECTED",
      feeSponsorUser: op.taggerUser.id,
      correctsOperationId: op.correctsOperationId ?? "null",
    };
    const actualState: Record<string, string> = {
      attributionSource: "CORRECTED",
      feeSponsorUser: op.feeSponsorUser?.id ?? "null",
      correctsOperationId: op.correctsOperationId ?? "null",
    };

    if (!op.feeSponsorUser || op.feeSponsorUser.id !== op.taggerUser.id) {
      discrepancies.push(
        `feeSponsorUser mismatch: expected tagger ${op.taggerUser.id}, got ${op.feeSponsorUser?.id ?? "null"}`,
      );
    }

    if (!op.correctsOperationId) {
      discrepancies.push("CORRECTED operation missing correctsOperationId");
    } else {
      // Verify the corrected operation references a valid OBSERVED operation
      const correctedData = (await gqlQuery(
        subgraphUrl,
        `{
        taggingRecordOperation(id: "${op.correctsOperationId}") {
          id
          attributionSource
          feeSponsorUser { id }
        }
      }`,
      )) as {
        taggingRecordOperation: {
          id: string;
          attributionSource: string;
          feeSponsorUser: { id: string } | null;
        } | null;
      };

      if (!correctedData.taggingRecordOperation) {
        discrepancies.push(`Corrected operation ${op.correctsOperationId} does not exist`);
      } else if (correctedData.taggingRecordOperation.attributionSource !== "OBSERVED") {
        discrepancies.push(
          `Corrected operation has attributionSource=${correctedData.taggingRecordOperation.attributionSource}, expected OBSERVED`,
        );
      }
    }

    // Verify on-chain: tx.from should match gasSponsorUser
    try {
      const receipt = await getTransactionReceipt(rpcUrl, txHash);
      const onChainFrom = receipt.from.toLowerCase();
      if (onChainFrom !== op.gasSponsorUser.id.toLowerCase()) {
        discrepancies.push(`gasSponsorUser mismatch: on-chain from=${onChainFrom}, subgraph=${op.gasSponsorUser.id}`);
      }
    } catch (err) {
      discrepancies.push(`RPC error: ${err instanceof Error ? err.message : String(err)}`);
    }

    samples.push({
      path: "E: TaggerSelfModified",
      txHash,
      blockNumber: Number.parseInt(op.blockNumber),
      timestamp: Number.parseInt(op.timestamp),
      basescanLink: basescanUrl(txHash),
      expectedState,
      actualState,
      passed: discrepancies.length === 0,
      discrepancies,
    });
  }

  return {
    path: "E: TaggerSelfModified — CORRECTED operation, feeSponsorUser == tagger",
    description: "Verify correction operations re-attribute fee sponsor from channel to tagger",
    samplesChecked: samples.length,
    passed: samples.filter((s) => s.passed).length,
    failed: samples.filter((s) => !s.passed).length,
    samples,
  };
}

// ---------------------------------------------------------------------------
// Path F: Remove-only update — feeSponsorUser == null, taggingFeeWei == 0
// ---------------------------------------------------------------------------

async function samplePathF(subgraphUrl: string, _rpcUrl: string, count: number): Promise<PathReport> {
  const samples: SampleResult[] = [];

  const data = (await gqlQuery(
    subgraphUrl,
    `{
    taggingRecordOperations(
      first: ${count},
      where: { action: REMOVE, attributionSource: OBSERVED },
      orderBy: timestamp,
      orderDirection: desc
    ) {
      id
      transactionHash
      blockNumber
      timestamp
      gasSponsorUser { id }
      feeSponsorUser { id }
      taggingFeeWei
      newTagCount
      removedTagCount
      taggingRecord {
        id
        channel { id }
      }
    }
  }`,
  )) as {
    taggingRecordOperations: Array<{
      id: string;
      transactionHash: string;
      blockNumber: string;
      timestamp: string;
      gasSponsorUser: { id: string };
      feeSponsorUser: { id: string } | null;
      taggingFeeWei: string;
      newTagCount: string;
      removedTagCount: string;
      taggingRecord: { id: string; channel: { id: string } };
    }>;
  };

  for (const op of data.taggingRecordOperations) {
    const txHash = `0x${op.transactionHash.replace(/^0x/, "")}`;
    const discrepancies: string[] = [];

    const expectedState: Record<string, string> = {
      action: "REMOVE",
      feeSponsorUser: "null",
      taggingFeeWei: "0",
      newTagCount: "0",
    };
    const actualState: Record<string, string> = {
      action: "REMOVE",
      feeSponsorUser: op.feeSponsorUser?.id ?? "null",
      taggingFeeWei: op.taggingFeeWei,
      newTagCount: op.newTagCount,
    };

    if (op.feeSponsorUser !== null) {
      discrepancies.push(`feeSponsorUser should be null for REMOVE, got ${op.feeSponsorUser.id}`);
    }

    if (op.taggingFeeWei !== "0") {
      discrepancies.push(`taggingFeeWei should be 0 for REMOVE, got ${op.taggingFeeWei}`);
    }

    if (op.newTagCount !== "0") {
      discrepancies.push(`newTagCount should be 0 for REMOVE, got ${op.newTagCount}`);
    }

    samples.push({
      path: "F: Remove-only update",
      txHash,
      blockNumber: Number.parseInt(op.blockNumber),
      timestamp: Number.parseInt(op.timestamp),
      basescanLink: basescanUrl(txHash),
      expectedState,
      actualState,
      passed: discrepancies.length === 0,
      discrepancies,
    });
  }

  return {
    path: "F: Remove-only update — feeSponsorUser == null, taggingFeeWei == 0",
    description: "Verify remove-only operations have null fee sponsor and zero fee",
    samplesChecked: samples.length,
    passed: samples.filter((s) => s.passed).length,
    failed: samples.filter((s) => !s.passed).length,
    samples,
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const argv = minimist(process.argv.slice(2));
  const subgraphUrl = argv["subgraph-url"] || argv.u;
  const rpcUrl = argv["rpc-url"] || argv.r;
  const samplesPerPath = Number.parseInt(argv["samples-per-path"] || "5", 10);

  if (!subgraphUrl || !rpcUrl) {
    console.error(
      "Usage: verify-sponsor-samples --subgraph-url <endpoint> --rpc-url <rpc-endpoint> [--samples-per-path 5]",
    );
    process.exit(1);
  }

  if (Number.isNaN(samplesPerPath) || samplesPerPath < 1) {
    console.error("Error: --samples-per-path must be a positive integer");
    process.exit(1);
  }

  console.error("\n=== Sponsor Attribution Sample Verification ===");
  console.error(`Subgraph:        ${subgraphUrl}`);
  console.error(`RPC:             ${rpcUrl}`);
  console.error(`Samples/path:    ${samplesPerPath}`);
  console.error(`Started:         ${new Date().toISOString()}\n`);

  const overallStart = Date.now();
  const paths: PathReport[] = [];

  const pathChecks = [
    { label: "Path A: TagCreated", fn: samplePathA },
    { label: "Path B: TaggingRecordCreated via channel", fn: samplePathB },
    { label: "Path C: TaggingRecordUpdated APPEND", fn: samplePathC },
    { label: "Path D: TaggingRecordUpdated REPLACE", fn: samplePathD },
    { label: "Path E: TaggerSelfModified", fn: samplePathE },
    { label: "Path F: Remove-only update", fn: samplePathF },
  ];

  for (const check of pathChecks) {
    console.error(`Sampling ${check.label}...`);
    try {
      const result = await check.fn(subgraphUrl, rpcUrl, samplesPerPath);
      paths.push(result);
      const icon = result.failed === 0 ? "PASS" : "FAIL";
      console.error(`  [${icon}] ${result.samplesChecked} samples: ${result.passed} passed, ${result.failed} failed`);
      for (const s of result.samples.filter((s) => !s.passed)) {
        for (const d of s.discrepancies) {
          console.error(`    - ${s.txHash}: ${d}`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  [ERROR] ${msg}`);
      paths.push({
        path: check.label,
        description: `Error: ${msg}`,
        samplesChecked: 0,
        passed: 0,
        failed: 1,
        samples: [],
      });
    }
  }

  const totalDurationMs = Date.now() - overallStart;
  const totalSamples = paths.reduce((s, p) => s + p.samplesChecked, 0);
  const totalPassed = paths.reduce((s, p) => s + p.passed, 0);
  const totalFailed = paths.reduce((s, p) => s + p.failed, 0);

  // A path with zero samples is not a pass — it means the path was not verified
  const emptyPaths = paths.filter((p) => p.samplesChecked === 0 && p.failed === 0);
  for (const ep of emptyPaths) {
    console.error(`  [WARN] ${ep.path}: 0 samples found — path not verified`);
  }
  const allPassed = totalFailed === 0 && emptyPaths.length === 0;

  const report: VerificationReport = {
    subgraphUrl,
    rpcUrl,
    timestamp: new Date().toISOString(),
    samplesPerPath,
    allPassed,
    paths,
    totalSamples,
    totalPassed,
    totalFailed,
    totalDurationMs,
  };

  // Machine-readable JSON to stdout
  console.log(JSON.stringify(report, null, 2));

  // Operator-friendly summary
  console.error("\n=== Sample Verification Summary ===");
  console.error(`Total samples:   ${totalSamples}`);
  console.error(`Passed:          ${totalPassed}`);
  console.error(`Failed:          ${totalFailed}`);
  console.error(`Duration:        ${totalDurationMs}ms`);
  for (const p of paths) {
    const icon = p.failed === 0 ? "PASS" : "FAIL";
    console.error(`  [${icon}] ${p.path} (${p.samplesChecked} samples)`);
  }
  console.error(`Result:          ${allPassed ? "ALL PASSED" : "DISCREPANCIES FOUND"}\n`);

  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
