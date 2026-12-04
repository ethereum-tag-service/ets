import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

/**
 * Ignition module for upgrading ETSToken to ETSTokenUpgrade
 *
 * Deploys the test upgrade implementation (ETSTokenUpgrade from UUPSTesting.sol)
 * and calls upgradeTo on the existing proxy to point to it.
 */
const ETSTokenUpgradeModule = buildModule("ETSTokenUpgrade", (m) => {
  // Get the proxy address from parameters
  const proxyAddress = m.getParameter("proxyAddress");

  // Deploy the new ETSTokenUpgrade implementation (test contract)
  // This deploys the test upgrade contract from contracts/test/UUPSTesting.sol
  const newImplementation = m.contract("ETSTokenUpgrade", [], {
    id: "ETSTokenUpgradeImplementation",
  });

  // Get reference to the existing proxy
  const proxy = m.contractAt("ETSToken", proxyAddress);

  // Perform the upgrade by calling upgradeTo on the proxy
  m.call(proxy, "upgradeTo", [newImplementation], {
    id: "UpgradeCall",
  });

  // Return both the upgraded proxy (now with new implementation) and new implementation
  return {
    upgradedProxy: proxy,
    newImplementation,
  };
}) as any;

export default ETSTokenUpgradeModule;
