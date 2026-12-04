/**
 * Ignition parameters for the Channel API settlement router.
 *
 * Local chains deploy the mock-backed `ChannelApiSettlementRouterLocal` module;
 * every other network deploys the production `ChannelApiSettlementRouter`
 * module. deploy.ts writes the parameter file on every run, so it must emit
 * only the block for the module it deploys. Emitting both would re-add the
 * other network's block to a committed file on the next deploy and break
 * test/ignition-parameters-parity.test.ts.
 */

export const SETTLEMENT_ROUTER_MODULE = "ChannelApiSettlementRouter";
export const LOCAL_SETTLEMENT_ROUTER_MODULE = "ChannelApiSettlementRouterLocal";

interface SettlementRouterInputs {
  owner: string;
  usdc: string;
  weth9: string;
  uniswapV3SwapRouter: string;
  swapPathHash: string;
}

export function usesLocalSettlementRouter(network: string): boolean {
  return network === "localhost" || network === "hardhat";
}

/** Name of the settlement router module deployed on `network`. */
export function settlementRouterModule(network: string): string {
  return usesLocalSettlementRouter(network) ? LOCAL_SETTLEMENT_ROUTER_MODULE : SETTLEMENT_ROUTER_MODULE;
}

/** The single parameter block for the settlement router module deployed on `network`. */
export function settlementRouterParameters(
  network: string,
  { owner, usdc, weth9, uniswapV3SwapRouter, swapPathHash }: SettlementRouterInputs,
): Record<string, Record<string, string>> {
  if (usesLocalSettlementRouter(network)) {
    return { [LOCAL_SETTLEMENT_ROUTER_MODULE]: { owner, swapPathHash } };
  }

  return {
    [SETTLEMENT_ROUTER_MODULE]: { owner, usdc, weth: weth9, swapRouter: uniswapV3SwapRouter, swapPathHash },
  };
}
