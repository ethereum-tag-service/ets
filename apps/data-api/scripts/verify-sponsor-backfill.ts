import minimist = require("minimist");

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface InvariantResult {
  name: string;
  family: string;
  passed: boolean;
  checked: number;
  driftEntities?: DriftEntity[];
  summary: string;
  durationMs: number;
  paginationStats?: { pages: number; totalFetched: number };
}

interface DriftEntity {
  id: string;
  field: string;
  expected: string;
  actual: string;
  drift: string;
}

interface VerificationReport {
  subgraphUrl: string;
  timestamp: string;
  allPassed: boolean;
  results: InvariantResult[];
  totalDurationMs: number;
}

// ---------------------------------------------------------------------------
// GraphQL helpers
// ---------------------------------------------------------------------------

const PAGE_SIZE = 1000;

async function gqlQuery(url: string, query: string, variables: Record<string, unknown> = {}): Promise<unknown> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new Error(`GraphQL request failed: ${res.status} ${res.statusText}`);
  }
  const json = (await res.json()) as { data?: unknown; errors?: Array<{ message: string }> };
  if (json.errors?.length) {
    throw new Error(`GraphQL errors: ${json.errors.map((e) => e.message).join("; ")}`);
  }
  return json.data;
}

/** Paginate through a subgraph entity using id_gt cursor pattern. */
async function paginateAll<T extends { id: string }>(
  url: string,
  entityQuery: (lastId: string) => string,
): Promise<{ items: T[]; pages: number }> {
  const items: T[] = [];
  let lastId = "";
  let pages = 0;

  while (true) {
    const query = entityQuery(lastId);
    const data = (await gqlQuery(url, query)) as Record<string, T[]>;
    const keys = Object.keys(data);
    if (keys.length === 0) {
      throw new Error(`paginateAll: GraphQL response has no entity key — check query:\n${query}`);
    }
    if (keys.length > 1) {
      throw new Error(`paginateAll: GraphQL response has multiple keys (${keys.join(", ")}) — expected exactly one`);
    }
    const batch = data[keys[0]];
    pages++;
    if (!batch || batch.length === 0) break;
    items.push(...batch);
    lastId = batch[batch.length - 1].id;
    if (batch.length < PAGE_SIZE) break;
  }

  return { items, pages };
}

// ---------------------------------------------------------------------------
// Invariant checks
// ---------------------------------------------------------------------------

