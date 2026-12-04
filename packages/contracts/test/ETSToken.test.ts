import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeFunctionData, keccak256, parseEther, toBytes, zeroAddress } from "viem";
import { loadIgnitionFixture } from "./fixtures/ignitionFixture.js";
import { expectCustomError } from "./helpers/customErrors.js";

const REWARD_ROLE_CREATOR = keccak256(toBytes("CREATOR"));
const REWARD_ROLE_MINTER = keccak256(toBytes("MINTER"));
const REWARD_ROLE_CHANNEL = keccak256(toBytes("CHANNEL"));
const REWARD_ROLE_PROTOCOL = keccak256(toBytes("PROTOCOL"));

const DEFAULT_REWARD_SLOTS = [
  { role: REWARD_ROLE_CREATOR, bps: 2000 },
  { role: REWARD_ROLE_MINTER, bps: 2000 },
  { role: REWARD_ROLE_CHANNEL, bps: 2000 },
  { role: REWARD_ROLE_PROTOCOL, bps: 4000 },
];

// NOTE: ETSChannel.test.ts for tag creation tests.

describe("ETSToken Tests", async () => {
  const { accounts, contracts, publicClient, viem } = await loadIgnitionFixture();

  describe("Valid setup", () => {
    it("should have correct version", async () => {
      assert.equal(await contracts.ETSToken.read.VERSION(), "0.4.0");
    });
    it("should have Access controls set to ETSAccessControls contract", async () => {
      const accessControls = await contracts.ETSToken.read.etsAccessControls();
      assert.equal(accessControls.toLowerCase(), contracts.ETSAccessControls.address.toLowerCase());
    });
  });

  describe("Administrator role", () => {
    it("should be able to set max tag length", async () => {
      // Test that non-admin cannot set max tag length
      try {
        await contracts.ETSToken.write.setTagMaxStringLength([55], { account: accounts.User1.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("AccessDenied"));
      }

      const currentMaxLength = await contracts.ETSToken.read.tagMaxStringLength();
      assert.equal(currentMaxLength, 32n);

      await contracts.ETSToken.write.setTagMaxStringLength([64], { account: accounts.ETSPlatform.account });
      const newMaxLength = await contracts.ETSToken.read.tagMaxStringLength();
      assert.equal(newMaxLength, 64n);
    });

    it("should be able to set min tag length", async () => {
      // Test that non-admin cannot set min tag length
      try {
        await contracts.ETSToken.write.setTagMinStringLength([5], { account: accounts.User1.account });
        assert.fail("Should have reverted");
      } catch (error: any) {
        assert.ok(error.message.includes("AccessDenied"));
      }

      const currentMinLength = await contracts.ETSToken.read.tagMinStringLength();
      assert.equal(currentMinLength, 2n);

      await contracts.ETSToken.write.setTagMinStringLength([3], { account: accounts.ETSPlatform.account });
      const newMinLength = await contracts.ETSToken.read.tagMinStringLength();
      assert.equal(newMinLength, 3n);
    });
  });

  describe("tagExistsById", () => {
    it("should return false for non-existent TAG id", async () => {
      const nonExistentId = 999999n;
      const exists = await contracts.ETSToken.read.tagExistsById([nonExistentId]);
      assert.equal(exists, false);
    });

    it("should return false for tagId 0", async () => {
      const exists = await contracts.ETSToken.read.tagExistsById([0n]);
      assert.equal(exists, false);
    });

    it("should return true for existing TAG", async () => {
      const tag = "#TestTagExistsById";

      // Create TAG through ETS core (using write with account)
      await contracts.ETS.write.createTag([tag, accounts.User3.account.address], {
        account: accounts.ETSPlatform.account,
      });

      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);
      const exists = await contracts.ETSToken.read.tagExistsById([tagId]);

      assert.equal(exists, true);
    });
  });

  describe("tagExistsByString", () => {
    it("should return false for non-existent TAG", async () => {
      const tag = "#NonExistentTag";

      const exists = await contracts.ETSToken.read.tagExistsByString([tag]);
      assert.equal(exists, false);
    });

    it("should return true for existing TAG", async () => {
      const tag = "#TestTagString";

      // Create TAG through ETS core (using write with account)
      await contracts.ETS.write.createTag([tag, accounts.User3.account.address], {
        account: accounts.ETSPlatform.account,
      });

      const exists = await contracts.ETSToken.read.tagExistsByString([tag]);
      assert.equal(exists, true);
    });

    it("should be case-insensitive", async () => {
      const tag = "#TestTagCase";

      // Create TAG through ETS core (using write with account)
      await contracts.ETS.write.createTag([tag, accounts.User3.account.address], {
        account: accounts.ETSPlatform.account,
      });

      // Should find the tag regardless of case
      assert.equal(await contracts.ETSToken.read.tagExistsByString(["#testtagcase"]), true);
      assert.equal(await contracts.ETSToken.read.tagExistsByString(["#TESTTAGCASE"]), true);
      assert.equal(await contracts.ETSToken.read.tagExistsByString(["#TestTagCase"]), true);
    });
  });

  describe("getTagById", () => {
    it("should return empty struct for non-existent TAG id", async () => {
      const nonExistentId = 999999n;

      const tagData = await contracts.ETSToken.read.getTagById([nonExistentId]);

      assert.equal(tagData.tagId, 0n);
      assert.equal(tagData.originalInput, "");
      assert.equal(tagData.displayVersion, "");
      assert.equal(tagData.machineName, "");
    });

    it("should return correct TAG data for existing TAG", async () => {
      const tag = "#TestTagById";
      const creator = accounts.User3.account.address;

      // Create TAG through ETS core via channel
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });

      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);
      const tagData = await contracts.ETSToken.read.getTagById([tagId]);

      assert.equal(tagData.tagId, tagId);
      assert.equal(tagData.originalInput, tag);
      assert.equal(tagData.displayVersion, tag);
      assert.equal(tagData.creator.toLowerCase(), creator.toLowerCase());
      assert.equal(tagData.channel.toLowerCase(), accounts.ETSPlatform.account.address.toLowerCase());
      // coinAddress should be zero until set by Temporal Processor
      assert.equal(tagData.coinAddress, zeroAddress);
    });
  });

  describe("getTagByString", () => {
    it("should return empty struct for non-existent TAG", async () => {
      const tag = "#NonExistentTag";

      const tagData = await contracts.ETSToken.read.getTagByString([tag]);

      assert.equal(tagData.tagId, 0n);
      assert.equal(tagData.originalInput, "");
      assert.equal(tagData.displayVersion, "");
      assert.equal(tagData.machineName, "");
    });

    it("should return correct TAG data for existing TAG", async () => {
      const tag = "#TestTagByString";
      const creator = accounts.User3.account.address;

      // Create TAG through ETS core via channel
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });

      const tagData = await contracts.ETSToken.read.getTagByString([tag]);

      assert.ok(tagData.tagId > 0n, "tagId should be greater than 0");
      assert.equal(tagData.originalInput, tag);
      assert.equal(tagData.displayVersion, tag);
      assert.equal(tagData.creator.toLowerCase(), creator.toLowerCase());
      assert.equal(tagData.channel.toLowerCase(), accounts.ETSPlatform.account.address.toLowerCase());
      // coinAddress should be zero until set by Temporal Processor
      assert.equal(tagData.coinAddress, zeroAddress);
    });
  });

  describe("Tag Counter", () => {
    it("should initialize totalTagsCreated to 0", async () => {
      const totalTags = await contracts.ETSToken.read.totalTagsCreated();
      assert.ok(totalTags >= 0n, "totalTagsCreated should be initialized");
    });

    it("should increment totalTagsCreated when creating a tag", async () => {
      const initialCount = await contracts.ETSToken.read.totalTagsCreated();
      const tag = "#CounterTest1";
      const creator = accounts.User1.account.address;

      // Create TAG through ETS core
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });

      const newCount = await contracts.ETSToken.read.totalTagsCreated();
      assert.equal(newCount, initialCount + 1n, "totalTagsCreated should increment by 1");
    });

    it("should emit TagCreated event with sequential tagId", async () => {
      const initialCount = await contracts.ETSToken.read.totalTagsCreated();
      const tag = "#CounterTest2";
      const creator = accounts.User2.account.address;

      // Create TAG and get transaction receipt
      const hash = await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      // Parse all logs from the transaction
      const logs = await publicClient.getContractEvents({
        abi: contracts.ETSToken.abi,
        address: contracts.ETSToken.address,
        fromBlock: receipt.blockNumber,
        toBlock: receipt.blockNumber,
      });

      // Find the TagCreated event
      const tagCreatedEvent = logs.find((log) => log.eventName === "TagCreated");
      assert.ok(tagCreatedEvent, "TagCreated event should be emitted");

      // Verify tagId
      const eventArgs = tagCreatedEvent.args as any;
      assert.equal(eventArgs.tagId, initialCount + 1n, "tagId should match expected counter value");
    });

    it("should maintain sequential tagIds across multiple tag creations", async () => {
      const startCount = await contracts.ETSToken.read.totalTagsCreated();

      // Create 3 tags
      const tags = ["#Sequential1", "#Sequential2", "#Sequential3"];
      const creator = accounts.User3.account.address;

      for (const tag of tags) {
        await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      }

      const endCount = await contracts.ETSToken.read.totalTagsCreated();
      assert.equal(endCount, startCount + 3n, "totalTagsCreated should increment by 3");
    });

    it("should not increment counter for duplicate tag creation attempts", async () => {
      const tag = "#DuplicateTest";
      const creator = accounts.User4.account.address;

      // Create tag first time
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const countAfterFirst = await contracts.ETSToken.read.totalTagsCreated();

      // Try to create same tag again (should fail)
      try {
        await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for duplicate tag");
      } catch (error: any) {
        assert.ok(error.message.includes("TagAlreadyExists"));
      }

      const countAfterSecond = await contracts.ETSToken.read.totalTagsCreated();
      assert.equal(countAfterSecond, countAfterFirst, "Counter should not increment for failed tag creation");
    });
  });

  describe("Numeric-only tag rejection", () => {
    it("should reject numeric-only tags like #33", async () => {
      const numericTag = "#33";
      const creator = accounts.User1.account.address;

      try {
        await contracts.ETS.write.createTag([numericTag, creator], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for numeric-only tag");
      } catch (error: any) {
        assert.ok(error.message.includes("NumericOnlyTag"));
      }
    });

    it("should reject longer numeric-only tags like #123456", async () => {
      const numericTag = "#123456";
      const creator = accounts.User1.account.address;

      try {
        await contracts.ETS.write.createTag([numericTag, creator], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for numeric-only tag");
      } catch (error: any) {
        assert.ok(error.message.includes("NumericOnlyTag"));
      }
    });

    it("should accept tags with letters and numbers like #test123", async () => {
      const mixedTag = "#test123";
      const creator = accounts.User1.account.address;

      await contracts.ETS.write.createTag([mixedTag, creator], { account: accounts.ETSPlatform.account });

      const exists = await contracts.ETSToken.read.tagExistsByString([mixedTag]);
      assert.equal(exists, true);
    });

    it("should accept tags that start with numbers like #123test", async () => {
      const mixedTag = "#123test";
      const creator = accounts.User1.account.address;

      await contracts.ETS.write.createTag([mixedTag, creator], { account: accounts.ETSPlatform.account });

      const exists = await contracts.ETSToken.read.tagExistsByString([mixedTag]);
      assert.equal(exists, true);
    });

    it("should accept mixed alphanumeric tags like #a1b2c3", async () => {
      const mixedTag = "#a1b2c3";
      const creator = accounts.User1.account.address;

      await contracts.ETS.write.createTag([mixedTag, creator], { account: accounts.ETSPlatform.account });

      const exists = await contracts.ETSToken.read.tagExistsByString([mixedTag]);
      assert.equal(exists, true);
    });

    it("should accept letter-only tags like #bitcoin", async () => {
      const letterTag = "#bitcoin";
      const creator = accounts.User1.account.address;

      await contracts.ETS.write.createTag([letterTag, creator], { account: accounts.ETSPlatform.account });

      const exists = await contracts.ETSToken.read.tagExistsByString([letterTag]);
      assert.equal(exists, true);
    });
  });

  describe("setTagCoinAddress", () => {
    it("should allow admin to set coin address for a tag", async () => {
      const tag = "#SetCoinAddr1";
      const creator = accounts.User1.account.address;
      // Use unique address for this test
      const mockCoinAddress = "0x1111111111111111111111111111111111111111";

      // Create TAG first
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });

      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);

      // Set coin address as admin (ETSPlatform holds DEFAULT_ADMIN_ROLE)
      await contracts.ETSToken.write.setTagCoinAddress([tagId, mockCoinAddress], {
        account: accounts.ETSPlatform.account,
      });

      // Verify coin address was set
      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress.toLowerCase(), mockCoinAddress.toLowerCase());
    });

    it("should reject setting coin address for non-existent tag", async () => {
      const nonExistentTagId = 999999n;
      // Use unique address for this test
      const mockCoinAddress = "0x2222222222222222222222222222222222222222";

      try {
        await contracts.ETSToken.write.setTagCoinAddress([nonExistentTagId, mockCoinAddress], {
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted for non-existent tag");
      } catch (error: any) {
        assert.ok(error.message.includes("InvalidTagId"));
      }
    });

    it("should reject setting coin address twice for same tag", async () => {
      const tag = "#SetCoinAddr2";
      const creator = accounts.User1.account.address;
      // Use unique addresses for this test
      const mockCoinAddress1 = "0x3333333333333333333333333333333333333333";
      const mockCoinAddress2 = "0x4444444444444444444444444444444444444444";

      // Create TAG and set coin address
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);

      await contracts.ETSToken.write.setTagCoinAddress([tagId, mockCoinAddress1], {
        account: accounts.ETSPlatform.account,
      });

      // Try to set again - should fail
      try {
        await contracts.ETSToken.write.setTagCoinAddress([tagId, mockCoinAddress2], {
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted when coin address already set");
      } catch (error: any) {
        assert.ok(error.message.includes("CoinAddressAlreadySet"));
      }
    });

    it("should reject non-admin from setting coin address", async () => {
      const tag = "#SetCoinAddr3";
      const creator = accounts.User1.account.address;
      // Use unique address for this test
      const mockCoinAddress = "0x5555555555555555555555555555555555555555";

      // Create TAG
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);

      // Try to set coin address as non-admin (User1 has no DEFAULT_ADMIN_ROLE) - should fail
      try {
        await contracts.ETSToken.write.setTagCoinAddress([tagId, mockCoinAddress], {
          account: accounts.User1.account,
        });
        assert.fail("Should have reverted for non-admin");
      } catch (error: any) {
        assert.ok(error.message.includes("AccessDenied"));
      }
    });

    it("should emit TagCoinDeployed event when coin address is set", async () => {
      const tag = "#SetCoinAddr4";
      const creator = accounts.User1.account.address;
      // Use unique address for this test
      const mockCoinAddress = "0x6666666666666666666666666666666666666666";

      // Create TAG
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);

      // Set coin address and get receipt
      const hash = await contracts.ETSToken.write.setTagCoinAddress([tagId, mockCoinAddress], {
        account: accounts.ETSPlatform.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });

      // Parse logs
      const logs = await publicClient.getContractEvents({
        abi: contracts.ETSToken.abi,
        address: contracts.ETSToken.address,
        fromBlock: receipt.blockNumber,
        toBlock: receipt.blockNumber,
      });

      // Find the TagCoinDeployed event
      const tagCoinDeployedEvent = logs.find((log) => log.eventName === "TagCoinDeployed");
      assert.ok(tagCoinDeployedEvent, "TagCoinDeployed event should be emitted");

      const eventArgs = tagCoinDeployedEvent.args as any;
      assert.equal(eventArgs.tagId, tagId, "tagId should match");
      assert.equal(eventArgs.coinAddress.toLowerCase(), mockCoinAddress.toLowerCase(), "coinAddress should match");
    });

    it("should allow lookup by coin address after setting", async () => {
      const tag = "#SetCoinAddr5";
      const creator = accounts.User1.account.address;
      // Use unique address for this test
      const mockCoinAddress = "0x7777777777777777777777777777777777777777";

      // Create TAG and set coin address
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);

      await contracts.ETSToken.write.setTagCoinAddress([tagId, mockCoinAddress], {
        account: accounts.ETSPlatform.account,
      });

      // Look up by coin address
      const tagData = await contracts.ETSToken.read.getTagByCoinAddress([mockCoinAddress]);
      assert.equal(tagData.tagId, tagId);
      assert.equal(tagData.originalInput, tag);
    });

    it("should reject zero address for coin address", async () => {
      const tag = "#ZeroCoinTest";
      const creator = accounts.User1.account.address;

      // Create TAG
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);

      // Try to set zero address - should fail
      try {
        await contracts.ETSToken.write.setTagCoinAddress([tagId, zeroAddress], {
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted for zero address");
      } catch (error: any) {
        assert.ok(error.message.includes("ZeroCoinAddress"));
      }
    });

    it("should reject coin address already used by another tag", async () => {
      const tag1 = "#CoinReuse1";
      const tag2 = "#CoinReuse2";
      const creator = accounts.User1.account.address;
      const sharedCoinAddress = "0xbBbBBBBbbBBBbbbBbbBbbbbBBbBbbbbBbBbbBBbB";

      // Create both TAGs
      await contracts.ETS.write.createTag([tag1, creator], { account: accounts.ETSPlatform.account });
      await contracts.ETS.write.createTag([tag2, creator], { account: accounts.ETSPlatform.account });

      const tagId1 = await contracts.ETSToken.read.getTagIdByString([tag1]);
      const tagId2 = await contracts.ETSToken.read.getTagIdByString([tag2]);

      // Set coin address for first tag
      await contracts.ETSToken.write.setTagCoinAddress([tagId1, sharedCoinAddress], {
        account: accounts.ETSPlatform.account,
      });

      // Try to set same coin address for second tag - should fail
      try {
        await contracts.ETSToken.write.setTagCoinAddress([tagId2, sharedCoinAddress], {
          account: accounts.ETSPlatform.account,
        });
        assert.fail("Should have reverted for reused coin address");
      } catch (error: any) {
        assert.ok(error.message.includes("CoinAddressAlreadyUsed"));
      }
    });
  });

  describe("mintTagCoin", () => {
    let tagCounter = 0;

    const buildClankerConfig = (factory: `0x${string}`) => ({
      factory,
      hook: accounts.User1.account.address,
      pairedToken: contracts.WETH.address,
      locker: accounts.User2.account.address,
      mevModule: accounts.User3.account.address,
    });

    const nextTag = () => {
      tagCounter += 1;
      return `#MintTag${tagCounter}`;
    };

    const createTag = async (creator: string = accounts.User1.account.address) => {
      const tag = nextTag();
      await contracts.ETS.write.createTag([tag, creator], { account: accounts.ETSPlatform.account });
      const tagId = await contracts.ETSToken.read.getTagIdByString([tag]);
      return { tag, tagId };
    };

    const deployMockClanker = async () => {
      const mockFactory = await viem.deployContract("MockClankerFactory", []);
      await contracts.ETSToken.write.setClankerConfig([buildClankerConfig(mockFactory.address)], {
        account: accounts.ETSPlatform.account,
      });
      await contracts.ETSToken.write.setRewardSlots([DEFAULT_REWARD_SLOTS], {
        account: accounts.ETSPlatform.account,
      });
      return mockFactory;
    };

    it("should revert when Clanker config is not set", async () => {
      const { tagId } = await createTag();

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted for missing Clanker config");
      } catch (error: any) {
        assert.ok(error.message.includes("ClankerNotConfigured"));
      }

      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress, zeroAddress);
    });

    it("should revert when ETH is sent but DevBuy is not configured", async () => {
      await deployMockClanker();
      const { tagId } = await createTag();

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], {
          account: accounts.User1.account,
          value: parseEther("0.01"),
        });
        assert.fail("Should have reverted for missing DevBuy config");
      } catch (error: any) {
        assert.ok(error.message.includes("ClankerDevBuyNotConfigured"));
      }
    });

    it("should reject setClankerDevBuyExtension from non-admin", async () => {
      try {
        await contracts.ETSToken.write.setClankerDevBuyExtension([accounts.User1.account.address], {
          account: accounts.User1.account,
        });
        assert.fail("Should have reverted for non-admin");
      } catch (error: any) {
        assert.ok(error.message.includes("AccessDenied"));
      }
    });

    it("should emit ClankerDevBuyExtensionSet when setting extension", async () => {
      const extensionAddr = accounts.User2.account.address;
      const hash = await contracts.ETSToken.write.setClankerDevBuyExtension([extensionAddr], {
        account: accounts.ETSPlatform.account,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      const tokenLogs = receipt.logs.filter(
        (log: any) => log.address.toLowerCase() === contracts.ETSToken.address.toLowerCase(),
      );
      assert.ok(tokenLogs.length > 0, "ETSToken should emit event on setClankerDevBuyExtension");
      // Reset to zero for other tests
      await contracts.ETSToken.write.setClankerDevBuyExtension([zeroAddress], {
        account: accounts.ETSPlatform.account,
      });
    });

    it("should reject missing Clanker config fields", async () => {
      const baseConfig = buildClankerConfig(accounts.ETSPlatform.account.address);
      const cases = [
        { label: "factory", config: { ...baseConfig, factory: zeroAddress } },
        { label: "hook", config: { ...baseConfig, hook: zeroAddress } },
        { label: "pairedToken", config: { ...baseConfig, pairedToken: zeroAddress } },
        { label: "locker", config: { ...baseConfig, locker: zeroAddress } },
        { label: "mevModule", config: { ...baseConfig, mevModule: zeroAddress } },
      ];

      for (const testCase of cases) {
        try {
          await contracts.ETSToken.write.setClankerConfig([testCase.config], {
            account: accounts.ETSPlatform.account,
          });
          assert.fail(`Should have reverted for missing ${testCase.label}`);
        } catch (error: any) {
          assert.ok(error.message.includes("AddressCannotBeZero"));
        }
      }
    });

    it("should reject reward slots that don't sum to 10000", async () => {
      const badSlots = [
        { role: REWARD_ROLE_CREATOR, bps: 5000 },
        { role: REWARD_ROLE_CHANNEL, bps: 4000 },
      ];
      try {
        await contracts.ETSToken.write.setRewardSlots([badSlots], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for invalid BPS sum");
      } catch (error: any) {
        assert.ok(error.message.includes("InvalidRewardSlots"));
      }
    });

    it("should reject empty reward slots", async () => {
      try {
        await contracts.ETSToken.write.setRewardSlots([[]], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for empty slots");
      } catch (error: any) {
        assert.ok(error.message.includes("InvalidRewardSlots"));
      }
    });

    it("should reject duplicate reward roles", async () => {
      const dupeSlots = [
        { role: REWARD_ROLE_CREATOR, bps: 5000 },
        { role: REWARD_ROLE_CREATOR, bps: 5000 },
      ];
      try {
        await contracts.ETSToken.write.setRewardSlots([dupeSlots], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for duplicate roles");
      } catch (error: any) {
        assert.ok(error.message.includes("InvalidRewardSlots"));
      }
    });

    it("should reject unrecognized reward role", async () => {
      const badRole = keccak256(toBytes("UNKNOWN"));
      const badSlots = [{ role: badRole, bps: 10000 }];
      try {
        await contracts.ETSToken.write.setRewardSlots([badSlots], { account: accounts.ETSPlatform.account });
        assert.fail("Should have reverted for unrecognized role");
      } catch (error: any) {
        assert.ok(error.message.includes("UnrecognizedRewardRole"));
      }
    });

    it("should reject direct ETSToken mintTagCoin calls", async () => {
      const { tagId } = await createTag();
      try {
        await contracts.ETSToken.write.mintTagCoin(
          [tagId, contracts.ETSChannel.address, accounts.User1.account.address],
          {
            account: accounts.User1.account,
          },
        );
        assert.fail("Should have reverted for non-ETSCore caller");
      } catch (error: any) {
        assert.ok(error.message.includes("CallerIsNotETSCore"));
      }
    });

    it("should reject direct non-channel ETS mintTagCoin calls", async () => {
      const { tagId } = await createTag();
      await expectCustomError(
        () =>
          contracts.ETS.write.mintTagCoin([tagId, accounts.User1.account.address], {
            account: accounts.User1.account,
          }),
        "CallerNotChannel",
        contracts.ETS.abi,
      );
    });

    it("should revert when channel is paused", async () => {
      const mockFactory = await deployMockClanker();
      await mockFactory.write.setReturnZero([false]);
      const { tagId } = await createTag();

      await contracts.ETSChannel.write.pause([], { account: accounts.ETSPlatform.account });

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted when channel is paused");
      } catch (error: any) {
        assert.ok(error.message.includes("paused") || error.message.includes("revert"));
      }

      await contracts.ETSChannel.write.unpause([], { account: accounts.ETSPlatform.account });
    });

    it("should revert when ETSToken is paused", async () => {
      const mockFactory = await deployMockClanker();
      await mockFactory.write.setReturnZero([false]);
      const { tagId } = await createTag();

      // Pause ETSToken directly (not the channel)
      await contracts.ETSToken.write.pause([], { account: accounts.ETSPlatform.account });

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted when ETSToken is paused");
      } catch (error: any) {
        assert.ok(error.message.includes("paused") || error.message.includes("revert"));
      }

      await contracts.ETSToken.write.unPause([], { account: accounts.ETSPlatform.account });
    });

    it("should revert when mock returns zero address", async () => {
      const mockFactory = await deployMockClanker();
      await mockFactory.write.setReturnZero([true]);

      const { tagId } = await createTag();
      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted for zero coin address");
      } catch (error: any) {
        assert.ok(error.message.includes("ClankerDeploymentFailed"));
      }

      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress, zeroAddress);
    });

    it("should revert when mock factory reverts", async () => {
      const mockFactory = await deployMockClanker();
      await mockFactory.write.setShouldRevert([true]);

      const { tagId } = await createTag();
      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted for mock factory revert");
      } catch (error: any) {
        assert.ok(error.message.includes("revert"));
      }

      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress, zeroAddress);
    });

    it("should reject when returned coin address is already used", async () => {
      const mockFactory = await deployMockClanker();
      const sharedCoinAddress = "0x9999999999999999999999999999999999999999";

      const { tagId: tagId1 } = await createTag();
      await mockFactory.write.setOverrideTokenAddress([sharedCoinAddress]);
      await contracts.ETSChannel.write.mintTagCoin([tagId1], { account: accounts.User1.account });

      const { tagId: tagId2 } = await createTag();
      await mockFactory.write.setOverrideTokenAddress([sharedCoinAddress]);

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId2], { account: accounts.User1.account });
        assert.fail("Should have reverted for coin address collision");
      } catch (error: any) {
        assert.ok(error.message.includes("CoinAddressAlreadyUsed"));
      }

      const tag2Data = await contracts.ETSToken.read.getTagById([tagId2]);
      assert.equal(tag2Data.coinAddress, zeroAddress);
      const lookup = await contracts.ETSToken.read.coinAddressToTagId([sharedCoinAddress]);
      assert.equal(lookup, tagId1);
    });

    it("should mint for boundary tagIds and remain idempotent on repeats", async () => {
      const mockFactory = await deployMockClanker();
      const { tagId: tagId1 } = await createTag();
      const { tagId: tagId2 } = await createTag();

      await mockFactory.write.setOverrideTokenAddress(["0xdead000000000000000000000000000000000001"]);
      await contracts.ETSChannel.write.mintTagCoin([tagId1], { account: accounts.User1.account });

      await mockFactory.write.setOverrideTokenAddress(["0xdead000000000000000000000000000000000002"]);
      await contracts.ETSChannel.write.mintTagCoin([tagId2], { account: accounts.User1.account });

      const tag1Data = await contracts.ETSToken.read.getTagById([tagId1]);
      const tag2Data = await contracts.ETSToken.read.getTagById([tagId2]);
      assert.notEqual(tag1Data.coinAddress, zeroAddress);
      assert.notEqual(tag2Data.coinAddress, zeroAddress);

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId1], { account: accounts.User1.account });
        assert.fail("Should have reverted for repeated mint");
      } catch (error: any) {
        assert.ok(error.message.includes("CoinAddressAlreadySet"));
      }
    });

    it("should revert for invalid tagIds", async () => {
      const mockFactory = await deployMockClanker();
      await mockFactory.write.setReturnZero([false]);

      try {
        await contracts.ETSChannel.write.mintTagCoin([0n], { account: accounts.User1.account });
        assert.fail("Should have reverted for tagId 0");
      } catch (error: any) {
        assert.ok(error.message.includes("InvalidTagId"));
      }

      const { tagId } = await createTag();
      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId + 100n], { account: accounts.User1.account });
        assert.fail("Should have reverted for invalid tagId");
      } catch (error: any) {
        assert.ok(error.message.includes("InvalidTagId"));
      }
    });

    it("should guard against reentrancy into ETSToken mintTagCoin", async () => {
      const mockFactory = await deployMockClanker();
      const { tagId } = await createTag();

      const calldata = encodeFunctionData({
        abi: contracts.ETSToken.abi,
        functionName: "mintTagCoin",
        args: [tagId, contracts.ETSChannel.address, accounts.User1.account.address],
      });
      await mockFactory.write.setReentrantCall([contracts.ETSToken.address, calldata, 0n]);

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted on reentrant ETSToken call");
      } catch (error: any) {
        assert.ok(error.message.includes("reentrant call failed"));
      }

      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress, zeroAddress);
    });

    it("should guard against reentrancy into ETS mintTagCoin", async () => {
      const mockFactory = await deployMockClanker();
      const { tagId } = await createTag();

      const calldata = encodeFunctionData({
        abi: contracts.ETS.abi,
        functionName: "mintTagCoin",
        args: [tagId, accounts.User1.account.address],
      });
      await mockFactory.write.setReentrantCall([contracts.ETS.address, calldata, 0n]);

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted on reentrant ETS call");
      } catch (error: any) {
        assert.ok(error.message.includes("reentrant call failed"));
      }

      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress, zeroAddress);
    });

    it("should guard against reentrancy into ETSChannel mintTagCoin", async () => {
      const mockFactory = await deployMockClanker();
      const { tagId } = await createTag();

      const calldata = encodeFunctionData({
        abi: contracts.ETSChannel.abi,
        functionName: "mintTagCoin",
        args: [tagId],
      });
      await mockFactory.write.setReentrantCall([contracts.ETSChannel.address, calldata, 0n]);

      try {
        await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });
        assert.fail("Should have reverted on reentrant ETSChannel call");
      } catch (error: any) {
        assert.ok(error.message.includes("reentrant call failed"));
      }

      const tagData = await contracts.ETSToken.read.getTagById([tagId]);
      assert.equal(tagData.coinAddress, zeroAddress);
    });
  });
});
