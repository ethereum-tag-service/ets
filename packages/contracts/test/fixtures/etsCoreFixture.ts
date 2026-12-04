import { loadIgnitionFixture } from "./ignitionFixture.js";

/**
 * Shared ETS Core fixture that provides common setup for all ETS core test files
 *
 * This fixture extends the basic ignition fixture with ETS-specific setup:
 * - Creates test tags via ETSChannel
 * - Sets up test targets
 * - Provides common test data and addresses
 */
export async function loadETSCoreFixture() {
  const base = await loadIgnitionFixture();

  // Common test constants
  const tagstring1 = "#Love";
  const tagstring2 = "#Hate";
  const tagstring3 = "#Fear";
  const tagstring4 = "#Incredible";

  // Get tagging fee
  const taggingFee = await base.contracts.ETS.read.taggingFee();
  // Per-input fee for a non-empty target-data envelope (every action).
  const targetDataFee = await base.contracts.ETS.read.targetDataFee();

  // Create tags via ETSChannel. User4 is the tag creator.
  await base.contracts.ETSChannel.write.getOrCreateTagIds([[tagstring1]], { account: base.accounts.User4.account });
  const etsTagId1 = await base.contracts.ETSToken.read.getTagIdByString([tagstring1]);

  await base.contracts.ETSChannel.write.getOrCreateTagIds([[tagstring2, tagstring3]], {
    account: base.accounts.User4.account,
  });
  const etsTagId2 = await base.contracts.ETSToken.read.getTagIdByString([tagstring2]);
  const etsTagId3 = await base.contracts.ETSToken.read.getTagIdByString([tagstring3]);

  // Create another tag.
  await base.contracts.ETSChannel.write.getOrCreateTagIds([[tagstring4]], { account: base.accounts.User4.account });
  const userTagId1 = await base.contracts.ETSToken.read.getTagIdByString([tagstring4]);

  // Add a target to ETS.
  const targetURI = "https://google.com";
  await base.contracts.ETSTarget.write.getOrCreateTargetId([targetURI], { account: base.accounts.User2.account });
  const targetId = await base.contracts.ETSTarget.read.computeTargetId([targetURI]);

  return {
    ...base,
    // Common test data
    tagStrings: {
      tagstring1,
      tagstring2,
      tagstring3,
      tagstring4,
    },
    tagIds: {
      etsTagId1,
      etsTagId2,
      etsTagId3,
      userTagId1,
    },
    testTarget: {
      targetURI,
      targetId,
    },
    taggingFee,
    targetDataFee,
  };
}

export type ETSCoreFixture = Awaited<ReturnType<typeof loadETSCoreFixture>>;