/** QUERY 1: User fee-sponsor aggregates match operation sums */
async function checkUserFeeSponsorAggregates(url: string): Promise<InvariantResult> {
  const start = Date.now();
  const driftEntities: DriftEntity[] = [];

  // Fetch all sponsor users
  const { items: sponsors, pages: sponsorPages } = await paginateAll<{
    id: string;
    totalTaggingFeesSponsoredWei: string;
    taggingRecordsFeeSponsored: string;
  }>(
    url,
    (lastId) => `{
    users(first: ${PAGE_SIZE}, where: { isSponsor: true, id_gt: "${lastId}" }, orderBy: id) {
      id
      totalTaggingFeesSponsoredWei
      taggingRecordsFeeSponsored
    }
  }`,
  );

  // For each sponsor, sum authoritative operations where they are feeSponsorUser
  let totalChecked = 0;
  for (const sponsor of sponsors) {
    totalChecked++;

    // Fetch all operations where this user is feeSponsorUser
    const { items: operations } = await paginateAll<{
      id: string;
      taggingFeeWei: string;
      attributionSource: string;
      correctsOperationId: string | null;
    }>(
      url,
      (lastId) => `{
      taggingRecordOperations(
        first: ${PAGE_SIZE},
        where: { feeSponsorUser: "${sponsor.id}", id_gt: "${lastId}" },
        orderBy: id
      ) {
        id
        taggingFeeWei
        attributionSource
        correctsOperationId
      }
    }`,
    );

    // Build set of superseded OBSERVED operation IDs
    const supersededIds = new Set<string>();
    for (const op of operations) {
      if (op.attributionSource === "CORRECTED" && op.correctsOperationId) {
        supersededIds.add(op.correctsOperationId);
      }
    }

    // Sum authoritative operations only:
    //   OBSERVED ops that are NOT superseded + CORRECTED ops
    let feeSum = BigInt(0);
    let feeCount = 0;
    for (const op of operations) {
      if (op.attributionSource === "OBSERVED" && supersededIds.has(op.id)) {
        continue; // superseded
      }
      feeSum += BigInt(op.taggingFeeWei);
      feeCount++;
    }

    const expectedFee = BigInt(sponsor.totalTaggingFeesSponsoredWei);
    const expectedCount = BigInt(sponsor.taggingRecordsFeeSponsored);

    if (feeSum !== expectedFee) {
      driftEntities.push({
        id: sponsor.id,
        field: "totalTaggingFeesSponsoredWei",
        expected: expectedFee.toString(),
        actual: feeSum.toString(),
        drift: (feeSum - expectedFee).toString(),
      });
    }

    if (BigInt(feeCount) !== expectedCount) {
      driftEntities.push({
        id: sponsor.id,
        field: "taggingRecordsFeeSponsored",
        expected: expectedCount.toString(),
        actual: feeCount.toString(),
        drift: (BigInt(feeCount) - expectedCount).toString(),
      });
    }
  }

  const passed = driftEntities.length === 0;
  return {
    name: "User fee-sponsor aggregates match operation sums",
    family: "QUERY_1_USER_FEE_SPONSOR",
    passed,
    checked: totalChecked,
    driftEntities: driftEntities.length > 0 ? driftEntities : undefined,
    summary: passed
      ? `All ${totalChecked} sponsor users reconcile`
      : `${driftEntities.length} drift(s) across ${totalChecked} sponsors`,
    durationMs: Date.now() - start,
    paginationStats: { pages: sponsorPages, totalFetched: sponsors.length },
  };
}

/** QUERY 2: Channel fee-sponsor aggregates match operation sums */
async function checkChannelFeeSponsorAggregates(url: string): Promise<InvariantResult> {
  const start = Date.now();
  const driftEntities: DriftEntity[] = [];

  const { items: channels, pages } = await paginateAll<{
    id: string;
    totalTaggingFeesSponsoredWei: string;
    taggingRecordsFeeSponsored: string;
  }>(
    url,
    (lastId) => `{
    channels(first: ${PAGE_SIZE}, where: { totalTaggingFeesSponsoredWei_gt: "0", id_gt: "${lastId}" }, orderBy: id) {
      id
      totalTaggingFeesSponsoredWei
      taggingRecordsFeeSponsored
    }
  }`,
  );

  let totalChecked = 0;
  for (const channel of channels) {
    totalChecked++;

    // Channel.id is the channel address. In operations, feeSponsorUser references user addresses.
    // For channel-level sponsorship, we look at operations where feeSponsorUser == channel.id
    const { items: operations } = await paginateAll<{
      id: string;
      taggingFeeWei: string;
      attributionSource: string;
      correctsOperationId: string | null;
    }>(
      url,
      (lastId) => `{
      taggingRecordOperations(
        first: ${PAGE_SIZE},
        where: { feeSponsorUser: "${channel.id}", id_gt: "${lastId}" },
        orderBy: id
      ) {
        id
        taggingFeeWei
        attributionSource
        correctsOperationId
      }
    }`,
    );

    const supersededIds = new Set<string>();
    for (const op of operations) {
      if (op.attributionSource === "CORRECTED" && op.correctsOperationId) {
        supersededIds.add(op.correctsOperationId);
      }
    }

    let feeSum = BigInt(0);
    let feeCount = 0;
    for (const op of operations) {
      if (op.attributionSource === "OBSERVED" && supersededIds.has(op.id)) continue;
      feeSum += BigInt(op.taggingFeeWei);
      feeCount++;
    }

    const expectedFee = BigInt(channel.totalTaggingFeesSponsoredWei);
    const expectedCount = BigInt(channel.taggingRecordsFeeSponsored);

    if (feeSum !== expectedFee) {
      driftEntities.push({
        id: channel.id,
        field: "totalTaggingFeesSponsoredWei",
        expected: expectedFee.toString(),
        actual: feeSum.toString(),
        drift: (feeSum - expectedFee).toString(),
      });
    }

    if (BigInt(feeCount) !== expectedCount) {
      driftEntities.push({
        id: channel.id,
        field: "taggingRecordsFeeSponsored",
        expected: expectedCount.toString(),
        actual: feeCount.toString(),
        drift: (BigInt(feeCount) - expectedCount).toString(),
      });
    }
  }

  const passed = driftEntities.length === 0;
  return {
    name: "Channel fee-sponsor aggregates match operation sums",
    family: "QUERY_2_CHANNEL_FEE_SPONSOR",
    passed,
    checked: totalChecked,
    driftEntities: driftEntities.length > 0 ? driftEntities : undefined,
    summary: passed
      ? `All ${totalChecked} channels reconcile`
      : `${driftEntities.length} drift(s) across ${totalChecked} channels`,
    durationMs: Date.now() - start,
    paginationStats: { pages, totalFetched: channels.length },
  };
}

