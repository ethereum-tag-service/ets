// SPDX-License-Identifier: MIT

/**
 * @title IETSChannel
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Minimum interface required for ETS Channel proxy.
 */

pragma solidity ^0.8.10;

import { IETS } from "../../interfaces/IETS.sol";
import { IChannelApiPolicy } from "./IChannelApiPolicy.sol";

interface IETSChannel {
    // ============ ENUMS ============

    enum HookType {
        ACCESS_GATE,
        FEE,
        BEFORE,
        AFTER
    }

    // ============ STRUCTS ============

    struct DefaultPlugin {
        address plugin;
        HookType hookType;
    }

    struct TagExecutionPayload {
        IETS.TaggingRecordRawInput[] inputs;
    }

    struct AuthorizedTagRequest {
        uint16 requestVersion;
        address channel;
        uint8 action;
        uint8 attributionModeClaim;
        address payable tagger;
        bytes32 inputsHash;
        uint256 maxTotalFeeWei;
        uint256 deadline;
        uint256 chainId;
        bytes32 clientRequestId;
        uint64 policyRevision;
    }

    struct Delegation {
        uint16 version;
        address tagger;
        address channel;
        uint256 validUntil;
        uint256 epoch;
        uint256 chainId;
    }

    struct AuthorizationBundle {
        bytes requestSignature;
        Delegation delegation;
        bytes delegationSignature;
    }

    struct AuthorizedTagQuote {
        uint256 protocolFeeWei;
        uint256 pluginFeeWei;
        uint256 totalFeeWei;
        uint32 recordCount;
        uint32 totalTags;
        uint32 maxTagsPerRecordSeen;
    }

    // ============ ERRORS ============

    error CallerNotChannelAdmin(address caller);
    error UnpausingNotPermitted();
    error InsufficientFunds(uint256 required, uint256 available);
    error InsufficientBalance();
    error ETHTransferFailed();
    error AddressCannotBeZero();
    error AmountCannotBeZero();
    error ChannelApiPolicyNotConfigured();
    error ChannelApiPolicyCannotBeZero();
    error UnsupportedRequestVersion(uint16 version);
    error UnsupportedDelegationVersion(uint16 version);
    error InvalidAction(uint8 action);
    error InvalidAttributionModeClaim(uint8 attributionModeClaim);
    error RequestChannelMismatch(address expected, address actual);
    error RequestActionMismatch(uint8 expected, uint8 actual);
    error RequestChainIdMismatch(uint256 expected, uint256 actual);
    error RequestExpired(uint256 deadline, uint256 currentTimestamp);
    error InputsHashMismatch(bytes32 expected, bytes32 actual);
    error RequestFeeCeilingExceeded(uint256 totalFeeWei, uint256 maxTotalFeeWei);
    error SignatureInvalid();
    error SubmitterNotAuthorized(address submitter);
    error SubmitterExpired(address submitter, uint64 validUntil, uint64 currentTimestamp);
    error SubmitterEmergencyDisabled(address submitter, address channel);
    error SignerNotAuthorized(address signer);
    error SignerExpired(address signer, uint64 validUntil, uint64 currentTimestamp);
    error DelegationInvalid();
    error DelegationExpired(uint256 validUntil, uint256 currentTimestamp);
    error DelegationEpochMismatch(address tagger, uint256 expected, uint256 actual);
    /// @notice Thrown when the channel URL is longer than the maximum, in bytes.
    error ChannelUrlTooLong(uint256 length, uint256 maxLength);
    /// @notice Thrown when the channel description is longer than the maximum, in bytes.
    error ChannelDescriptionTooLong(uint256 length, uint256 maxLength);

    /// @notice Thrown when attempting to install a plugin that is already installed.
    error PluginAlreadyInstalled(address plugin);
    /// @notice Thrown when attempting to remove or configure a plugin that is not installed.
    error PluginNotInstalled(address plugin);
    /// @notice Thrown when a plugin does not support the required ERC-165 interface for its hook type.
    error PluginInterfaceNotSupported(address plugin, HookType hookType);
    /// @notice Thrown when the new order array length does not match the current plugin array length.
    error PluginArrayLengthMismatch(HookType hookType);
    /// @notice Thrown when an access gate plugin denies a tagger.
    error AccessGateDenied(address plugin, address tagger);
    /// @notice Thrown when a duplicate address is found in a reorder array.
    error DuplicateInReorder();

    /**
     * @dev Emitted when an IETSChannel contract is paused/unpaused by owner.
     *
     * @param channelAddress Address of channel contract.
     */
    event ChannelPauseToggledByOwner(address channelAddress);

    /**
     * @dev Emitted when an IETSChannel contract has changed owners.
     *
     * @param channelAddress Address of channel contract.
     */
    event ChannelOwnerChanged(address channelAddress);

