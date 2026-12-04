import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import ETSAccessControlsModule from "./ETSAccessControls.js";
import ETSTargetModule from "./ETSTarget.js";

/**
 * Ignition module for deploying ETSToken with UUPS proxy pattern
 *
 * This is a Layer 3 module - depends on:
 * - ETSAccessControls (Layer 1 via Layer 2)
 *
 * Clanker config is set post-deployment via setClankerConfig() or
 * during upgrade via initializeV2ClankerConfig(). This module does NOT
 * set Clanker config — use parameters files for chain-specific values.
 */
const ETSTokenModule = buildModule("ETSToken", (m) => {
  // Import dependencies
  const { accessControls } = m.useModule(ETSAccessControlsModule);
  const { target } = m.useModule(ETSTargetModule);

  // Get configuration parameters (with sensible defaults)
  const tagMinStringLength = m.getParameter("tagMinStringLength", 2);
  const tagMaxStringLength = m.getParameter("tagMaxStringLength", 32);

  // Deploy the ETSToken implementation contract
  // Serialize: wait for Target proxy to avoid parallel tx nonce issues on L2
  const tokenImplementation = m.contract("ETSToken", [], { after: [target] });

  // Deploy UUPS proxy with initialization
  const initializeCalldata = m.encodeFunctionCall(tokenImplementation, "initialize", [
    accessControls, // IETSAccessControls _etsAccessControls
    tagMinStringLength, // uint256 _tagMinStringLength
    tagMaxStringLength, // uint256 _tagMaxStringLength
  ]);

  const tokenProxy = m.contract("ERC1967Proxy", [tokenImplementation, initializeCalldata], {
    id: "ETSTokenProxy",
  });

  return {
    token: tokenProxy,
    implementation: tokenImplementation,
    // Expose dependencies for other modules
    accessControls,
  };
}) as any;

export default ETSTokenModule;
