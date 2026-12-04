import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";
import ETSChannelFactoryModule from "./ETSChannelFactory.js";
import WETHModule from "./WETH.js";

/**
 * Localhost router deployment with mock settlement dependencies so the full
 * singleton shape can be exercised without relying on live Base contracts.
 */
const ChannelApiSettlementRouterLocalModule = buildModule("ChannelApiSettlementRouterLocal", (m) => {
  const { weth } = m.useModule(WETHModule);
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
  const swapPathHash = m.getParameter("swapPathHash");

  const mockUsdc = m.contract("MockUSDCWithAuthorization", [], { after: [weth] });
  const mockSwapRouter02 = m.contract("MockSwapRouter02", [], { after: [mockUsdc] });
  const settlementRouter = m.contract(
    "ChannelApiSettlementRouter",
    [owner, mockUsdc, weth, mockSwapRouter02, channelApiPolicyPlugin, swapPathHash],
    { after: [mockSwapRouter02, channelApiPolicyPlugin] },
  );

  return {
    settlementRouter,
    mockUsdc,
    mockSwapRouter02,
    weth,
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

export default ChannelApiSettlementRouterLocalModule;
