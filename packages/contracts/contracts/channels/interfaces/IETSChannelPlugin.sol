// SPDX-License-Identifier: MIT

/**
 * @title IETSChannelPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Base interface for all ETS channel plugins.
 *
 * @dev Every plugin must implement this interface along with ERC-165. Channels are
 * expected to validate supportsInterface(type(IETSChannelPlugin).interfaceId) during
 * plugin installation. Specialized plugin interfaces (IAccessGatePlugin, IFeePlugin,
 * etc.) extend this.
 */

pragma solidity ^0.8.10;

import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";

interface IETSChannelPlugin is IERC165 {
    /**
     * @notice Returns the human-readable name of this plugin.
     *
     * @return The plugin name string.
     */
    function pluginName() external view returns (string memory);

    /**
     * @notice Returns the semantic version of this plugin.
     *
     * @return The plugin version string (e.g. "0.0.1").
     */
    function pluginVersion() external view returns (string memory);
}
