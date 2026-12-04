import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { keccak256, toBytes } from "viem";

// Pre-computed role hashes (must match ETSToken.sol constants)
const REWARD_ROLE_CREATOR = keccak256(toBytes("CREATOR"));
const REWARD_ROLE_MINTER = keccak256(toBytes("MINTER"));
const REWARD_ROLE_CHANNEL = keccak256(toBytes("CHANNEL"));
const REWARD_ROLE_PROTOCOL = keccak256(toBytes("PROTOCOL"));
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";

/**
 * Ignition module for upgrading ETSToken (with ClankerConfig + RewardSlots), ETS Core, and ETSChannel beacon.
 *
 * Uses upgradeToAndCall for ETSToken to set ClankerConfig and RewardSlots atomically.
 *
 * Required parameters (no defaults — must be provided per chain):
 * - tokenProxyAddress, etsProxyAddress, channelBeaconAddress
 * - clankerFactory, clankerHook, clankerPairedToken, clankerLocker, clankerMevModule
 * - rewardCreatorBps, rewardMinterBps, rewardChannelBps, rewardProtocolBps (must sum to 10000)
 */
const ETSTokenMintUpgradeModule = buildModule("ETSTokenMintUpgrade", (m) => {
  const tokenProxyAddress = m.getParameter("tokenProxyAddress");
  const etsProxyAddress = m.getParameter("etsProxyAddress");
  const channelBeaconAddress = m.getParameter("channelBeaconAddress");

  // Clanker config — must be provided via parameters file (no defaults)
  const clankerFactory = m.getParameter("clankerFactory");
  const clankerHook = m.getParameter("clankerHook");
  const clankerPairedToken = m.getParameter("clankerPairedToken");
  const clankerLocker = m.getParameter("clankerLocker");
  const clankerMevModule = m.getParameter("clankerMevModule");
  const clankerDevBuyExtension = m.getParameter("clankerDevBuyExtension", ZERO_ADDRESS);

  // Reward slot BPS — defaults: creator 20%, minter 20%, channel 20%, protocol 40%
  const rewardCreatorBps = m.getParameter("rewardCreatorBps", 2000);
  const rewardMinterBps = m.getParameter("rewardMinterBps", 2000);
  const rewardChannelBps = m.getParameter("rewardChannelBps", 2000);
  const rewardProtocolBps = m.getParameter("rewardProtocolBps", 4000);

  const tokenImplementation = m.contract("ETSToken", []);
  const etsImplementation = m.contract("ETS", [], { after: [tokenImplementation] });
  const channelImplementation = m.contract("ETSChannel", [], { after: [etsImplementation] });

  const tokenProxy = m.contractAt("ETSToken", tokenProxyAddress, { id: "ETSTokenProxy" });
  const etsProxy = m.contractAt("ETS", etsProxyAddress, { id: "ETSProxy" });
  const channelBeacon = m.contractAt("ETSChannelBeacon", channelBeaconAddress);

  const clankerConfig = {
    factory: clankerFactory,
    hook: clankerHook,
    pairedToken: clankerPairedToken,
    locker: clankerLocker,
    mevModule: clankerMevModule,
  };

  const rewardSlots = [
    { role: REWARD_ROLE_CREATOR, bps: rewardCreatorBps },
    { role: REWARD_ROLE_MINTER, bps: rewardMinterBps },
    { role: REWARD_ROLE_CHANNEL, bps: rewardChannelBps },
    { role: REWARD_ROLE_PROTOCOL, bps: rewardProtocolBps },
  ];

  const initData = m.encodeFunctionCall(tokenImplementation, "initializeV2ClankerConfig", [clankerConfig, rewardSlots]);

  const tokenUpgrade = m.call(tokenProxy, "upgradeToAndCall", [tokenImplementation, initData], {
    after: [channelImplementation],
  });

  const devBuySet = m.call(tokenProxy, "setClankerDevBuyExtension", [clankerDevBuyExtension], {
    after: [tokenUpgrade],
  });

  const etsUpgrade = m.call(etsProxy, "upgradeTo", [etsImplementation], {
    after: [devBuySet],
  });

  const beaconUpgrade = m.call(channelBeacon, "update", [channelImplementation], {
    after: [etsUpgrade],
  });

  return {
    tokenProxy,
    etsProxy,
    channelBeacon,
    tokenImplementation,
    etsImplementation,
    channelImplementation,
    tokenUpgrade,
    devBuySet,
    etsUpgrade,
    beaconUpgrade,
  };
}) as any;

export default ETSTokenMintUpgradeModule;