    /**
     * @dev Emitted when ETH is withdrawn from the channel by the owner.
     *
     * @param to Address that received the ETH.
     * @param amount Amount of ETH withdrawn.
     */
    event ETHWithdrawn(address indexed to, uint256 amount);
    event ChannelFunded(address indexed funder, uint256 amount);
    event ChannelApiPolicySet(address indexed policy);

    /**
     * @dev Emitted when the owner sets the channel URL and description.
     * Carries both values as stored. An empty string means the value is cleared.
     *
     * @param channelUrl URL of the channel.
     * @param channelDescription Description of the channel.
     */
    event ChannelProfileSet(string channelUrl, string channelDescription);

    /// @dev Emitted when a plugin is installed on this channel.
    event PluginInstalled(address indexed plugin, HookType indexed hookType);
    /// @dev Emitted when a plugin is removed from this channel.
    event PluginRemoved(address indexed plugin, HookType indexed hookType);
    /// @dev Emitted when plugins are reordered for a hook type.
    event PluginsReordered(HookType indexed hookType);
    /// @dev Emitted when the global plugins-enabled flag is toggled.
    event PluginsEnabledChanged(bool enabled);
    /// @dev Emitted when a plugin's configuration is changed.
    event PluginConfigChanged(address indexed plugin, bytes32 config);
    /// @dev Emitted when an after-action plugin reverts (silent failure).
    event AfterActionPluginFailed(address indexed plugin, bytes reason);

    // ============ OWNER INTERFACE ============

    /**
     * @notice Pause this channel contract.
     * @dev This function can only be called by the owner when the contract is unpaused.
     */
    function pause() external;

    /**
     * @notice Unpause this channel contract.
     * @dev This function can only be called by the owner when the contract is paused.
     */
    function unpause() external;

    /**
     * @notice Transfer this contract to a new owner.
     *
     * @dev This function can only be called by the owner when the contract is paused.
     *
     * @param newOwner Address of the new contract owner.
     */
    function changeOwner(address newOwner) external;

    /**
     * @notice Withdraw excess ETH from the channel.
     *
     * @dev Only channel owner can withdraw. Channels hold ETH to pay tagging fees
     * on behalf of taggers. This allows recovery of any excess ETH.
     *
     * @param to Address to send ETH to.
     * @param amount Amount of ETH to withdraw.
     */
    function withdrawETH(address payable to, uint256 amount) external;

    /**
     * @notice Configure the singleton Channel API policy contract for this channel.
     *
     * @dev Intended for upgrades/backfill before factory auto-wiring lands.
     * Setting a non-zero policy also installs per-channel policy state on the singleton.
     *
     * @param policy Address of the ChannelApiPolicyPlugin singleton.
     */
    function setChannelApiPolicy(IChannelApiPolicy policy) external;

    /**
     * @notice Set the URL and description of this channel.
     *
     * @dev Only the channel owner can call this. Both values are replaced together.
     * An empty string clears a value. Lengths are measured in bytes: the URL is at
     * most 200 bytes and the description at most 160 bytes. The URL format is not
     * validated. Callable while the channel is paused.
     *
     * @param channelUrl URL of the channel.
     * @param channelDescription Description of the channel.
     */
    function setChannelProfile(string calldata channelUrl, string calldata channelDescription) external;

    // ============ PUBLIC VIEW FUNCTIONS ============

    /**
     * @notice Broadcast support for IETSChannel interface to external contracts.
     *
     * @dev ETSCore will only add channel contracts that implement IETSChannel interface.
     * Your implementation should broadcast that it implements IETSChannel interface.
     *
     * @return boolean: true if this contract implements the interface defined by
     * `interfaceId`
     */
    function supportsInterface(bytes4 interfaceId) external view returns (bool);

    /**
     * @notice Check whether this contract has been paused by the owner.
     *
     * @dev Pause functionality should be provided by OpenZeppelin Pausable utility.
     * @return boolean: true for paused; false for not paused.
     */
    function isPaused() external view returns (bool);

    /**
     * @notice Returns address of an IETSChannel contract owner.
     *
     * @return address of contract owner.
     */
    function getOwner() external view returns (address payable);

    /**
     * @notice Returns human readable name for this IETSChannel contract.
     *
     * @return name of the Channel contract as a string.
     */
    function getChannelName() external view returns (string memory);

    /**
     * @notice Returns the URL of this IETSChannel contract.
     *
     * @return URL of the Channel contract as a string. Empty when not set.
     */
    function getChannelUrl() external view returns (string memory);

    /**
     * @notice Returns the description of this IETSChannel contract.
     *
     * @return description of the Channel contract as a string. Empty when not set.
     */
    function getChannelDescription() external view returns (string memory);

    /**
     * @notice Returns address of an IETSChannel contract creator.
     *
     * @return address of the creator of the Channel contract.
     */
    function getCreator() external view returns (address payable);

    /**
     * @notice Return the configured Channel API policy singleton for this channel.
     */
    function channelApiPolicy() external view returns (IChannelApiPolicy);

