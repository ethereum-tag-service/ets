import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import { parseEther } from "viem";
import { DEFAULT_SETTINGS } from "../../config/settings.js";
import ETSAccessControlsModule from "./ETSAccessControls.js";
import ETSTargetModule from "./ETSTarget.js";
import ETSTokenModule from "./ETSToken.js";

/**
 * Ignition module for deploying ETS Core with UUPS proxy pattern
 *
 * This is a Layer 4b module - the central ETS contract that depends on:
 * - ETSAccessControls (via other dependencies)
 * - ETSToken (Layer 3)
 * - ETSTarget (Layer 2)
 *
 * This is the most complex dependency resolution in the system
 */
const ETSCoreModule = buildModule("ETSCore", (m) => {
  // Import all dependencies - Ignition will resolve the dependency graph
  const { token, accessControls } = m.useModule(ETSTokenModule);
  const { target } = m.useModule(ETSTargetModule);

  // Get fee configuration parameters (defaults from settings.ts)
  const taggingFee = m.getParameter("taggingFee", parseEther(DEFAULT_SETTINGS.TAGGING_FEE));
  const targetDataFee = m.getParameter("targetDataFee", parseEther(DEFAULT_SETTINGS.TARGET_DATA_FEE));

  // Deploy the ETS Core implementation contract
  // Serialize: wait for Token proxy to avoid parallel tx nonce issues on L2
  const etsCoreImplementation = m.contract("ETS", [], { after: [token] });

  // Deploy UUPS proxy with initialization
  const initializeCalldata = m.encodeFunctionCall(etsCoreImplementation, "initialize", [
    accessControls, // IETSAccessControls _etsAccessControls
    token, // IETSToken _etsToken
    target, // IETSTarget _etsTarget
    taggingFee, // uint256 _taggingFee
    targetDataFee, // uint256 _targetDataFee
  ]);

  const etsCoreProxy = m.contract("ERC1967Proxy", [etsCoreImplementation, initializeCalldata], {
    id: "ETSCoreProxy",
  });

  return {
    etsCore: etsCoreProxy,
    implementation: etsCoreImplementation,
    // Expose all dependencies for comprehensive access
    token,
    target,
    accessControls,
  };
}) as any;

export default ETSCoreModule;
