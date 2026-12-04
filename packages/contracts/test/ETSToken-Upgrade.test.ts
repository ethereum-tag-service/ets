import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { encodeFunctionData, keccak256, numberToHex, toBytes, zeroAddress } from "viem";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";

const ZERO_SLOT = `0x${"0".repeat(64)}`;

const DEFAULT_REWARD_SLOTS = [
  { role: keccak256(toBytes("CREATOR")), bps: 2000 },
  { role: keccak256(toBytes("MINTER")), bps: 2000 },
  { role: keccak256(toBytes("CHANNEL")), bps: 2000 },
  { role: keccak256(toBytes("PROTOCOL")), bps: 4000 },
];

const SLOT_SCAN_START = 220n;
const SLOT_SCAN_END = 280n;

const clankerOffsets = {
  factory: 8n,
  hook: 9n,
  pairedToken: 10n,
  locker: 11n,
  mevModule: 12n,
};

// Convert BigInt slot to hex string for getStorageAt RPC calls
const toHexSlot = (slot: bigint): `0x${string}` => numberToHex(slot, { size: 32 });

const toSlotValue = (address: string) => `0x${address.toLowerCase().replace("0x", "").padStart(64, "0")}`;

async function findEtsSlot(publicClient: any, tokenAddress: `0x${string}`, etsAddress: `0x${string}`) {
  const expected = toSlotValue(etsAddress);
  for (let slot = SLOT_SCAN_START; slot <= SLOT_SCAN_END; slot++) {
    const value = await publicClient.getStorageAt({ address: tokenAddress, slot: toHexSlot(slot) });
    if (value.toLowerCase() === expected) return slot;
  }
  throw new Error("ETS slot not found in scan range");
}

