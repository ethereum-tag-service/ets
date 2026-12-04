import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Ignition module for upgrading ETS Core to V2
 *
 * V2 adds on-chain tag usage counter (tagAppliedInTaggingRecord mapping)
 * to eliminate the processor's dependency on the subgraph for tag promotion.
 */
const ETSCoreV2UpgradeModule = buildModule("ETSCoreV2Upgrade", (m) => {
  // Get the proxy address from parameters
  const proxyAddress = m.getParameter("proxyAddress");

  // Deploy the new implementation
  const newImplementation = m.contract("ETS", []);

  // Get reference to the existing proxy
  const proxy = m.contractAt("ETS", proxyAddress, { id: "ETSProxy" });

  // Perform the upgrade by calling upgradeTo on the proxy
  m.call(proxy, "upgradeTo", [newImplementation], {
    id: "UpgradeCall",
  });

  return {
    upgradedProxy: proxy,
    newImplementation,
  };
}) as any;

export default ETSCoreV2UpgradeModule;
