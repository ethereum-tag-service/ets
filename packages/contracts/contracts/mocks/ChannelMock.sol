// SPDX-License-Identifier: MIT
/* solhint-disable no-empty-blocks */
pragma solidity ^0.8.10;

import { IETS } from "../interfaces/IETS.sol";
import { IETSToken } from "../interfaces/IETSToken.sol";
import { IETSTarget } from "../interfaces/IETSTarget.sol";
import { IETSChannel } from "../channels/interfaces/IETSChannel.sol";
import { ERC165 } from "@openzeppelin/contracts/utils/introspection/ERC165.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Pausable } from "@openzeppelin/contracts/security/Pausable.sol";

abstract contract ChannelMock is ERC165, IETSChannel, Ownable, Pausable {
    /// @notice Address and interface for ETS Core.
    IETS public ets;

    /// @notice Address and interface for ETS Token
    IETSToken public etsToken;

    /// @notice Address and interface for ETS Target.
    IETSTarget public etsTarget;

    // Public constants

    /// @notice machine name for this target tagger.
    string public constant NAME = "ChannelMock";
    bytes4 public constant IID_IETSCHANNEL = type(IETSChannel).interfaceId;

    // Public variables

    /// @notice Address that built this smart contract.
    address payable public creator;

    constructor(
        IETS _ets,
        IETSToken _etsToken,
        IETSTarget _etsTarget,
        address payable _creator,
        address payable _owner
    ) {
        ets = _ets;
        etsToken = _etsToken;
        etsTarget = _etsTarget;
        creator = _creator;
        transferOwnership(_owner);
    }

    // ============ OWNER INTERFACE ============

    function pause() public onlyOwner {
        _pause();
    }

    function unpause() public onlyOwner {
        _unpause();
    }

    function changeOwner(address _newOwner) public whenPaused {}

    // ============ PUBLIC INTERFACE ============

    function getOrCreateTagIds(string[] calldata _tags) public payable returns (uint256[] memory _tagIds) {}

    function computeTaggingFee(
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) public pure returns (uint256, uint256, uint256) {
        return (0, 0, 0);
    }

    // ============ PUBLIC VIEW FUNCTIONS ============

    function supportsInterface(bytes4 interfaceId) public view virtual override(ERC165, IETSChannel) returns (bool) {
        return interfaceId == IID_IETSCHANNEL || super.supportsInterface(interfaceId);
    }

    function isPaused() public view returns (bool) {}

    function getChannelName() public pure returns (string memory) {
        return NAME;
    }

    function getCreator() public view returns (address payable) {}

    function getOwner() public view returns (address payable) {}

    // ============ PLUGIN STUBS ============

    function installPlugin(address, HookType) external {}
    function removePlugin(address) external {}
    function reorderPlugins(HookType, address[] calldata) external {}
    function setPluginsEnabled(bool) external {}
    function setPluginConfig(address, bytes32) external {}
    function getInstalledPlugins(HookType) external view returns (address[] memory) {}
    function isPluginInstalled(address) external view returns (bool) {}
    function pluginsEnabled() external view returns (bool) {}
    function getPluginConfig(address) external view returns (bytes32) {}
}
