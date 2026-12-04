import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Ignition module for the ETSChannel v0.1.0 upgrade (channel URL and description).
 *
 * Deploys the new ETSChannel logic and points the existing ETSChannelBeacon at it.
 * Every channel is a beacon proxy, so every channel changes logic in the one
 * `update` transaction. Channel storage is untouched: a channel's URL and
 * description read as empty until its owner calls `setChannelProfile`.
 *
 * Required parameter (no default — must be provided per chain):
 * - channelBeaconAddress
 *
 * Accounts:
 * - Account 0 (deployer, ETS_DEPLOYER_KEY) deploys the logic contract.
 * - Account 1 (platform, ETS_PLATFORM_KEY) calls `ETSChannelBeacon.update`. The
 *   beacon is `onlyOwner` and its owner is the platform address, so the call
 *   reverts if account 1 is not the beacon owner.
 */
const ETSChannelProfileUpgradeModule = buildModule("ETSChannelProfileUpgrade", (m) => {
  const channelBeaconAddress = m.getParameter("channelBeaconAddress");
  const beaconOwner = m.getAccount(1);

  const channelImplementation = m.contract("ETSChannel", []);
  const channelBeacon = m.contractAt("ETSChannelBeacon", channelBeaconAddress);

  // Serialize after the logic deployment: 1 transaction per batch on L2.
  m.call(channelBeacon, "update", [channelImplementation], {
    from: beaconOwner,
    after: [channelImplementation],
  });

  return { channelBeacon, channelImplementation };
}) as any;

export default ETSChannelProfileUpgradeModule;