    /**
     * @notice Fund the channel with ETH for protocol and plugin fees.
     */
    function deposit() external payable;

    /**
     * @notice Deterministically quote the fee and request-size envelope for an
     * authorized Channel API request under current channel and ETS state.
     */
    function quoteAuthorizedRequest(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload
    ) external view returns (AuthorizedTagQuote memory quote);

    /**
     * @notice Apply tags through the unified authorized Channel API path.
     */
    function applyTags(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth
    ) external payable;

    /**
     * @notice Replace tags through the unified authorized Channel API path.
     */
    function replaceTags(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth
    ) external payable;

    /**
     * @notice Remove tags through the unified authorized Channel API path.
     */
    function removeTags(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth
    ) external payable;

    /**
     * @notice Get or create TAGs from tag strings.
     *
     * Combo function that accepts tag strings and returns corresponding TAG ID if it exists,
     * or if it doesn't exist, creates a new TAG and then returns corresponding ID.
     *
     * Only ETS Publisher contracts may call this function.
     *
     * @param _tags Array of tag strings.
     * @return _tagIds Array of sequential TAG IDs.
     */
    function getOrCreateTagIds(string[] calldata _tags) external payable returns (uint256[] memory _tagIds);

    /**
     * @notice Create (if needed) and mint a TAG coin in a single transaction.
     *
     * Combines getOrCreateTagId(_tag) and mintTagCoin(tagId). The caller is credited
     * as both creator (for new TAGs) and minter.
     *
     * @param _tag Tag string.
     * @return coinAddress Deployed Clanker ERC-20 coin address.
     */
    function createAndMintTagCoin(string calldata _tag) external payable returns (address coinAddress);

    /**
     * @notice Mint a TAG coin for an existing tag.
     *
     * Permissionless — any caller can invoke. The caller is attributed as the minter.
     *
     * @param _tagId Sequential TAG ID.
     * @return coinAddress Deployed Clanker ERC-20 coin address.
     */
    function mintTagCoin(uint256 _tagId) external payable returns (address coinAddress);

    /**
     * @notice Compute the total fee (protocol + plugin) for a tagging action.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _action Integer representing action to be performed according to enum TaggingAction.
     *
     * @return protocolFee The base protocol tagging fee.
     * @return pluginFee The sum of all fee plugin charges.
     * @return totalFee The combined protocol + plugin fee.
     */
    function computeTaggingFee(
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view returns (uint256 protocolFee, uint256 pluginFee, uint256 totalFee);

    // ============ PLUGIN MANAGEMENT ============

    /**
     * @notice Install a plugin for a specific hook type on this channel.
     * @dev Only callable by channel owner. Validates ERC-165 interface support.
     * @param plugin Address of the plugin contract.
     * @param hookType The hook type slot to install the plugin into.
     */
    function installPlugin(address plugin, HookType hookType) external;

    /**
     * @notice Remove an installed plugin from this channel.
     * @dev Only callable by channel owner. Searches all hook type arrays.
     * @param plugin Address of the plugin contract to remove.
     */
    function removePlugin(address plugin) external;

    /**
     * @notice Reorder plugins within a specific hook type array.
     * @dev Only callable by channel owner. newOrder must contain the same plugins, no duplicates.
     * @param hookType The hook type whose plugin array to reorder.
     * @param newOrder The new ordering of plugin addresses.
     */
    function reorderPlugins(HookType hookType, address[] calldata newOrder) external;

    /**
     * @notice Enable or disable all plugin hooks on this channel.
     * @dev Only callable by channel owner. When disabled, all hook dispatch is skipped.
     * @param enabled True to enable plugins, false to disable.
     */
    function setPluginsEnabled(bool enabled) external;

    /**
     * @notice Set an arbitrary 32-byte configuration value for an installed plugin.
     * @dev Only callable by channel owner. Plugin must be installed.
     * @param plugin Address of the plugin contract.
     * @param config The configuration value to store.
     */
    function setPluginConfig(address plugin, bytes32 config) external;

    // ============ PLUGIN VIEW FUNCTIONS ============

    /**
     * @notice Get all installed plugin addresses for a specific hook type.
     * @param hookType The hook type to query.
     * @return Array of plugin addresses in execution order.
     */
    function getInstalledPlugins(HookType hookType) external view returns (address[] memory);

    /**
     * @notice Check if a plugin is currently installed on this channel.
     * @param plugin Address of the plugin contract to check.
     * @return True if the plugin is installed.
     */
    function isPluginInstalled(address plugin) external view returns (bool);

    /**
     * @notice Check if plugin hooks are enabled on this channel.
     * @return True if plugins are enabled.
     */
    function pluginsEnabled() external view returns (bool);

    /**
     * @notice Get the stored configuration value for an installed plugin.
     * @param plugin Address of the plugin contract.
     * @return The 32-byte configuration value (zero if not set).
     */
    function getPluginConfig(address plugin) external view returns (bytes32);
}
