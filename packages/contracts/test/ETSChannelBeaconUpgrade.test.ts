import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { hashExtendedTagExecutionPayload } from "@ethereum-tag-service/channel-api-types";
import { type Hex, bytesToHex, keccak256, pad, stringToBytes, toBytes, toHex, zeroAddress } from "viem";
import ETSChannelProfileUpgradeModule from "../ignition/modules/ETSChannelProfileUpgrade.js";
import { loadETSCoreFixture } from "./fixtures/etsCoreFixture.js";
import { toExtendedPayload } from "./helpers/channelApi.js";
import { expectRevertWithoutData } from "./helpers/customErrors.js";

// The ETSChannel logic the Base Sepolia beacon pointed at before the v0.1.0
// (channel profile) upgrade: logic 0x76F6B9A36574Ce2937aB830CA076FbD52386e867,
// VERSION "0.0.1", as recorded by the Ignition deployment.
const LEGACY_CHANNEL_ARTIFACT = JSON.parse(
  readFileSync(
    join(import.meta.dirname, "../ignition/deployments/chain-84532/artifacts/ETSChannelFactory#ETSChannel.json"),
    "utf-8",
  ),
) as { abi: any[]; bytecode: Hex; deployedBytecode: Hex };

// ETSChannel's own state starts after the inherited OpenZeppelin layout
// (Initializable 1 slot, then ERC165, Context, Ownable, Pausable and
// ReentrancyGuard at 50 slots each).
const CHANNEL_NAME_SLOT = 257;
const CHANNEL_URL_SLOT = 258;
const CHANNEL_DESCRIPTION_SLOT = 259;
// One past the end of the storage gap: 251 + 7 variables + 49 gap slots.
const CHANNEL_LAYOUT_END = 307;
const ZERO_SLOT = pad("0x", { size: 32 });

/** Storage encoding of a string shorter than 32 bytes: data left-aligned, length * 2 in the last byte. */
function shortStringSlot(value: string): Hex {
  const bytes = stringToBytes(value);
  assert.ok(bytes.length < 32, "shortStringSlot needs a string under 32 bytes");
  const slot = new Uint8Array(32);
  slot.set(bytes);
  slot[31] = bytes.length * 2;
  return bytesToHex(slot);
}

const DEFAULT_REWARD_SLOTS = [
  { role: keccak256(toBytes("CREATOR")), bps: 2000 },
  { role: keccak256(toBytes("MINTER")), bps: 2000 },
  { role: keccak256(toBytes("CHANNEL")), bps: 2000 },
  { role: keccak256(toBytes("PROTOCOL")), bps: 4000 },
];

