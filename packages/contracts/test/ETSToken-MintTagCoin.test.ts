import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decodeAbiParameters,
  encodeAbiParameters,
  encodePacked,
  keccak256,
  parseEther,
  toBytes,
  zeroAddress,
} from "viem";
import { loadIgnitionFixture } from "./fixtures/ignitionFixture.js";

const POOL_DATA_ABI = [
  { type: "uint24" },
  { type: "uint24" },
  { type: "uint256" },
  { type: "uint256" },
  { type: "int24" },
  { type: "uint256" },
  { type: "uint24" },
] as const;

const POOL_DATA_VALUES = [10000n, 50000n, 30n, 120n, 200n, 500000000n, 7500n] as const;

const DEVBUY_EXTENSION_DATA_ABI = [
  {
    type: "tuple",
    components: [
      {
        name: "pairedTokenPoolKey",
        type: "tuple",
        components: [
          { name: "currency0", type: "address" },
          { name: "currency1", type: "address" },
          { name: "fee", type: "uint24" },
          { name: "tickSpacing", type: "int24" },
          { name: "hooks", type: "address" },
        ],
      },
      { name: "pairedTokenAmountOutMinimum", type: "uint128" },
      { name: "recipient", type: "address" },
    ],
  },
] as const;

// Role hashes matching ETSToken.sol constants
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

function normalize(address: string) {
  return address.toLowerCase();
}

async function setup(rewardSlots = DEFAULT_REWARD_SLOTS) {
  const { accounts, contracts, publicClient, viem } = await loadIgnitionFixture();

  const mockClankerFactory = await viem.deployContract("MockClankerFactory", []);
  const clankerConfig = {
    factory: mockClankerFactory.address,
    hook: accounts.User1.account.address,
    pairedToken: contracts.WETH.address,
    locker: accounts.User2.account.address,
    mevModule: accounts.User3.account.address,
  };

  await contracts.ETSToken.write.setClankerConfig([clankerConfig], {
    account: accounts.ETSPlatform.account,
  });

  await contracts.ETSToken.write.setRewardSlots([rewardSlots], {
    account: accounts.ETSPlatform.account,
  });

  return { accounts, contracts, publicClient, viem, mockClankerFactory, clankerConfig };
}

async function createTagViaChannel(contracts: any, tag: string, account: any) {
  await contracts.ETSChannel.write.getOrCreateTagIds([[tag]], { account });
  return contracts.ETSToken.read.getTagIdByString([tag]);
}

async function createTagViaCore(contracts: any, tag: string, creator: string, account: any) {
  await contracts.ETS.write.createTag([tag, creator], { account });
  return contracts.ETSToken.read.getTagIdByString([tag]);
}

async function getMintEvent(publicClient: any, contracts: any, blockNumber: bigint, tagId: bigint) {
  const logs = await publicClient.getContractEvents({
    abi: contracts.ETSToken.abi,
    address: contracts.ETSToken.address,
    fromBlock: blockNumber,
    toBlock: blockNumber,
  });
  return logs.find((log: any) => log.eventName === "TagCoinMinted" && log.args?.tagId === tagId);
}

function decodeLockerFeePrefs(lockerData: `0x${string}`) {
  const [lpInfo] = decodeAbiParameters(
    [{ type: "tuple", components: [{ type: "uint8[]", name: "feePreference" }] }],
    lockerData,
  );
  const feePreference = (lpInfo as any).feePreference ?? (lpInfo as any)[0];
  return feePreference as readonly (number | bigint)[];
}

function decodeDevBuyExtensionData(extensionData: `0x${string}`) {
  const [decoded] = decodeAbiParameters(DEVBUY_EXTENSION_DATA_ABI, extensionData);
  const data = decoded as any;
  return {
    poolKey: data.pairedTokenPoolKey ?? data[0],
    minOut: data.pairedTokenAmountOutMinimum ?? data[1],
    recipient: data.recipient ?? data[2],
  };
}