/** QUERY 3: No orphaned corrections */
async function checkNoOrphanedCorrections(url: string): Promise<InvariantResult> {
  const start = Date.now();
  const driftEntities: DriftEntity[] = [];

  // Fetch all CORRECTED operations
  const { items: corrected, pages } = await paginateAll<{
    id: string;
    correctsOperationId: string | null;
  }>(
    url,
    (lastId) => `{
    taggingRecordOperations(
      first: ${PAGE_SIZE},
      where: { attributionSource: CORRECTED, id_gt: "${lastId}" },
      orderBy: id
    ) {
      id
      correctsOperationId
    }
  }`,
  );

  // Collect all referenced OBSERVED operation IDs
  const referencedIds = new Set<string>();
  for (const op of corrected) {
    if (!op.correctsOperationId) {
      driftEntities.push({
        id: op.id,
        field: "correctsOperationId",
        expected: "non-null",
        actual: "null",
        drift: "CORRECTED operation missing correctsOperationId",
      });
    } else {
      referencedIds.add(op.correctsOperationId);
    }
  }

  // Verify each referenced operation exists and is OBSERVED
  // Check in batches using where: { id_in: [...] }
  const idArray = Array.from(referencedIds);
  const BATCH_SIZE = 100;
  const existingIds = new Set<string>();

  for (let i = 0; i < idArray.length; i += BATCH_SIZE) {
    const batch = idArray.slice(i, i + BATCH_SIZE);
    const idList = batch.map((id) => `"${id}"`).join(", ");
    const data = (await gqlQuery(
      url,
      `{
      taggingRecordOperations(where: { id_in: [${idList}] }) {
        id
        attributionSource
      }
    }`,
    )) as { taggingRecordOperations: Array<{ id: string; attributionSource: string }> };

    for (const op of data.taggingRecordOperations) {
      existingIds.add(op.id);
      if (op.attributionSource !== "OBSERVED") {
        driftEntities.push({
          id: op.id,
          field: "attributionSource",
          expected: "OBSERVED",
          actual: op.attributionSource,
          drift: "Correction references a non-OBSERVED operation",
        });
      }
    }
  }

  // Find orphans — referenced IDs that don't exist
  for (const id of referencedIds) {
    if (!existingIds.has(id)) {
      driftEntities.push({
        id,
        field: "existence",
        expected: "exists",
        actual: "missing",
        drift: "Orphaned correction — referenced OBSERVED operation does not exist",
      });
    }
  }

  const passed = driftEntities.length === 0;
  return {
    name: "No orphaned corrections",
    family: "QUERY_3_ORPHANED_CORRECTIONS",
    passed,
    checked: corrected.length,
    driftEntities: driftEntities.length > 0 ? driftEntities : undefined,
    summary: passed
      ? `All ${corrected.length} corrections reference valid OBSERVED operations`
      : `${driftEntities.length} orphan(s) found in ${corrected.length} corrections`,
    durationMs: Date.now() - start,
    paginationStats: { pages, totalFetched: corrected.length },
  };
}

