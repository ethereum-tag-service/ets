// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../interfaces/IETS.sol";
import { IFeePlugin } from "../channels/interfaces/IFeePlugin.sol";
import { IETSChannelPlugin } from "../channels/interfaces/IETSChannelPlugin.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

contract MockFeePlugin is ERC165, IFeePlugin {
    uint256 public feeAmount;
    uint256 public totalCollected;

    constructor(uint256 _feeAmount) {
        feeAmount = _feeAmount;
    }

    function setFeeAmount(uint256 _feeAmount) external {
        feeAmount = _feeAmount;
    }

    function computeAdditionalFee(
        address,
        address,
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) external view override returns (uint256 _additionalFee) {
        return feeAmount;
    }

    function collectFee(
        address,
        address,
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) external payable override {
        totalCollected += msg.value;
    }

    function pluginName() external pure override returns (string memory) {
        return "MockFeePlugin";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "1.0.0";
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IFeePlugin).interfaceId ||
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
