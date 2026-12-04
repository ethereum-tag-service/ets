import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import ETSCoreModule from "./ETSCore.js";

/**
 * Ignition module for deploying ETSChannelFactory with Beacon Proxy pattern
 *
 * This is a Layer 5 module - depends on the complete ETS system:
 * - ETSAccessControls (via dependencies)
 * - ETSToken (Layer 3)
 * - ETSTarget (Layer 2)
 * - ETS Core (Layer 4)
 *
 * Also deploys default channel plugins (TaggerGatePlugin, ChannelFeePlugin)
 * and the ETSPluginDefaults registry so every new channel gets them automatically.
 */
const ETSChannelFactoryModule = buildModule("ETSChannelFactory", (m) => {
  // Import the complete ETS system dependencies
  const { etsCore, token, target, accessControls } = m.useModule(ETSCoreModule);

  // Platform address for beacon ownership — required, no default.
  const platformAddress = m.getParameter("platformAddress");

  // Deploy the ETSChannel implementation (logic contract for beacon)
  // Serialize: wait for ETS Core proxy to avoid parallel tx nonce issues on L2
  const channelImplementation = m.contract("ETSChannel", [], { after: [etsCore] });

  // Deploy the ETSChannelBeacon separately through Ignition to ensure proper bytecode
  const channelBeacon = m.contract("ETSChannelBeacon", [
    channelImplementation, // address _channelLogic
    platformAddress, // address _owner (explicit, AA-compatible)
  ]);

  // Deploy default channel plugins — chained linearly to keep 1 tx per batch on L2
  const taggerGatePlugin = m.contract("TaggerGatePlugin", [], { after: [channelBeacon] });
  const channelFeePlugin = m.contract("ChannelFeePlugin", [], { after: [taggerGatePlugin] });

  // Deploy the defaults registry
  const pluginDefaults = m.contract("ETSPluginDefaults", [], { after: [channelFeePlugin] });

  // Configure defaults: TaggerGatePlugin (ACCESS_GATE=0), ChannelFeePlugin (FEE=1)
  const setDefaults = m.call(pluginDefaults, "setDefaults", [
    [
      { plugin: taggerGatePlugin, hookType: 0 }, // ACCESS_GATE
      { plugin: channelFeePlugin, hookType: 1 }, // FEE
    ],
  ]);

  // Deploy the singleton Channel API policy before the factory so every new
  // beacon proxy can be born with the policy already wired.
  const channelApiPolicyPlugin = m.contract("ChannelApiPolicyPlugin", [], { after: [setDefaults] });

  // Deploy ETSChannelFactory — after policy deployment to keep 1 tx per batch on L2
  const channelFactory = m.contract(
    "ETSChannelFactory",
    [
      channelBeacon, // address _etsChannelBeacon
      accessControls, // IETSAccessControls _etsAccessControls
      etsCore, // IETS _ets
      token, // IETSToken _etsToken
      target, // IETSTarget _etsTarget
      pluginDefaults, // ETSPluginDefaults _pluginDefaults
      channelApiPolicyPlugin, // ChannelApiPolicyPlugin singleton
    ],
    { after: [channelApiPolicyPlugin] },
  );

  return {
    channelFactory,
    channelBeacon,
    channelImplementation,
    channelApiPolicyPlugin,
    taggerGatePlugin,
    channelFeePlugin,
    pluginDefaults,
    // Expose all system components
    etsCore,
    token,
    target,
    accessControls,
  };
}) as any;

export default ETSChannelFactoryModule;