/** QUERY 4: Platform-level sponsor invariants */
async function checkPlatformSponsorInvariants(url: string): Promise<InvariantResult> {
  const start = Date.now();
  const driftEntities: DriftEntity[] = [];

  // Get platform entity
  const platformData = (await gqlQuery(
    url,
    `{
    platforms(first: 1) {
      id
      totalTaggingFeesSponsoredWei
      sponsorCount
    }
  }`,
  )) as { platforms: Array<{ id: string; totalTaggingFeesSponsoredWei: string; sponsorCount: string }> };

  if (platformData.platforms.length === 0) {
    return {
      name: "Platform-level sponsor invariants",
      family: "QUERY_4_PLATFORM_SPONSOR",
      passed: true,
      checked: 0,
      summary: "No platform entity found — skipping",
      durationMs: Date.now() - start,
    };
  }

  const platform = platformData.platforms[0];

  // Sum all authoritative operation fees
  const { items: allOps } = await paginateAll<{
    id: string;
    taggingFeeWei: string;
    attributionSource: string;
    correctsOperationId: string | null;
    feeSponsorUser: { id: string } | null;
  }>(
    url,
    (lastId) => `{
    taggingRecordOperations(
      first: ${PAGE_SIZE},
      where: { feeSponsorUser_not: null, id_gt: "${lastId}" },
      orderBy: id
    ) {
      id
      taggingFeeWei
      attributionSource
      correctsOperationId
      feeSponsorUser { id }
    }
  }`,
  );

  const supersededIds = new Set<string>();
  for (const op of allOps) {
    if (op.attributionSource === "CORRECTED" && op.correctsOperationId) {
      supersededIds.add(op.correctsOperationId);
    }
  }

  let totalFeeSum = BigInt(0);
  for (const op of allOps) {
    if (op.attributionSource === "OBSERVED" && supersededIds.has(op.id)) continue;
    totalFeeSum += BigInt(op.taggingFeeWei);
  }

  const expectedTotalFees = BigInt(platform.totalTaggingFeesSponsoredWei);
  if (totalFeeSum !== expectedTotalFees) {
    driftEntities.push({
      id: platform.id,
      field: "totalTaggingFeesSponsoredWei",
      expected: expectedTotalFees.toString(),
      actual: totalFeeSum.toString(),
      drift: (totalFeeSum - expectedTotalFees).toString(),
    });
  }

  // Count sponsor users
  const { items: sponsorUsers } = await paginateAll<{ id: string }>(
    url,
    (lastId) => `{
      users(first: ${PAGE_SIZE}, where: { isSponsor: true, id_gt: "${lastId}" }, orderBy: id) {
        id
      }
    }`,
  );

  const expectedSponsorCount = BigInt(platform.sponsorCount);
  if (BigInt(sponsorUsers.length) !== expectedSponsorCount) {
    driftEntities.push({
      id: platform.id,
      field: "sponsorCount",
      expected: expectedSponsorCount.toString(),
      actual: sponsorUsers.length.toString(),
      drift: (BigInt(sponsorUsers.length) - expectedSponsorCount).toString(),
    });
  }

  const passed = driftEntities.length === 0;
  return {
    name: "Platform-level sponsor invariants",
    family: "QUERY_4_PLATFORM_SPONSOR",
    passed,
    checked: 2,
    driftEntities: driftEntities.length > 0 ? driftEntities : undefined,
    summary: passed
      ? `Platform totals reconcile (fees: ${expectedTotalFees}, sponsors: ${expectedSponsorCount})`
      : `${driftEntities.length} platform-level drift(s)`,
    durationMs: Date.now() - start,
  };
}

