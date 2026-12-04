// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../interfaces/IETS.sol";
import { IAccessGatePlugin } from "../channels/interfaces/IAccessGatePlugin.sol";
import { IETSChannelPlugin } from "../channels/interfaces/IETSChannelPlugin.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

contract MockAccessGatePlugin is ERC165, IAccessGatePlugin {
    bool public defaultAllowed;
    mapping(address => bool) public blockedTaggers;

    constructor(bool _defaultAllowed) {
        defaultAllowed = _defaultAllowed;
    }

    function setDefaultAllowed(bool _allowed) external {
        defaultAllowed = _allowed;
    }

    function setBlockedTagger(address _tagger, bool _blocked) external {
        blockedTaggers[_tagger] = _blocked;
    }

    function canTag(
        address,
        address _tagger,
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) external view override returns (bool _allowed) {
        if (blockedTaggers[_tagger]) return false;
        return defaultAllowed;
    }

    function pluginName() external pure override returns (string memory) {
        return "MockAccessGate";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "1.0.0";
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IAccessGatePlugin).interfaceId ||
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
