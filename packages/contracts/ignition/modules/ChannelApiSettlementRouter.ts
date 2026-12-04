import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import ETSChannelFactoryModule from "./ETSChannelFactory.js";

/**
 * Deploy the per-chain Channel API settlement router against the already-pinned
 * public-chain settlement dependencies for that network.
 */
const ChannelApiSettlementRouterModule = buildModule("ChannelApiSettlementRouter", (m) => {
  const {
    channelFactory,
    channelBeacon,
    channelImplementation,
    channelApiPolicyPlugin,
    taggerGatePlugin,
    channelFeePlugin,
    pluginDefaults,
    etsCore,
    token,
    target,
    accessControls,
  } = m.useModule(ETSChannelFactoryModule);

  const owner = m.getParameter("owner");
  const usdc = m.getParameter("usdc");
  const weth = m.getParameter("weth");
  const swapRouter = m.getParameter("swapRouter");
  const swapPathHash = m.getParameter("swapPathHash");

  const settlementRouter = m.contract(
    "ChannelApiSettlementRouter",
    [owner, usdc, weth, swapRouter, channelApiPolicyPlugin, swapPathHash],
    { after: [channelApiPolicyPlugin] },
  );

  return {
    settlementRouter,
    channelFactory,
    channelBeacon,
    channelImplementation,
    channelApiPolicyPlugin,
    taggerGatePlugin,
    channelFeePlugin,
    pluginDefaults,
    etsCore,
    token,
    target,
    accessControls,
  };
}) as any;

export default ChannelApiSettlementRouterModule;