/** QUERY 5: Non-operation sponsor counters reconcile */
async function checkNonOperationSponsorCounters(url: string): Promise<InvariantResult> {
  const start = Date.now();
  const driftEntities: DriftEntity[] = [];
  let totalChecked = 0;

  // 5a: tagCreationsSponsored — count Tags where creationGasPaidBy == user
  const { items: tagCreationSponsors, pages: tcPages } = await paginateAll<{
    id: string;
    tagCreationsSponsored: string;
  }>(
    url,
    (lastId) => `{
    users(first: ${PAGE_SIZE}, where: { tagCreationsSponsored_gt: "0", id_gt: "${lastId}" }, orderBy: id) {
      id
      tagCreationsSponsored
    }
  }`,
  );

  for (const user of tagCreationSponsors) {
    totalChecked++;
    const { items: tags } = await paginateAll<{ id: string }>(
      url,
      (lastId) => `{
        tags(first: ${PAGE_SIZE}, where: { creationGasPaidBy: "${user.id}", id_gt: "${lastId}" }, orderBy: id) {
          id
        }
      }`,
    );

    const expected = BigInt(user.tagCreationsSponsored);
    if (BigInt(tags.length) !== expected) {
      driftEntities.push({
        id: user.id,
        field: "tagCreationsSponsored",
        expected: expected.toString(),
        actual: tags.length.toString(),
        drift: (BigInt(tags.length) - expected).toString(),
      });
    }
  }

  // 5b: taggingRecordsGasSponsored — count authoritative operations by gasSponsorUser
  // Discover candidates from both sides: users with stored count > 0 AND
  // distinct gasSponsorUser addresses from operations (catches undercounts where
  // the stored counter is incorrectly 0 but operations exist).
  const { items: gasSponsors, pages: gsPages } = await paginateAll<{
    id: string;
    taggingRecordsGasSponsored: string;
  }>(
    url,
    (lastId) => `{
    users(first: ${PAGE_SIZE}, where: { taggingRecordsGasSponsored_gt: "0", id_gt: "${lastId}" }, orderBy: id) {
      id
      taggingRecordsGasSponsored
    }
  }`,
  );

  // Also discover gas sponsors from operations (catches undercount bugs)
  const { items: opsWithGasSponsor } = await paginateAll<{
    id: string;
    gasSponsorUser: { id: string };
  }>(
    url,
    (lastId) => `{
    taggingRecordOperations(
      first: ${PAGE_SIZE},
      where: { gasSponsorUser_not: null, id_gt: "${lastId}" },
      orderBy: id
    ) {
      id
      gasSponsorUser { id }
    }
  }`,
  );

  // Merge candidate sets — use a map keyed by user id
  const gasSponsorMap = new Map<string, string>();
  for (const user of gasSponsors) {
    gasSponsorMap.set(user.id, user.taggingRecordsGasSponsored);
  }
  const opsGasSponsorIds = new Set(opsWithGasSponsor.map((op) => op.gasSponsorUser.id));
  for (const id of opsGasSponsorIds) {
    if (!gasSponsorMap.has(id)) {
      gasSponsorMap.set(id, "0"); // stored count is 0 but operations exist
    }
  }

  for (const [userId, storedCount] of gasSponsorMap) {
    totalChecked++;
    const { items: operations } = await paginateAll<{
      id: string;
      attributionSource: string;
      correctsOperationId: string | null;
    }>(
      url,
      (lastId) => `{
      taggingRecordOperations(
        first: ${PAGE_SIZE},
        where: { gasSponsorUser: "${userId}", id_gt: "${lastId}" },
        orderBy: id
      ) {
        id
        attributionSource
        correctsOperationId
      }
    }`,
    );

    const supersededIds = new Set<string>();
    for (const op of operations) {
      if (op.attributionSource === "CORRECTED" && op.correctsOperationId) {
        supersededIds.add(op.correctsOperationId);
      }
    }

    let authoritativeCount = 0;
    for (const op of operations) {
      if (op.attributionSource === "OBSERVED" && supersededIds.has(op.id)) continue;
      authoritativeCount++;
    }

    const expected = BigInt(storedCount);
    if (BigInt(authoritativeCount) !== expected) {
      driftEntities.push({
        id: userId,
        field: "taggingRecordsGasSponsored",
        expected: expected.toString(),
        actual: authoritativeCount.toString(),
        drift: (BigInt(authoritativeCount) - expected).toString(),
      });
    }
  }

  const passed = driftEntities.length === 0;
  return {
    name: "Non-operation sponsor counters reconcile",
    family: "QUERY_5_NON_OP_SPONSOR_COUNTERS",
    passed,
    checked: totalChecked,
    driftEntities: driftEntities.length > 0 ? driftEntities : undefined,
    summary: passed
      ? `All ${totalChecked} non-operation sponsor counters reconcile`
      : `${driftEntities.length} drift(s) across ${totalChecked} users`,
    durationMs: Date.now() - start,
    paginationStats: {
      pages: tcPages + gsPages,
      totalFetched: tagCreationSponsors.length + gasSponsors.length,
    },
  };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const argv = minimist(process.argv.slice(2));
  const subgraphUrl = argv["subgraph-url"] || argv.u;

  if (!subgraphUrl) {
    console.error("Usage: verify-sponsor-backfill --subgraph-url <endpoint>");
    process.exit(1);
  }

  console.error("\n=== Sponsor Verification & Backfill Check ===");
  console.error(`Subgraph: ${subgraphUrl}`);
  console.error(`Started:  ${new Date().toISOString()}\n`);

  const overallStart = Date.now();
  const results: InvariantResult[] = [];

  const checks = [
    { label: "QUERY 1: User fee-sponsor aggregates", fn: checkUserFeeSponsorAggregates },
    { label: "QUERY 2: Channel fee-sponsor aggregates", fn: checkChannelFeeSponsorAggregates },
    { label: "QUERY 3: No orphaned corrections", fn: checkNoOrphanedCorrections },
    { label: "QUERY 4: Platform-level sponsor invariants", fn: checkPlatformSponsorInvariants },
    { label: "QUERY 5: Non-operation sponsor counters", fn: checkNonOperationSponsorCounters },
  ];

  for (const check of checks) {
    console.error(`Running ${check.label}...`);
    try {
      const result = await check.fn(subgraphUrl);
      results.push(result);
      const icon = result.passed ? "PASS" : "FAIL";
      console.error(`  [${icon}] ${result.summary} (${result.durationMs}ms)`);
      if (result.driftEntities) {
        for (const d of result.driftEntities.slice(0, 5)) {
          console.error(`    - ${d.id}.${d.field}: expected=${d.expected} actual=${d.actual} drift=${d.drift}`);
        }
        if (result.driftEntities.length > 5) {
          console.error(`    ... and ${result.driftEntities.length - 5} more`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`  [ERROR] ${msg}`);
      results.push({
        name: check.label,
        family: check.label,
        passed: false,
        checked: 0,
        summary: `Error: ${msg}`,
        durationMs: Date.now() - overallStart,
      });
    }
  }

  const totalDurationMs = Date.now() - overallStart;
  const allPassed = results.every((r) => r.passed);

  const report: VerificationReport = {
    subgraphUrl,
    timestamp: new Date().toISOString(),
    allPassed,
    results,
    totalDurationMs,
  };

  // Machine-readable JSON to stdout
  console.log(JSON.stringify(report, null, 2));

  // Operator-friendly summary to stderr
  console.error("\n=== Summary ===");
  console.error(`Total checks:  ${results.length}`);
  console.error(`Passed:        ${results.filter((r) => r.passed).length}`);
  console.error(`Failed:        ${results.filter((r) => !r.passed).length}`);
  console.error(`Duration:      ${totalDurationMs}ms`);
  console.error(`Result:        ${allPassed ? "ALL PASSED" : "DRIFT DETECTED"}\n`);

  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  console.error("Fatal error:", err);
  process.exit(1);
});