describe("ETSToken UUPS upgrade regression", async () => {
  it("preserves tag state and zero-initializes new clanker storage", async () => {
    const { accounts, contracts, tagIds, tagStrings, publicClient, viem } = await loadETSCoreFixture();

    const tagBefore = await contracts.ETSToken.read.getTagById([tagIds.etsTagId1]);
    const totalTagsBefore = await contracts.ETSToken.read.totalTagsCreated();

    const upgradeImpl = await viem.deployContract("ETSTokenUpgrade", []);
    await contracts.ETSToken.write.upgradeTo([upgradeImpl.address], { account: accounts.ETSAdmin.account });

    const tagAfter = await contracts.ETSToken.read.getTagById([tagIds.etsTagId1]);

    assert.equal(tagAfter.tagId, tagBefore.tagId);
    assert.equal(tagAfter.originalInput, tagBefore.originalInput);
    assert.equal(tagAfter.displayVersion, tagBefore.displayVersion);
    assert.equal(tagAfter.machineName, tagBefore.machineName);
    assert.equal(tagAfter.creator.toLowerCase(), tagBefore.creator.toLowerCase());
    assert.equal(tagAfter.channel.toLowerCase(), tagBefore.channel.toLowerCase());
    assert.equal(tagAfter.coinAddress.toLowerCase(), tagBefore.coinAddress.toLowerCase());
    assert.equal(await contracts.ETSToken.read.getTagIdByString([tagStrings.tagstring1]), tagIds.etsTagId1);
    assert.equal(await contracts.ETSToken.read.totalTagsCreated(), totalTagsBefore);

    assert.equal(await contracts.ETSToken.read.clankerFactory(), zeroAddress);
    assert.equal(await contracts.ETSToken.read.clankerHook(), zeroAddress);
    assert.equal(await contracts.ETSToken.read.clankerPairedToken(), zeroAddress);
    assert.equal(await contracts.ETSToken.read.clankerLocker(), zeroAddress);
    assert.equal(await contracts.ETSToken.read.clankerMevModule(), zeroAddress);
    assert.equal(await contracts.ETSToken.read.getClankerDevBuyExtension(), zeroAddress);
    const rewardSlots = await contracts.ETSToken.read.getRewardSlots();
    assert.equal(rewardSlots.length, 0);

    const etsSlot = await findEtsSlot(publicClient, contracts.ETSToken.address, contracts.ETS.address);

    const factorySlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.factory),
    });
    const hookSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.hook),
    });
    const pairedTokenSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.pairedToken),
    });
    const lockerSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.locker),
    });
    const mevSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.mevModule),
    });

    assert.equal(factorySlot, ZERO_SLOT);
    assert.equal(hookSlot, ZERO_SLOT);
    assert.equal(pairedTokenSlot, ZERO_SLOT);
    assert.equal(lockerSlot, ZERO_SLOT);
    assert.equal(mevSlot, ZERO_SLOT);
  });

  it("upgradeToAndCall initializes config atomically and keeps legacy minting paths", async () => {
    const { accounts, contracts, tagIds, publicClient, viem } = await loadETSCoreFixture();

    const upgradeImpl = await viem.deployContract("ETSTokenUpgrade", []);
    const mockFactory = await viem.deployContract("MockClankerFactory", []);

    const buildConfig = (factory: `0x${string}`) => ({
      factory,
      hook: accounts.User1.account.address,
      pairedToken: contracts.WETH.address,
      locker: accounts.User2.account.address,
      mevModule: accounts.User3.account.address,
    });

    const validConfig = buildConfig(mockFactory.address);
    const invalidConfig = { ...validConfig, hook: zeroAddress };

    const encodeInit = (config: typeof validConfig, slots: typeof DEFAULT_REWARD_SLOTS) =>
      encodeFunctionData({
        abi: contracts.ETSToken.abi,
        functionName: "initializeV2ClankerConfig",
        args: [config, slots],
      });

    try {
      await contracts.ETSToken.write.upgradeToAndCall(
        [upgradeImpl.address, encodeInit(invalidConfig, DEFAULT_REWARD_SLOTS)],
        { account: accounts.ETSAdmin.account },
      );
      assert.fail("Should have reverted for invalid Clanker config");
    } catch (error: any) {
      assert.ok(error.message.includes("AddressCannotBeZero"));
    }

    assert.equal(await contracts.ETSToken.read.clankerFactory(), zeroAddress);

    await contracts.ETSToken.write.upgradeToAndCall(
      [upgradeImpl.address, encodeInit(validConfig, DEFAULT_REWARD_SLOTS)],
      { account: accounts.ETSAdmin.account },
    );

    const n = (s: string) => s.toLowerCase();
    assert.equal(n(await contracts.ETSToken.read.clankerFactory()), n(validConfig.factory));
    assert.equal(n(await contracts.ETSToken.read.clankerHook()), n(validConfig.hook));
    assert.equal(n(await contracts.ETSToken.read.clankerPairedToken()), n(validConfig.pairedToken));
    assert.equal(n(await contracts.ETSToken.read.clankerLocker()), n(validConfig.locker));
    assert.equal(n(await contracts.ETSToken.read.clankerMevModule()), n(validConfig.mevModule));

    const rewardSlots = await contracts.ETSToken.read.getRewardSlots();
    assert.equal(rewardSlots.length, 4);

    const etsSlot = await findEtsSlot(publicClient, contracts.ETSToken.address, contracts.ETS.address);

    const factorySlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.factory),
    });
    const hookSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.hook),
    });
    const pairedTokenSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.pairedToken),
    });
    const lockerSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.locker),
    });
    const mevSlot = await publicClient.getStorageAt({
      address: contracts.ETSToken.address,
      slot: toHexSlot(etsSlot + clankerOffsets.mevModule),
    });

    assert.equal(factorySlot, toSlotValue(validConfig.factory));
    assert.equal(hookSlot, toSlotValue(validConfig.hook));
    assert.equal(pairedTokenSlot, toSlotValue(validConfig.pairedToken));
    assert.equal(lockerSlot, toSlotValue(validConfig.locker));
    // mevModule is now a full slot (no packed BPS)
    assert.equal(mevSlot, toSlotValue(validConfig.mevModule));

    const devBuyExtension = accounts.User4.account.address;
    await contracts.ETSToken.write.setClankerDevBuyExtension([devBuyExtension], {
      account: accounts.ETSAdmin.account,
    });
    assert.equal(
      (await contracts.ETSToken.read.getClankerDevBuyExtension()).toLowerCase(),
      devBuyExtension.toLowerCase(),
    );

    const upgradeImpl2 = await viem.deployContract("ETSTokenUpgrade", []);
    await contracts.ETSToken.write.upgradeTo([upgradeImpl2.address], { account: accounts.ETSAdmin.account });
    assert.equal(
      (await contracts.ETSToken.read.getClankerDevBuyExtension()).toLowerCase(),
      devBuyExtension.toLowerCase(),
    );

    try {
      await contracts.ETSToken.write.initializeV2ClankerConfig([validConfig, DEFAULT_REWARD_SLOTS], {
        account: accounts.ETSAdmin.account,
      });
      assert.fail("Should have reverted on second initializeV2ClankerConfig call");
    } catch (error: any) {
      const msg = error?.message ?? String(error);
      assert.ok(
        msg.includes("already initialized") || msg.includes("revert"),
        `Expected revert on second initializeV2ClankerConfig call, got: ${msg.slice(0, 200)}`,
      );
    }

    const tagIdToMint = tagIds.etsTagId2;
    await contracts.ETSChannel.write.mintTagCoin([tagIdToMint], { account: accounts.User4.account });

    const mintedCoin = await contracts.ETSToken.read.getTagCoinAddress([tagIdToMint]);
    assert.notEqual(mintedCoin, zeroAddress);

    const mintedTag = await contracts.ETSToken.read.getTagByCoinAddress([mintedCoin]);
    assert.equal(mintedTag.tagId, tagIdToMint);

    const legacyTagId = tagIds.etsTagId3;
    const fallbackLegacyAddress = accounts.User2.account.address;
    const legacyCoinAddress =
      mintedCoin.toLowerCase() === fallbackLegacyAddress.toLowerCase()
        ? accounts.User3.account.address
        : fallbackLegacyAddress;

    await contracts.ETSToken.write.setTagCoinAddress([legacyTagId, legacyCoinAddress], {
      account: accounts.ETSAdmin.account,
    });

    const legacyTag = await contracts.ETSToken.read.getTagById([legacyTagId]);
    assert.equal(legacyTag.coinAddress.toLowerCase(), legacyCoinAddress.toLowerCase());
  });
});
