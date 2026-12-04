// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IFeePlugin } from "../interfaces/IFeePlugin.sol";
import { IETSChannelPlugin } from "../interfaces/IETSChannelPlugin.sol";
import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IERC165 } from "@openzeppelin/contracts/utils/introspection/IERC165.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";

/**
 * @title ChannelFeePlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Default fee plugin with configurable per-tag fee and recipient per channel.
 *
 * @dev Singleton contract deployed once per chain, shared by all channels.
 * Per-channel configuration is stored in mappings keyed by channel address.
 *
 * Default: feePerTag = 0 (free), recipient = channel owner (resolved on-the-fly).
 * Fee plugins are SKIPPED for REMOVE actions (enforced by channel dispatch, not by plugin).
 */
contract ChannelFeePlugin is ERC165, IFeePlugin {
    mapping(address => uint256) public feePerTag;
    mapping(address => address payable) public feeRecipient;
    mapping(address => uint256) public totalCollected;

    // ============ EVENTS ============

    event FeePerTagChanged(address indexed channel, uint256 feePerTag);
    event FeeRecipientChanged(address indexed channel, address recipient);
    event FeeCollected(address indexed channel, address indexed tagger, uint256 amount, address recipient);

    // ============ ERRORS ============

    error CallerNotChannelOwner();
    error ETHTransferFailed();

    // ============ MODIFIERS ============

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    // ============ FEE PLUGIN ============

    function computeAdditionalFee(
        address _channel,
        address,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction
    ) external view override returns (uint256) {
        return feePerTag[_channel] * _rawInput.tagStrings.length;
    }

    function collectFee(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) external payable override {
        if (msg.value == 0) return;

        // Checks-effects-interactions: update state before external call
        totalCollected[_channel] += msg.value;

        address payable recipient = getEffectiveRecipient(_channel);
        (bool success, ) = recipient.call{ value: msg.value }("");
        if (!success) revert ETHTransferFailed();

        emit FeeCollected(_channel, _tagger, msg.value, recipient);
    }

    // ============ ADMIN FUNCTIONS ============

    function setFeePerTag(address _channel, uint256 _feePerTag) external onlyChannelOwner(_channel) {
        feePerTag[_channel] = _feePerTag;
        emit FeePerTagChanged(_channel, _feePerTag);
    }

    function setFeeRecipient(address _channel, address payable _recipient) external onlyChannelOwner(_channel) {
        feeRecipient[_channel] = _recipient;
        emit FeeRecipientChanged(_channel, _recipient);
    }

    // ============ VIEW HELPERS ============

    function getEffectiveRecipient(address _channel) public view returns (address payable) {
        address payable recipient = feeRecipient[_channel];
        if (recipient == address(0)) {
            return IETSChannel(_channel).getOwner();
        }
        return recipient;
    }

    // ============ PLUGIN METADATA ============

    function pluginName() external pure override returns (string memory) {
        return "ChannelFeePlugin";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "0.0.1";
    }

    function supportsInterface(bytes4 interfaceId) public view override(ERC165, IERC165) returns (bool) {
        return
            interfaceId == type(IFeePlugin).interfaceId ||
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }

    receive() external payable {}
}
