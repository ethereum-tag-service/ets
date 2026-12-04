// SPDX-License-Identifier: MIT
/* solhint-disable no-empty-blocks */
pragma solidity ^0.8.10;

import { IETS } from "../interfaces/IETS.sol";
import { IETSToken } from "../interfaces/IETSToken.sol";
import { IETSTarget } from "../interfaces/IETSTarget.sol";
import { IETSChannel } from "../channels/interfaces/IETSChannel.sol";
import { IChannelApiPolicy } from "../channels/interfaces/IChannelApiPolicy.sol";
import { IETSAccessControls } from "../interfaces/IETSAccessControls.sol";
import { UintArrayUtils } from "../libraries/UintArrayUtils.sol";

import { Initializable } from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import { ReentrancyGuardUpgradeable } from "@openzeppelin/contracts-upgradeable/security/ReentrancyGuardUpgradeable.sol";
import { ERC165Upgradeable } from "@openzeppelin/contracts-upgradeable/utils/introspection/ERC165Upgradeable.sol";
import { OwnableUpgradeable } from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import { PausableUpgradeable } from "@openzeppelin/contracts-upgradeable/security/PausableUpgradeable.sol";

/**
 * @title ETSChannelUpgradeTest.sol
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Test only contract for testing upgrading the implementation contract for the ETSChannel proxy beacon.
 * In the test suite, ETSChannel.sol is replaced with this contract using the update() function in ETSChannelBeacon.
 */
contract ETSChannelUpgradeTest is
    IETSChannel,
    Initializable,
    ERC165Upgradeable,
    OwnableUpgradeable,
    PausableUpgradeable,
    ReentrancyGuardUpgradeable
{
    using UintArrayUtils for uint256[];

    /// @dev Address and interface for ETS Core.
    IETS public ets;

    /// @dev Address and interface for ETS Token
    IETSToken public etsToken;

    /// @dev Address and interface for ETS Target.
    IETSTarget public etsTarget;

    /// @dev Address and interface for ETS Access Controls.
    IETSAccessControls public etsAccessControls;

    /// @dev Stub Channel API policy pointer for interface compatibility.
    IChannelApiPolicy public channelApiPolicy;

    // Public constants
    string public constant NAME = "ETS Channel";
    string public constant VERSION = "UPGRADE TEST";
    bytes4 public constant IID_IETSCHANNEL = type(IETSChannel).interfaceId;

    // Public variables

    /// @notice Address that built this smart contract.
    address payable public creator;

    /// @dev Public name for Channel instance.
    string public channelName;

    /// Modifiers

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(
        string memory _channelName,
        IETS _ets,
        IETSToken _etsToken,
        IETSTarget _etsTarget,
        IETSAccessControls _etsAccessControls,
        address payable _creator,
        address payable _owner,
        IETSChannel.DefaultPlugin[] memory,
        IChannelApiPolicy _channelApiPolicy
    ) public initializer {
        __Pausable_init();
        __Ownable_init();
        __ReentrancyGuard_init();
        channelName = _channelName;
        ets = _ets;
        etsToken = _etsToken;
        etsTarget = _etsTarget;
        etsAccessControls = _etsAccessControls;
        creator = _creator;
        channelApiPolicy = _channelApiPolicy;
        transferOwnership(_owner);
    }

    // ============ OWNER INTERFACE ============

    /// @inheritdoc IETSChannel
    function pause() public onlyOwner {
        _pause();
        emit ChannelPauseToggledByOwner(address(this));
    }

    /// @inheritdoc IETSChannel
    function unpause() public onlyOwner {
        _unpause();
        emit ChannelPauseToggledByOwner(address(this));
    }

    /// @inheritdoc IETSChannel
    function changeOwner(address _newOwner) public whenPaused {
        transferOwnership(_newOwner);
        emit ChannelOwnerChanged(address(this));
    }

    /// @inheritdoc IETSChannel
    function withdrawETH(address payable to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert AddressCannotBeZero();
        if (amount == 0) revert AmountCannotBeZero();
        if (amount > address(this).balance) revert InsufficientBalance();
        (bool success, ) = to.call{ value: amount }("");
        if (!success) revert ETHTransferFailed();
        emit ETHWithdrawn(to, amount);
    }

    function setChannelApiPolicy(IChannelApiPolicy _channelApiPolicy) external {
        channelApiPolicy = _channelApiPolicy;
    }

    // Channel profile stubs for interface compatibility. This stub stores no profile.
    function setChannelProfile(string calldata, string calldata) external {}
    function getChannelUrl() external pure returns (string memory) {}
    function getChannelDescription() external pure returns (string memory) {}

    // ============ PUBLIC INTERFACE ============

    function deposit() external payable {}
    function quoteAuthorizedRequest(
        AuthorizedTagRequest calldata,
        TagExecutionPayload calldata
    ) external pure returns (AuthorizedTagQuote memory quote) {
        return quote;
    }
    function applyTags(
        AuthorizedTagRequest calldata,
        TagExecutionPayload calldata,
        AuthorizationBundle calldata
    ) external payable whenNotPaused {}
    function replaceTags(
        AuthorizedTagRequest calldata,
        TagExecutionPayload calldata,
        AuthorizationBundle calldata
    ) external payable whenNotPaused {}
    function removeTags(
        AuthorizedTagRequest calldata,
        TagExecutionPayload calldata,
        AuthorizationBundle calldata
    ) external payable whenNotPaused {}

    /// @inheritdoc IETSChannel
    function getOrCreateTagIds(
        string[] calldata _tags
    ) public payable whenNotPaused returns (uint256[] memory _tagIds) {}

    // ============ PUBLIC VIEW FUNCTIONS ============

    function version() external view virtual returns (string memory) {
        return VERSION;
    }

    /// @inheritdoc ERC165Upgradeable
    function supportsInterface(
        bytes4 interfaceId
    ) public view virtual override(ERC165Upgradeable, IETSChannel) returns (bool) {
        return interfaceId == IID_IETSCHANNEL || super.supportsInterface(interfaceId);
    }

    /// @inheritdoc IETSChannel
    function isPaused() public view virtual returns (bool) {
        return paused();
    }

    /// @inheritdoc IETSChannel
    function getOwner() public view virtual returns (address payable) {
        return payable(owner());
    }

    /// @inheritdoc IETSChannel
    function getChannelName() public view returns (string memory) {
        return channelName;
    }

    /// @inheritdoc IETSChannel
    function getCreator() public view returns (address payable) {
        return creator;
    }

    /// @inheritdoc IETSChannel
    function computeTaggingFee(
        IETS.TaggingRecordRawInput calldata,
        IETS.TaggingAction
    ) public pure returns (uint256, uint256, uint256) {
        return (0, 0, 0);
    }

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

    function mintTagCoin(uint256) external payable returns (address) {}
    function createAndMintTagCoin(string calldata) external payable returns (address) {}

    // ============ INTERNAL FUNCTIONS ============

    function newFunction() public view virtual returns (bool) {
        return true;
    }
}
