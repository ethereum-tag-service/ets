// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../interfaces/IETS.sol";
import { IBeforeActionPlugin } from "../channels/interfaces/IBeforeActionPlugin.sol";
import { IETSChannelPlugin } from "../channels/interfaces/IETSChannelPlugin.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

contract MockBeforeActionPlugin is ERC165, IBeforeActionPlugin {
    bool public shouldRevert;
    uint256 public callCount;

    constructor(bool _shouldRevert) {
        shouldRevert = _shouldRevert;
    }

    function setShouldRevert(bool _shouldRevert) external {
        shouldRevert = _shouldRevert;
    }

    function beforeAction(address, address, IETS.TaggingRecordRawInput calldata, IETS.TaggingAction) external override {
        ++callCount;
        // solhint-disable-next-line gas-custom-errors
        if (shouldRevert) revert("MockBeforeActionPlugin: reverted");
    }

    function pluginName() external pure override returns (string memory) {
        return "MockBeforeAction";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "1.0.0";
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IBeforeActionPlugin).interfaceId ||
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