describe("ETSToken mintTagCoin happy paths", async () => {
  it("mints via channel and validates deployment config", async () => {
    const { accounts, contracts, publicClient, mockClankerFactory, clankerConfig } = await setup();

    const channelOwner = await contracts.ETSChannel.read.getOwner();
    const platformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();
    const tag = "#BiTCOin";

    const tagId = await createTagViaChannel(contracts, tag, accounts.User1.account);

    const mintHash = await contracts.ETSChannel.write.mintTagCoin([tagId], {
      account: accounts.User2.account,
    });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: mintHash });
    console.log(`gas mintTagCoin (2 recipients): ${receipt.gasUsed}`);

    const coinAddress = await contracts.ETSToken.read.getTagCoinAddress([tagId]);
    assert.notEqual(coinAddress, zeroAddress);

    const tagByCoin = await contracts.ETSToken.read.getTagByCoinAddress([coinAddress]);
    assert.equal(tagByCoin.tagId, tagId);
    assert.equal(await contracts.ETSToken.read.tagExistsByCoinAddress([coinAddress]), true);

    const minted = await getMintEvent(publicClient, contracts, receipt.blockNumber, tagId);
    assert.ok(minted, "TagCoinMinted should be emitted");
    const mintedArgs = minted?.args as any;
    assert.equal(mintedArgs.tagId, tagId);
    assert.equal(normalize(mintedArgs.coinAddress), normalize(coinAddress));
    assert.equal(normalize(mintedArgs.minter), normalize(accounts.User2.account.address));
    assert.equal(normalize(mintedArgs.creator), normalize(accounts.User1.account.address));
    assert.equal(normalize(mintedArgs.mintChannel), normalize(contracts.ETSChannel.address));

    const lastConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    const tokenConfig = lastConfig.tokenConfig;
    const poolConfig = lastConfig.poolConfig;
    const lockerConfig = lastConfig.lockerConfig;
    const mevModuleConfig = lastConfig.mevModuleConfig;

    const expectedSalt = keccak256(encodePacked(["uint256"], [tagId]));
    const machineName = tag.toLowerCase();

    assert.equal(normalize(tokenConfig.tokenAdmin), normalize(platformAddress));
    assert.equal(tokenConfig.name, `TAG Coin: ${tag}`);
    assert.equal(tokenConfig.symbol, `$${machineName.replace(/^#/, "").toUpperCase()}`);
    assert.equal(tokenConfig.salt, expectedSalt);
    assert.equal(tokenConfig.image, "");
    assert.equal(tokenConfig.metadata, "");

    const context = JSON.parse(tokenConfig.context);
    assert.equal(context.messageId, tagId.toString());
    assert.equal(context.id, machineName);

    const chainId = await publicClient.getChainId();
    assert.equal(BigInt(tokenConfig.originatingChainId), BigInt(chainId));

    assert.equal(normalize(poolConfig.hook), normalize(clankerConfig.hook));
    assert.equal(normalize(poolConfig.pairedToken), normalize(clankerConfig.pairedToken));
    assert.equal(Number(poolConfig.tickIfToken0IsClanker), -230400);
    assert.equal(Number(poolConfig.tickSpacing), 200);

    const expectedPoolData = encodeAbiParameters(POOL_DATA_ABI, [...POOL_DATA_VALUES]);
    assert.notEqual(poolConfig.poolData, "0x");
    assert.equal(poolConfig.poolData, expectedPoolData);
    assert.equal(await mockClankerFactory.read.lastPoolData(), expectedPoolData);

    const decodedPool = decodeAbiParameters(POOL_DATA_ABI, poolConfig.poolData);
    // Convert to BigInt for strict comparison (viem may decode small uints as number)
    assert.equal(BigInt(decodedPool[0]), POOL_DATA_VALUES[0], "poolData[0]");
    assert.equal(BigInt(decodedPool[1]), POOL_DATA_VALUES[1], "poolData[1]");
    assert.equal(BigInt(decodedPool[2]), POOL_DATA_VALUES[2], "poolData[2]");
    assert.equal(BigInt(decodedPool[3]), POOL_DATA_VALUES[3], "poolData[3]");
    assert.equal(BigInt(decodedPool[4]), POOL_DATA_VALUES[4], "poolData[4]");
    assert.equal(BigInt(decodedPool[5]), POOL_DATA_VALUES[5], "poolData[5]");
    assert.equal(BigInt(decodedPool[6]), POOL_DATA_VALUES[6], "poolData[6]");

    assert.equal(normalize(lockerConfig.locker), normalize(clankerConfig.locker));
    // 4 reward slots: creator, minter, channel, protocol
    assert.equal(lockerConfig.rewardRecipients.length, 4);
    assert.deepEqual(
      lockerConfig.rewardRecipients.map(normalize),
      [accounts.User1.account.address, accounts.User2.account.address, channelOwner, platformAddress].map(normalize),
    );
    assert.deepEqual(
      lockerConfig.rewardAdmins.map(normalize),
      [accounts.User1.account.address, accounts.User2.account.address, channelOwner, platformAddress].map(normalize),
    );
    assert.equal(lockerConfig.rewardBps[0], 2000); // creator
    assert.equal(lockerConfig.rewardBps[1], 2000); // minter
    assert.equal(lockerConfig.rewardBps[2], 2000); // channel
    assert.equal(lockerConfig.rewardBps[3], 4000); // protocol
    const rewardSum = lockerConfig.rewardBps.reduce((sum: number, value: number) => sum + Number(value), 0);
    assert.equal(rewardSum, 10000);
    assert.equal(Number(lockerConfig.tickLower[0]), -230400);
    assert.equal(Number(lockerConfig.tickUpper[0]), -120000);
    assert.equal(Number(lockerConfig.positionBps[0]), 10000);

    const lockerData = (await mockClankerFactory.read.lastLockerData()) as `0x${string}`;
    assert.notEqual(lockerData, "0x");
    assert.equal(lockerData, lockerConfig.lockerData);
    const feePrefs = decodeLockerFeePrefs(lockerData);
    assert.equal(feePrefs.length, 4);
    assert.ok(feePrefs.every((pref) => Number(pref) === 0));

    assert.equal(normalize(mevModuleConfig.mevModule), normalize(clankerConfig.mevModule));
    assert.equal(mevModuleConfig.mevModuleData, "0x");
    assert.equal(await mockClankerFactory.read.lastMevModuleData(), "0x");
    assert.equal(lastConfig.extensionConfigs.length, 0);
  });

  it("mints with DevBuy extension when ETH is provided", async () => {
    const { accounts, contracts, publicClient, mockClankerFactory, viem } = await setup();

    const devBuyExtension = await viem.deployContract("MockDevBuyExtension", []);
    await contracts.ETSToken.write.setClankerDevBuyExtension([devBuyExtension.address], {
      account: accounts.ETSPlatform.account,
    });

    const tag = "#DevBuyMint";
    const tagId = await createTagViaChannel(contracts, tag, accounts.User1.account);
    const devBuyValue = parseEther("0.01");

    const mintHash = await contracts.ETSChannel.write.mintTagCoin([tagId], {
      account: accounts.User2.account,
      value: devBuyValue,
    });
    await publicClient.waitForTransactionReceipt({ hash: mintHash });

    assert.equal(await mockClankerFactory.read.lastMsgValue(), devBuyValue);

    const lastConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    assert.equal(lastConfig.extensionConfigs.length, 1);

    const extensionConfig = lastConfig.extensionConfigs[0];
    assert.equal(normalize(extensionConfig.extension), normalize(devBuyExtension.address));
    assert.equal(extensionConfig.msgValue, devBuyValue);
    assert.equal(extensionConfig.extensionBps, 0);

    const decoded = decodeDevBuyExtensionData(extensionConfig.extensionData);
    assert.equal(normalize(decoded.recipient), normalize(accounts.User2.account.address));
    assert.equal(BigInt(decoded.minOut), 0n);
    assert.equal(normalize(decoded.poolKey.currency0), normalize(zeroAddress));
    assert.equal(normalize(decoded.poolKey.currency1), normalize(zeroAddress));
    assert.equal(Number(decoded.poolKey.fee), 0);
    assert.equal(Number(decoded.poolKey.tickSpacing), 0);
    assert.equal(normalize(decoded.poolKey.hooks), normalize(zeroAddress));
  });

  it("supports cross-channel mints and reward slot changes", async () => {
    const { accounts, contracts, publicClient, mockClankerFactory } = await setup();

    const secondOwner = await contracts.secondChannel.read.getOwner();
    const platformAddress = await contracts.ETSAccessControls.read.getPlatformAddress();

    // Cross-channel: create on ETSChannel, mint on secondChannel
    const tagCross = "#CrossChannel";
    const crossTagId = await createTagViaChannel(contracts, tagCross, accounts.User1.account);
    await contracts.secondChannel.write.mintTagCoin([crossTagId], { account: accounts.User3.account });

    let lastConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    assert.equal(lastConfig.lockerConfig.rewardRecipients.length, 4);
    // creator=User1, minter=User3, channel=secondOwner, protocol=platform
    assert.deepEqual(
      lastConfig.lockerConfig.rewardRecipients.map(normalize),
      [accounts.User1.account.address, accounts.User3.account.address, secondOwner, platformAddress].map(normalize),
    );

    // Change reward slots to a 3-way split (remove minter)
    const threeWaySlots = [
      { role: REWARD_ROLE_CREATOR, bps: 3000 },
      { role: REWARD_ROLE_CHANNEL, bps: 3000 },
      { role: REWARD_ROLE_PROTOCOL, bps: 4000 },
    ];
    await contracts.ETSToken.write.setRewardSlots([threeWaySlots], {
      account: accounts.ETSPlatform.account,
    });

    const tagBps = "#BpsChange";
    const bpsTagId = await createTagViaChannel(contracts, tagBps, accounts.User2.account);
    await contracts.ETSChannel.write.mintTagCoin([bpsTagId], { account: accounts.User3.account });

    lastConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    assert.equal(lastConfig.lockerConfig.rewardRecipients.length, 3);
    assert.equal(lastConfig.lockerConfig.rewardBps[0], 3000);
    assert.equal(lastConfig.lockerConfig.rewardBps[1], 3000);
    assert.equal(lastConfig.lockerConfig.rewardBps[2], 4000);
  });

  it("allows duplicate addresses when roles resolve to same account", async () => {
    const { accounts, contracts, mockClankerFactory } = await setup();

    // Creator mints their own tag — creator and minter are the same address
    const tag = "#SelfMint";
    const tagId = await createTagViaChannel(contracts, tag, accounts.User1.account);
    await contracts.ETSChannel.write.mintTagCoin([tagId], { account: accounts.User1.account });

    const lastConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    // Still 4 recipients — User1 appears twice (creator + minter), not collapsed
    assert.equal(lastConfig.lockerConfig.rewardRecipients.length, 4);
    assert.equal(normalize(lastConfig.lockerConfig.rewardRecipients[0]), normalize(accounts.User1.account.address));
    assert.equal(normalize(lastConfig.lockerConfig.rewardRecipients[1]), normalize(accounts.User1.account.address));
  });

  it("attributes smart-wallet minter and allows channel-admin relay", async () => {
    const { accounts, contracts, publicClient, viem, mockClankerFactory } = await setup();

    const wallet = await viem.deployContract("MockMinterWallet", []);
    const devBuyExtension = await viem.deployContract("MockDevBuyExtension", []);
    await contracts.ETSToken.write.setClankerDevBuyExtension([devBuyExtension.address], {
      account: accounts.ETSPlatform.account,
    });
    const devBuyValue = parseEther("0.02");

    const tag = "#SmartWallet";
    const tagId = await createTagViaChannel(contracts, tag, accounts.User1.account);
    const walletHash = await wallet.write.mintTagCoin([contracts.ETSChannel.address, tagId], {
      account: accounts.User1.account,
      value: devBuyValue,
    });
    const walletReceipt = await publicClient.waitForTransactionReceipt({ hash: walletHash });

    const walletEvent = await getMintEvent(publicClient, contracts, walletReceipt.blockNumber, tagId);
    assert.ok(walletEvent, "TagCoinMinted should be emitted for wallet mint");
    const walletArgs = walletEvent?.args as any;
    assert.equal(normalize(walletArgs.minter), normalize(wallet.address));
    assert.equal(normalize(walletArgs.mintChannel), normalize(contracts.ETSChannel.address));

    const walletConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    const walletExtension = walletConfig.extensionConfigs[0];
    const walletDecoded = decodeDevBuyExtensionData(walletExtension.extensionData);
    assert.equal(walletExtension.msgValue, devBuyValue);
    assert.equal(normalize(walletDecoded.recipient), normalize(wallet.address));

    const directTag = "#DirectRelay";
    const directTagId = await createTagViaCore(
      contracts,
      directTag,
      accounts.User2.account.address,
      accounts.ETSPlatform.account,
    );
    const directHash = await contracts.ETS.write.mintTagCoin([directTagId, accounts.User3.account.address], {
      account: accounts.ETSPlatform.account,
      value: devBuyValue,
    });
    const directReceipt = await publicClient.waitForTransactionReceipt({ hash: directHash });

    const directEvent = await getMintEvent(publicClient, contracts, directReceipt.blockNumber, directTagId);
    assert.ok(directEvent, "TagCoinMinted should be emitted for direct relay");
    const directArgs = directEvent?.args as any;
    assert.equal(normalize(directArgs.minter), normalize(accounts.User3.account.address));
    assert.equal(normalize(directArgs.mintChannel), normalize(accounts.ETSPlatform.account.address));

    const lastConfig = (await mockClankerFactory.read.getLastDeploymentConfig()) as any;
    // 4 slots: creator=User2, minter=User3 (via ETS Core relay), channel=ETSPlatform, protocol=platform
    assert.equal(lastConfig.lockerConfig.rewardRecipients.length, 4);
    assert.equal(normalize(lastConfig.lockerConfig.rewardRecipients[0]), normalize(accounts.User2.account.address));
    assert.equal(normalize(lastConfig.lockerConfig.rewardRecipients[1]), normalize(accounts.User3.account.address));

    const relayExtension = lastConfig.extensionConfigs[0];
    const relayDecoded = decodeDevBuyExtensionData(relayExtension.extensionData);
    assert.equal(relayExtension.msgValue, devBuyValue);
    assert.equal(normalize(relayDecoded.recipient), normalize(accounts.User3.account.address));
  });
});
