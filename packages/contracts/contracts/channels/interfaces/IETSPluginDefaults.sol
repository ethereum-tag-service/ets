// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETSChannel } from "./IETSChannel.sol";

/// @title IETSPluginDefaults
/// @notice Interface for the protocol default plugins registry.
interface IETSPluginDefaults {
    function getDefaults() external view returns (IETSChannel.DefaultPlugin[] memory);
    function getDefaultsCount() external view returns (uint256);
}
