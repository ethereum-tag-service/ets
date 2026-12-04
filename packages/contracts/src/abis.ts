/**
 * @ethereum-tag-service/contracts/abis
 *
 * Contract ABIs for ETS protocol interaction.
 * ABIs are extracted from compiled Hardhat artifacts.
 *
 * Usage:
 *   import { ETSCoreABI } from "@ethereum-tag-service/contracts/abis";
 *   import { getContractABI } from "@ethereum-tag-service/contracts/abis";
 */

import ChannelApiPolicyPluginABI_JSON from "./abi-data/ChannelApiPolicyPlugin.abi.json";
import ChannelApiSettlementRouterABI_JSON from "./abi-data/ChannelApiSettlementRouter.abi.json";
import ETSCoreABI_JSON from "./abi-data/ETS.abi.json";
import ETSAccessControlsABI_JSON from "./abi-data/ETSAccessControls.abi.json";
import ETSChannelABI_JSON from "./abi-data/ETSChannel.abi.json";
import ETSChannelFactoryABI_JSON from "./abi-data/ETSChannelFactory.abi.json";
import ETSTargetABI_JSON from "./abi-data/ETSTarget.abi.json";
import ETSTokenABI_JSON from "./abi-data/ETSToken.abi.json";
import IChannelApiPolicyABI_JSON from "./abi-data/IChannelApiPolicy.abi.json";
import ISwapRouter02ABI_JSON from "./abi-data/ISwapRouter02.abi.json";
import IUSDCWithAuthorizationABI_JSON from "./abi-data/IUSDCWithAuthorization.abi.json";

export const ETSAccessControlsABI = ETSAccessControlsABI_JSON;
export const ETSTokenABI = ETSTokenABI_JSON;
export const ETSTargetABI = ETSTargetABI_JSON;
export const ETSCoreABI = ETSCoreABI_JSON;
export const ETSChannelABI = ETSChannelABI_JSON;
export const ETSChannelFactoryABI = ETSChannelFactoryABI_JSON;
export const ChannelApiPolicyPluginABI = ChannelApiPolicyPluginABI_JSON;
export const ChannelApiSettlementRouterABI = ChannelApiSettlementRouterABI_JSON;
export const IChannelApiPolicyABI = IChannelApiPolicyABI_JSON;
export const ISwapRouter02ABI = ISwapRouter02ABI_JSON;
export const IUSDCWithAuthorizationABI = IUSDCWithAuthorizationABI_JSON;

// Helper function to get ABI by contract name
export function getContractABI(contractName: string) {
  switch (contractName) {
    case "ETSAccessControls":
    case "accessControls":
      return ETSAccessControlsABI;
    case "ETSToken":
    case "token":
      return ETSTokenABI;
    case "ETSTarget":
    case "target":
      return ETSTargetABI;
    case "ETS":
    case "ETSCore":
    case "core":
      return ETSCoreABI;
    case "ETSChannel":
    case "channel":
      return ETSChannelABI;
    case "ETSChannelFactory":
    case "channelFactory":
      return ETSChannelFactoryABI;
    case "ChannelApiPolicyPlugin":
    case "channelApiPolicyPlugin":
      return ChannelApiPolicyPluginABI;
    case "ChannelApiSettlementRouter":
    case "channelApiSettlementRouter":
    case "settlementRouter":
      return ChannelApiSettlementRouterABI;
    case "IChannelApiPolicy":
    case "channelApiPolicy":
      return IChannelApiPolicyABI;
    case "ISwapRouter02":
    case "swapRouter02":
      return ISwapRouter02ABI;
    case "IUSDCWithAuthorization":
    case "usdcWithAuthorization":
      return IUSDCWithAuthorizationABI;
    default:
      throw new Error(`Unknown contract: ${contractName}`);
  }
}