describe("ETS Channel Beacon Upgrade", async () => {
  const { accounts, contracts, taggingFee, publicClient, viem, ignition } = await loadETSCoreFixture();

  const channelOwner = accounts.ETSPlatform.account;

  // The shared fixture explicitly sets ETSChannelFactory.platformAddress to
  // ETSPlatform, so beacon ownership follows the platform account.
  const beaconOwner = accounts.ETSPlatform.account;

  const beaconAddress = (await contracts.ETSChannelFactory.read.getBeacon()) as `0x${string}`;
  const beacon = await viem.getContractAt("ETSChannelBeacon", beaconAddress);
  const originalImpl = (await beacon.read.implementation()) as `0x${string}`;

  const tagParams = {
    targetURI: "https://upgrade-test.com",
    tagStrings: ["#upgrade"],
    recordType: "bookmark",
    enrich: false,
  };

  const emptyDelegation = {
    version: 0,
    tagger: zeroAddress,
    channel: zeroAddress,
    validUntil: 0n,
    epoch: 0n,
    chainId: 0n,
  } as const;

  const emptyAuth = {
    requestSignature: "0x",
    delegation: emptyDelegation,
    delegationSignature: "0x",
  } as const;

  let clientRequestCounter = 0n;

  function nextClientRequestId() {
    clientRequestCounter += 1n;
    return `0x${clientRequestCounter.toString(16).padStart(64, "0")}` as `0x${string}`;
  }

  // Delegates to the shared helper so legacy-shaped inputs gain the empty
  // target-data envelope defaults required by the extended payload.
  function toPayload(inputs: any[]) {
    return toExtendedPayload(inputs);
  }

  async function writeImplicitSelfApply(channelContract: any, inputs: any[], account: typeof accounts.User1.account) {
    const payload = toPayload(inputs);
    const block = await publicClient.getBlock();
    const chainId = await publicClient.getChainId();
    const channelAddress = channelContract.address as `0x${string}`;
    const request = {
      requestVersion: 1,
      channel: channelAddress,
      action: 0,
      attributionModeClaim: 3,
      tagger: account.address,
      inputsHash: hashExtendedTagExecutionPayload(payload),
      maxTotalFeeWei: 2n ** 128n,
      deadline: block.timestamp + 3600n,
      chainId: BigInt(chainId),
      clientRequestId: nextClientRequestId(),
      policyRevision: await contracts.ChannelApiPolicyPlugin.read.policyRevision([channelAddress]),
    };
    const quote = await channelContract.read.quoteAuthorizedRequest([request, payload]);

    return channelContract.write.applyTags([request, payload, emptyAuth], {
      account,
      value: quote.totalFeeWei,
    });
  }

  async function downgradeToV1(): Promise<void> {
    const v1Impl = await viem.deployContract("ETSChannelUpgradeTest", []);
    await beacon.write.update([v1Impl.address], { account: beaconOwner });
  }

  async function upgradeToV2(): Promise<void> {
    const v2Impl = await viem.deployContract("ETSChannel", []);
    await beacon.write.update([v2Impl.address], { account: beaconOwner });
  }

  describe("Beacon upgrade preserves ERC-7201 plugin storage", async () => {
    it("channel retains plugin data across V1 downgrade and V2 upgrade", async () => {
      try {
        // Record pre-upgrade state on the fixture channel
        const nameBefore = await contracts.ETSChannel.read.getChannelName();
        const enabledBefore = await contracts.ETSChannel.read.pluginsEnabled();
        const accessGatesBefore = await contracts.ETSChannel.read.getInstalledPlugins([0]);
        const versionBefore = await contracts.ETSChannel.read.version();

        assert.equal(enabledBefore, true, "Fixture channel should start with plugins enabled");
        assert.ok(accessGatesBefore.length > 0, "Should have at least one access gate plugin");
        assert.equal(versionBefore, "0.1.0");

        await downgradeToV1();

        // Verify V1 behavior: version() returns "UPGRADE TEST"
        const versionV1 = await contracts.ETSChannel.read.version();
        assert.equal(versionV1, "UPGRADE TEST", "Channel should now use V1 implementation");

        // V1 stub's pluginsEnabled() is a no-op that returns Solidity default false
        // (it never reads or writes ERC-7201 storage, so the data is preserved)
        const enabledV1 = await contracts.ETSChannel.read.pluginsEnabled();
        assert.equal(enabledV1, false, "V1 stub returns false for pluginsEnabled (no ERC-7201 access)");

        await upgradeToV2();

        // Verify ERC-7201 storage survived the round-trip
        const enabledAfter = await contracts.ETSChannel.read.pluginsEnabled();
        assert.equal(enabledAfter, true, "pluginsEnabled should survive upgrade (ERC-7201 namespace)");

        const accessGatesAfter = await contracts.ETSChannel.read.getInstalledPlugins([0]);
        assert.equal(accessGatesAfter.length, accessGatesBefore.length, "Access gate plugins should survive upgrade");
        for (let i = 0; i < accessGatesBefore.length; i++) {
          assert.equal(
            (accessGatesAfter[i] as string).toLowerCase(),
            (accessGatesBefore[i] as string).toLowerCase(),
            `Access gate plugin ${i} address should match`,
          );
        }

        // Sequential storage (channelName) survived too
        const nameAfter = await contracts.ETSChannel.read.getChannelName();
        assert.equal(nameAfter, nameBefore, "channelName should survive upgrade (sequential storage)");

        // Existing channel proxies should keep tag creation and mintTagCoin after upgrade
        const upgradeTag = "#beacon-upgrade";
        await contracts.ETSChannel.write.getOrCreateTagIds([[upgradeTag]], { account: accounts.User4.account });
        const upgradeTagId = await contracts.ETSToken.read.getTagIdByString([upgradeTag]);
        assert.ok(upgradeTagId > 0n, "getOrCreateTagIds should still work after upgrade");

        const mockFactory = await viem.deployContract("MockClankerFactory", []);
        await contracts.ETSToken.write.setClankerConfig(
          [
            {
              factory: mockFactory.address,
              hook: accounts.User1.account.address,
              pairedToken: contracts.WETH.address,
              locker: accounts.User2.account.address,
              mevModule: accounts.User3.account.address,
            },
          ],
          { account: accounts.ETSPlatform.account },
        );
        await contracts.ETSToken.write.setRewardSlots([DEFAULT_REWARD_SLOTS], {
          account: accounts.ETSPlatform.account,
        });

        await contracts.ETSChannel.write.mintTagCoin([upgradeTagId], { account: accounts.User4.account });
        const mintedCoin = await contracts.ETSToken.read.getTagCoinAddress([upgradeTagId]);
        assert.notEqual(mintedCoin, zeroAddress, "mintTagCoin should set coin address after upgrade");

        // Verify the channel is functional: tag with hooks running
        await accounts.ETSPlatform.sendTransaction({
          to: contracts.ETSChannel.address,
          value: taggingFee * 10n,
        });

        await writeImplicitSelfApply(contracts.ETSChannel, [tagParams], accounts.User4.account);
      } finally {
        await beacon.write.update([originalImpl], { account: beaconOwner });
      }
    });
  });

  describe("V1 channel can opt into plugins after upgrade", async () => {
    it("channel created under V1 impl has pluginsEnabled=false, can enable after upgrade", async () => {
      try {
        await downgradeToV1();

        // The V1 test stub's initialize() accepts but discards the defaultPlugins parameter
        await contracts.ETSChannelFactory.write.addChannel(["V1Channel"], { account: channelOwner });
        const v1ChannelAddress = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
          "V1Channel",
        ])) as `0x${string}`;

        await upgradeToV2();

        const v1Channel = await viem.getContractAt("ETSChannel", v1ChannelAddress);
        await v1Channel.write.setChannelApiPolicy([contracts.ChannelApiPolicyPlugin.address], {
          account: channelOwner,
        });

        // pluginsEnabled should be false (ERC-7201 storage was never initialized)
        const enabled = await v1Channel.read.pluginsEnabled();
        assert.equal(enabled, false, "V1 channel should have pluginsEnabled=false");

        // Tag should succeed (hooks skipped when disabled)
        await accounts.ETSPlatform.sendTransaction({
          to: v1ChannelAddress,
          value: taggingFee * 10n,
        });

        await writeImplicitSelfApply(
          v1Channel,
          [{ ...tagParams, targetURI: "https://v1-channel.com", tagStrings: ["#v1tag"] }],
          accounts.User4.account,
        );

        // Now opt in: enable plugins and install a blocking access gate
        const blockingGate = await viem.deployContract("MockAccessGatePlugin", [false]);
        await v1Channel.write.installPlugin([blockingGate.address, 0], { account: channelOwner });
        await v1Channel.write.setPluginsEnabled([true], { account: channelOwner });

        // Tag should now be blocked by the access gate
        try {
          await writeImplicitSelfApply(
            v1Channel,
            [{ ...tagParams, targetURI: "https://v1-channel-blocked.com", tagStrings: ["#v1blocked"] }],
            accounts.User4.account,
          );
          assert.fail("Expected revert but call succeeded");
        } catch (error: any) {
          if (error.code === "ERR_ASSERTION") throw error;
          assert.ok(error.message.includes("AccessGateDenied"), `Expected AccessGateDenied but got: ${error.message}`);
        }
      } finally {
        await beacon.write.update([originalImpl], { account: beaconOwner });
      }
    });
  });

  describe("Channel profile upgrade from the deployed v0.0.1 logic", async () => {
    const legacyOwner = accounts.User1.account;
    const tagger = accounts.User4.account;
    const legacyTagParams = {
      targetURI: "https://legacy-channel.example",
      tagStrings: ["#legacy"],
      recordType: "bookmark",
      enrich: false,
    };
    const pluginConfig = keccak256(toBytes("legacy-plugin-config"));

    async function deployLegacyLogic(): Promise<Hex> {
      const hash = await accounts.ETSAdmin.deployContract({
        abi: LEGACY_CHANNEL_ARTIFACT.abi,
        bytecode: LEGACY_CHANNEL_ARTIFACT.bytecode,
      });
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      assert.ok(receipt.contractAddress, "Legacy logic deployment should return an address");
      return receipt.contractAddress;
    }

    async function readSlots(address: Hex): Promise<Hex[]> {
      const slots: Hex[] = [];
      for (let slot = 0; slot < CHANNEL_LAYOUT_END + 8; slot += 1) {
        slots.push((await publicClient.getStorageAt({ address, slot: toHex(slot) })) ?? ZERO_SLOT);
      }
      return slots;
    }

    // Everything a channel stores, read through the given ABI.
    async function readChannelState(channel: any) {
      return {
        channelName: await channel.read.getChannelName(),
        owner: await channel.read.getOwner(),
        creator: await channel.read.getCreator(),
        ets: await channel.read.ets(),
        etsToken: await channel.read.etsToken(),
        etsTarget: await channel.read.etsTarget(),
        etsAccessControls: await channel.read.etsAccessControls(),
        channelApiPolicy: await channel.read.channelApiPolicy(),
        paused: await channel.read.isPaused(),
        pluginsEnabled: await channel.read.pluginsEnabled(),
        accessGates: await channel.read.getInstalledPlugins([0]),
        feePlugins: await channel.read.getInstalledPlugins([1]),
        beforePlugins: await channel.read.getInstalledPlugins([2]),
        afterPlugins: await channel.read.getInstalledPlugins([3]),
        balance: await publicClient.getBalance({ address: channel.address }),
      };
    }

    it("keeps existing channel state and enables setChannelProfile", async () => {
      try {
        // ── The committed artifact is the pre-upgrade logic ──
        assert.equal(
          LEGACY_CHANNEL_ARTIFACT.abi.some((item) => item.name === "setChannelProfile"),
          false,
          "ignition/deployments/chain-84532 no longer holds the pre-profile ETSChannel logic",
        );
        const legacyLogic = await deployLegacyLogic();
        assert.equal(await publicClient.getCode({ address: legacyLogic }), LEGACY_CHANNEL_ARTIFACT.deployedBytecode);
        await beacon.write.update([legacyLogic], { account: beaconOwner });

        // ── A channel created and used under the legacy logic ──
        await contracts.ETSChannelFactory.write.addChannel(["LegacyChannel"], { account: legacyOwner });
        const channelAddress = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
          "LegacyChannel",
        ])) as Hex;
        const legacyChannel = await viem.getContractAt("ETSChannelUpgradeTest", channelAddress);
        // Same proxy, read through the legacy ABI and the new ABI.
        const legacyView = { ...legacyChannel, abi: LEGACY_CHANNEL_ARTIFACT.abi };
        const channel = await viem.getContractAt("ETSChannel", channelAddress);

        assert.equal(await channel.read.version(), "0.0.1");
        assert.equal(await publicClient.readContract({ ...legacyView, functionName: "VERSION" }), "0.0.1");

        const extraGate = await viem.deployContract("MockAccessGatePlugin", [true]);
        await channel.write.installPlugin([extraGate.address, 0], { account: legacyOwner });
        await channel.write.setPluginConfig([extraGate.address, pluginConfig], { account: legacyOwner });

        await accounts.ETSPlatform.sendTransaction({ to: channelAddress, value: taggingFee * 10n });
        await writeImplicitSelfApply(channel, [legacyTagParams], tagger);

        const targetId = await contracts.ETSTarget.read.computeTargetId([legacyTagParams.targetURI]);
        const taggingRecordId = await contracts.ETS.read.computeTaggingRecordIdFromCompositeKey([
          targetId,
          legacyTagParams.recordType,
          channelAddress,
          tagger.address,
        ]);
        const recordBefore = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
        assert.equal(recordBefore[0].length, 1, "Pre-upgrade tagging record should hold one tag");
        assert.equal(recordBefore[3].toLowerCase(), channelAddress.toLowerCase());

        const stateBefore = await readChannelState(channel);
        const slotsBefore = await readSlots(channelAddress);
        assert.equal(stateBefore.channelName, "LegacyChannel");
        assert.equal(stateBefore.owner.toLowerCase(), legacyOwner.address.toLowerCase());
        assert.equal(stateBefore.creator.toLowerCase(), legacyOwner.address.toLowerCase());
        assert.equal(
          stateBefore.channelApiPolicy.toLowerCase(),
          contracts.ChannelApiPolicyPlugin.address.toLowerCase(),
        );
        assert.equal(stateBefore.pluginsEnabled, true);
        assert.ok(stateBefore.accessGates.length >= 2, "Default gate plus the extra gate");
        assert.ok(stateBefore.feePlugins.length >= 1, "Default fee plugin");
        assert.equal(await channel.read.getPluginConfig([extraGate.address]), pluginConfig);

        // Storage layout the upgrade relies on: channelName where the new logic
        // expects it, and the two slots it will use for the profile never written.
        assert.equal(slotsBefore[CHANNEL_NAME_SLOT], shortStringSlot("LegacyChannel"));
        assert.equal(slotsBefore[CHANNEL_URL_SLOT], ZERO_SLOT);
        assert.equal(slotsBefore[CHANNEL_DESCRIPTION_SLOT], ZERO_SLOT);
        for (let slot = CHANNEL_URL_SLOT; slot < slotsBefore.length; slot += 1) {
          assert.equal(slotsBefore[slot], ZERO_SLOT, `Slot ${slot} of the legacy gap should be empty`);
        }

        // ── Upgrade with the Ignition module the Base Sepolia runbook uses ──
        const { channelImplementation, channelBeacon } = await ignition.deploy(ETSChannelProfileUpgradeModule, {
          parameters: { ETSChannelProfileUpgrade: { channelBeaconAddress: beaconAddress } },
        });
        assert.equal(channelBeacon.address.toLowerCase(), beaconAddress.toLowerCase());
        const newLogic = (await beacon.read.implementation()) as Hex;
        assert.equal(newLogic.toLowerCase(), channelImplementation.address.toLowerCase());
        assert.notEqual(newLogic.toLowerCase(), legacyLogic.toLowerCase());

        // ── Existing state is intact ──
        assert.equal(await channel.read.version(), "0.1.0");
        assert.deepEqual(await readChannelState(channel), stateBefore);
        assert.deepEqual(await readSlots(channelAddress), slotsBefore);
        assert.equal(await channel.read.getPluginConfig([extraGate.address]), pluginConfig);
        assert.equal(await channel.read.isPluginInstalled([extraGate.address]), true);
        assert.deepEqual(await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]), recordBefore);
        assert.equal(await channel.read.getChannelUrl(), "");
        assert.equal(await channel.read.getChannelDescription(), "");
        assert.equal(await channel.read.supportsInterface([await channel.read.IID_IETSCHANNEL()]), true);

        // ── The pre-upgrade tag flow still works: append to the legacy record ──
        await writeImplicitSelfApply(channel, [{ ...legacyTagParams, tagStrings: ["#after-upgrade"] }], tagger);
        const recordAfter = await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]);
        assert.equal(recordAfter[0].length, 2, "Append after upgrade should extend the legacy record");
        assert.equal(recordAfter[0][0], recordBefore[0][0]);

        // ── The new setter works on the pre-existing channel ──
        const url = "https://legacy.example";
        const description = "Created before the upgrade";
        await channel.write.setChannelProfile([url, description], { account: legacyOwner });
        assert.equal(await channel.read.getChannelUrl(), url);
        assert.equal(await channel.read.getChannelDescription(), description);

        const slotsAfterSet = await readSlots(channelAddress);
        assert.equal(slotsAfterSet[CHANNEL_URL_SLOT], shortStringSlot(url));
        assert.equal(slotsAfterSet[CHANNEL_DESCRIPTION_SLOT], shortStringSlot(description));
        for (let slot = 0; slot < slotsBefore.length; slot += 1) {
          if (slot === CHANNEL_URL_SLOT || slot === CHANNEL_DESCRIPTION_SLOT) continue;
          assert.equal(slotsAfterSet[slot], slotsBefore[slot], `Slot ${slot} should not change`);
        }

        // Values at the 200 and 160 byte limits spill out of their own slots
        // without touching channelName or any other variable.
        const longUrl = `https://legacy.example/${"u".repeat(200 - "https://legacy.example/".length)}`;
        const longDescription = "d".repeat(160);
        await channel.write.setChannelProfile([longUrl, longDescription], { account: legacyOwner });
        assert.equal(await channel.read.getChannelUrl(), longUrl);
        assert.equal(await channel.read.getChannelDescription(), longDescription);

        const stateAfterSet = await readChannelState(channel);
        assert.deepEqual({ ...stateAfterSet, balance: 0n }, { ...stateBefore, balance: 0n });
        assert.equal(await channel.read.getPluginConfig([extraGate.address]), pluginConfig);
        assert.deepEqual(await contracts.ETS.read.getTaggingRecordFromId([taggingRecordId]), recordAfter);

        // Not the owner: OpenZeppelin's onlyOwner, a revert with no data in this build.
        await expectRevertWithoutData(
          () => channel.write.setChannelProfile(["https://intruder.example", ""], { account: accounts.User3.account }),
          channel.abi,
        );
        // The channel admin (ETSPlatform) is not the owner either.
        await expectRevertWithoutData(
          () => channel.write.setChannelProfile(["https://admin.example", ""], { account: beaconOwner }),
          channel.abi,
        );
        assert.equal(await channel.read.getChannelUrl(), longUrl);
      } finally {
        await beacon.write.update([originalImpl], { account: beaconOwner });
      }
    });

    it("a channel paused at upgrade time stays paused with its state intact", async () => {
      const pausedOwner = accounts.User2.account;
      try {
        const legacyLogic = await deployLegacyLogic();
        await beacon.write.update([legacyLogic], { account: beaconOwner });

        await contracts.ETSChannelFactory.write.addChannel(["PausedLegacy"], { account: pausedOwner });
        const channelAddress = (await contracts.ETSAccessControls.read.getChannelAddressFromName([
          "PausedLegacy",
        ])) as Hex;
        const channel = await viem.getContractAt("ETSChannel", channelAddress);

        // Used, then paused by its owner, all under the legacy logic.
        await accounts.ETSPlatform.sendTransaction({ to: channelAddress, value: taggingFee * 10n });
        const pausedTagParams = { ...legacyTagParams, targetURI: "https://paused-legacy.example" };
        await writeImplicitSelfApply(channel, [pausedTagParams], tagger);
        await channel.write.pause([], { account: pausedOwner });

        assert.equal(await channel.read.version(), "0.0.1");
        assert.equal(await channel.read.isPaused(), true);
        const stateBefore = await readChannelState(channel);
        const slotsBefore = await readSlots(channelAddress);
        assert.equal(stateBefore.paused, true);
        assert.equal(slotsBefore[CHANNEL_NAME_SLOT], shortStringSlot("PausedLegacy"));
        assert.equal(slotsBefore[CHANNEL_URL_SLOT], ZERO_SLOT);
        assert.equal(slotsBefore[CHANNEL_DESCRIPTION_SLOT], ZERO_SLOT);

        await ignition.deploy(ETSChannelProfileUpgradeModule, {
          parameters: { ETSChannelProfileUpgrade: { channelBeaconAddress: beaconAddress } },
        });

        // Still paused; nothing else moved.
        assert.equal(await channel.read.version(), "0.1.0");
        assert.equal(await channel.read.isPaused(), true);
        assert.equal(await channel.read.paused(), true);
        assert.deepEqual(await readChannelState(channel), stateBefore);
        assert.deepEqual(await readSlots(channelAddress), slotsBefore);

        // Tagging stays blocked while paused (whenNotPaused, a revert with no data).
        await expectRevertWithoutData(
          () => writeImplicitSelfApply(channel, [{ ...pausedTagParams, tagStrings: ["#while-paused"] }], tagger),
          channel.abi,
        );

        // The owner can set the profile while the channel is paused; it stays paused.
        await channel.write.setChannelProfile(["https://paused.example", "Paused at upgrade"], {
          account: pausedOwner,
        });
        assert.equal(await channel.read.getChannelUrl(), "https://paused.example");
        assert.equal(await channel.read.getChannelDescription(), "Paused at upgrade");
        assert.equal(await channel.read.isPaused(), true);
        await expectRevertWithoutData(
          () => channel.write.setChannelProfile(["https://intruder.example", ""], { account: accounts.User3.account }),
          channel.abi,
        );

        // Unpausing works under the new logic and tagging resumes.
        await channel.write.unpause([], { account: pausedOwner });
        assert.equal(await channel.read.isPaused(), false);
        await writeImplicitSelfApply(channel, [{ ...pausedTagParams, tagStrings: ["#after-unpause"] }], tagger);
        assert.equal(await channel.read.getChannelUrl(), "https://paused.example");
        assert.equal(await channel.read.getChannelName(), "PausedLegacy");
      } finally {
        await beacon.write.update([originalImpl], { account: beaconOwner });
      }
    });

    it("the Ignition module's beacon update is signed by account 1, the beacon owner", async () => {
      const walletClients = await viem.getWalletClients();
      assert.equal(walletClients[1].account.address.toLowerCase(), beaconOwner.address.toLowerCase());
      assert.equal(((await beacon.read.owner()) as string).toLowerCase(), beaconOwner.address.toLowerCase());
    });
  });
});
