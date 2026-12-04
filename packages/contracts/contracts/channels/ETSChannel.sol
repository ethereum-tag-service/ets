// SPDX-License-Identifier: MIT

/**
 * @title ETS Channel
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Upgradeable beacon proxy contract pointed to by ETSChannelBeacon.sol
 */

pragma solidity ^0.8.10;

import { IETS } from "../interfaces/IETS.sol";
import { IETSToken } from "../interfaces/IETSToken.sol";
import { IETSTarget } from "../interfaces/IETSTarget.sol";
import { IETSChannel } from "./interfaces/IETSChannel.sol";
import { IChannelApiPolicy } from "./interfaces/IChannelApiPolicy.sol";
import { IETSAccessControls } from "../interfaces/IETSAccessControls.sol";
import { ETSChannelPluginStorage } from "./libraries/ETSChannelPluginStorage.sol";
import { ETSChannelPluginLib } from "./libraries/ETSChannelPluginLib.sol";

import { Initializable } from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import { ReentrancyGuardUpgradeable } from "@openzeppelin/contracts-upgradeable/security/ReentrancyGuardUpgradeable.sol";
import { ERC165Upgradeable } from "@openzeppelin/contracts-upgradeable/utils/introspection/ERC165Upgradeable.sol";
import { OwnableUpgradeable } from "@openzeppelin/contracts-upgradeable/access/OwnableUpgradeable.sol";
import { PausableUpgradeable } from "@openzeppelin/contracts-upgradeable/security/PausableUpgradeable.sol";
import { ECDSA } from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";

contract ETSChannel is
    IETSChannel,
    Initializable,
    ERC165Upgradeable,
    OwnableUpgradeable,
    PausableUpgradeable,
    ReentrancyGuardUpgradeable
{
    using ETSChannelPluginLib for ETSChannelPluginStorage.PluginData;
    using ECDSA for bytes32;

    uint16 private constant AUTHORIZED_REQUEST_VERSION = 1;
    uint16 private constant DELEGATION_VERSION = 1;
    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant AUTHORIZED_TAG_REQUEST_TYPEHASH = keccak256(
        "AuthorizedTagRequest(uint16 requestVersion,address channel,uint8 action,uint8 attributionModeClaim,address tagger,bytes32 inputsHash,uint256 maxTotalFeeWei,uint256 deadline,uint256 chainId,bytes32 clientRequestId,uint64 policyRevision)"
    );
    bytes32 private constant DELEGATION_TYPEHASH =
        keccak256("Delegation(uint16 version,address tagger,address channel,uint256 validUntil,uint256 epoch,uint256 chainId)");
    bytes32 private constant ETS_CHANNEL_DOMAIN_NAME_HASH = keccak256("ETSChannel");
    bytes32 private constant POLICY_PLUGIN_DOMAIN_NAME_HASH = keccak256("ChannelApiPolicyPlugin");
    bytes32 private constant EIP712_VERSION_HASH = keccak256("1");

    /// @dev Address and interface for ETS Core.
    IETS public ets;

    /// @dev Address and interface for ETS Token
    IETSToken public etsToken;

    /// @dev Address and interface for ETS Target.
    IETSTarget public etsTarget;

    /// @dev Address and interface for ETS Access Controls.
    IETSAccessControls public etsAccessControls;

    /// @dev Singleton Channel API policy contract used by the unified authorized path.
    IChannelApiPolicy public channelApiPolicy;

    // Public constants
    string public constant NAME = "ETS Channel";
    string public constant VERSION = "0.1.0";
    bytes4 public constant IID_IETSCHANNEL = type(IETSChannel).interfaceId;

    /// @notice Maximum length of the channel URL, in bytes.
    uint256 public constant MAX_CHANNEL_URL_BYTES = 200;

    /// @notice Maximum length of the channel description, in bytes.
    uint256 public constant MAX_CHANNEL_DESCRIPTION_BYTES = 160;

    // Public variables

    /// @notice Address that built this smart contract.
    address payable public creator;

    /// @dev Public name for Channel instance.
    string public channelName;

    /// @dev Public URL for Channel instance. Empty when not set.
    string public channelUrl;

    /// @dev Public description for Channel instance. Empty when not set.
    string public channelDescription;

    /// Modifiers
    modifier onlyChannelAdmin() {
        if (!(_msgSender() == owner() || etsAccessControls.isChannelAdmin(_msgSender()))) {
            revert CallerNotChannelAdmin(_msgSender());
        }
        _;
    }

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
        IETSChannel.DefaultPlugin[] memory _defaultPlugins,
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
        transferOwnership(_owner);
        _initializePlugins(_defaultPlugins);
        if (address(_channelApiPolicy) != address(0)) {
            _configureChannelApiPolicy(_channelApiPolicy);
        }
    }

    /// @dev Installs default plugins during initialization. When the array is
    /// non-empty, each plugin is installed via the storage library (which validates
    /// ERC-165 support) and `pluginsEnabled` is set to true. An empty array is a
    /// no-op, leaving plugins disabled.
    function _initializePlugins(IETSChannel.DefaultPlugin[] memory _defaultPlugins) private {
        if (_defaultPlugins.length == 0) return;

        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        for (uint256 i; i < _defaultPlugins.length; ++i) {
            $.installPlugin(_defaultPlugins[i].plugin, _defaultPlugins[i].hookType);
        }
        $.pluginsEnabled = true;
        emit PluginsEnabledChanged(true);
    }

    // ============ OWNER INTERFACE ============

    /// @inheritdoc IETSChannel
    function pause() public onlyChannelAdmin {
        _pause();
        emit ChannelPauseToggledByOwner(address(this));
    }

    /// @inheritdoc IETSChannel
    function unpause() public onlyChannelAdmin {
        // Check that channel is not paused by platform.
        if (etsAccessControls.isChannelLocked(address(this))) revert UnpausingNotPermitted();
        _unpause();
        emit ChannelPauseToggledByOwner(address(this));
    }

    /// @inheritdoc IETSChannel
    function changeOwner(address _newOwner) public whenPaused onlyOwner {
        // Note: ETSAccessControls.changeChannelOwner() validates that new owner doesn't already have a channel
        etsAccessControls.changeChannelOwner(owner(), _newOwner);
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

    /// @inheritdoc IETSChannel
    function setChannelApiPolicy(IChannelApiPolicy _channelApiPolicy) external onlyOwner {
        if (address(_channelApiPolicy) == address(0)) revert ChannelApiPolicyCannotBeZero();
        _configureChannelApiPolicy(_channelApiPolicy);
    }

    /// @inheritdoc IETSChannel
    function setChannelProfile(string calldata _channelUrl, string calldata _channelDescription) external onlyOwner {
        if (bytes(_channelUrl).length > MAX_CHANNEL_URL_BYTES) {
            revert ChannelUrlTooLong(bytes(_channelUrl).length, MAX_CHANNEL_URL_BYTES);
        }
        if (bytes(_channelDescription).length > MAX_CHANNEL_DESCRIPTION_BYTES) {
            revert ChannelDescriptionTooLong(bytes(_channelDescription).length, MAX_CHANNEL_DESCRIPTION_BYTES);
        }
        channelUrl = _channelUrl;
        channelDescription = _channelDescription;
        emit ChannelProfileSet(_channelUrl, _channelDescription);
    }

    // ============ PUBLIC INTERFACE ============

    /// @inheritdoc IETSChannel
    function deposit() external payable {
        if (msg.value == 0) revert AmountCannotBeZero();
        emit ChannelFunded(msg.sender, msg.value);
    }

    function quoteAuthorizedRequest(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload
    ) external view returns (AuthorizedTagQuote memory quote) {
        _validateStaticRequest(request, payload);
        IETS.TaggingAction action = _parseAction(request.action);
        IETS.AttributionMode attributionMode = _parseAttributionModeClaim(request.attributionModeClaim);
        return _quoteAuthorizedRequest(action, request.tagger, attributionMode, payload);
    }

    /// @inheritdoc IETSChannel
    function applyTags(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth
    ) external payable whenNotPaused nonReentrant {
        _executeAuthorizedRequest(request, payload, auth, IETS.TaggingAction.APPEND);
    }

    /// @inheritdoc IETSChannel
    function replaceTags(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth
    ) external payable whenNotPaused nonReentrant {
        _executeAuthorizedRequest(request, payload, auth, IETS.TaggingAction.REPLACE);
    }

    /// @inheritdoc IETSChannel
    function removeTags(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth
    ) external payable whenNotPaused nonReentrant {
        _executeAuthorizedRequest(request, payload, auth, IETS.TaggingAction.REMOVE);
    }

    /// @inheritdoc IETSChannel
    function getOrCreateTagIds(
        string[] calldata _tags
    ) public payable whenNotPaused returns (uint256[] memory _tagIds) {
        // First let's derive tag IDs for the tagStrings.
        uint256[] memory tagIds = new uint256[](_tags.length);
        for (uint256 i; i < _tags.length; ++i) {
            // for new TAGs msg.sender is logged as "creator" and this contract is "channel"
            tagIds[i] = ets.getOrCreateTagId(_tags[i], payable(msg.sender));
        }
        return tagIds;
    }

    /// @inheritdoc IETSChannel
    function createAndMintTagCoin(
        string calldata _tag
    ) external payable whenNotPaused nonReentrant returns (address coinAddress) {
        uint256 tagId = ets.getOrCreateTagId(_tag, payable(msg.sender));
        return ets.mintTagCoin{ value: msg.value }(tagId, msg.sender);
    }

    /// @inheritdoc IETSChannel
    function mintTagCoin(
        uint256 _tagId
    ) external payable whenNotPaused nonReentrant returns (address coinAddress) {
        return ets.mintTagCoin{ value: msg.value }(_tagId, msg.sender);
    }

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
    function getChannelUrl() public view returns (string memory) {
        return channelUrl;
    }

    /// @inheritdoc IETSChannel
    function getChannelDescription() public view returns (string memory) {
        return channelDescription;
    }

    /// @inheritdoc IETSChannel
    function getCreator() public view returns (address payable) {
        return creator;
    }

    /// @inheritdoc IETSChannel
    function computeTaggingFee(
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) public view returns (uint256 protocolFee, uint256 pluginFee, uint256 totalFee) {
        (protocolFee, ) = ets.computeTaggingFeeFromRawInput(_rawInput, address(this), msg.sender, _action);

        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        pluginFee = $.computePluginFeeTotal(_rawInput, msg.sender, _action);

        totalFee = protocolFee + pluginFee;
    }

    function getBalance() public view returns (uint256) {
        return address(this).balance;
    }

    // ============ PLUGIN MANAGEMENT ============

    /// @inheritdoc IETSChannel
    function installPlugin(address plugin, HookType hookType) external onlyOwner {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        $.installPlugin(plugin, hookType);
    }

    /// @inheritdoc IETSChannel
    function removePlugin(address plugin) external onlyOwner {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        $.removePlugin(plugin);
    }

    /// @inheritdoc IETSChannel
    function reorderPlugins(HookType hookType, address[] calldata newOrder) external onlyOwner {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        $.reorderPlugins(hookType, newOrder);
    }

    /// @inheritdoc IETSChannel
    function setPluginsEnabled(bool enabled) external onlyOwner {
        ETSChannelPluginStorage.layout().pluginsEnabled = enabled;
        emit PluginsEnabledChanged(enabled);
    }

    /// @inheritdoc IETSChannel
    function setPluginConfig(address plugin, bytes32 config) external onlyOwner {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        if (!$.installed[plugin]) revert PluginNotInstalled(plugin);
        $.pluginConfig[plugin] = config;
        emit PluginConfigChanged(plugin, config);
    }

    // ============ PLUGIN VIEW FUNCTIONS ============

    /// @inheritdoc IETSChannel
    function getInstalledPlugins(HookType hookType) external view returns (address[] memory) {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        return $.getPluginArray(hookType);
    }

    /// @inheritdoc IETSChannel
    function isPluginInstalled(address plugin) external view returns (bool) {
        return ETSChannelPluginStorage.layout().installed[plugin];
    }

    /// @inheritdoc IETSChannel
    function pluginsEnabled() external view returns (bool) {
        return ETSChannelPluginStorage.layout().pluginsEnabled;
    }

    /// @inheritdoc IETSChannel
    function getPluginConfig(address plugin) external view returns (bytes32) {
        return ETSChannelPluginStorage.layout().pluginConfig[plugin];
    }

    // ============ INTERNAL FUNCTIONS ============

    function _configureChannelApiPolicy(IChannelApiPolicy _channelApiPolicy) internal {
        if (address(_channelApiPolicy) == address(channelApiPolicy)) {
            if (!_channelApiPolicy.isInstalled(address(this))) {
                _channelApiPolicy.install(address(this));
            }
            return;
        }

        channelApiPolicy = _channelApiPolicy;
        _channelApiPolicy.install(address(this));
        emit ChannelApiPolicySet(address(_channelApiPolicy));
    }

    function _executeAuthorizedRequest(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload,
        AuthorizationBundle calldata auth,
        IETS.TaggingAction _expectedAction
    ) internal {
        _validateStaticRequest(request, payload);

        IETS.TaggingAction action = _parseAction(request.action);
        if (action != _expectedAction) revert RequestActionMismatch(uint8(_expectedAction), request.action);

        IETS.AttributionMode requestedMode = _parseAttributionModeClaim(request.attributionModeClaim);
        if (address(channelApiPolicy) == address(0)) revert ChannelApiPolicyNotConfigured();

        (IChannelApiPolicy.FundingMode fundingMode, bool implicitSelf) = _resolveFundingMode(request, auth);
        IETS.AttributionMode resolvedMode = _resolveAttributionMode(request, auth, implicitSelf);
        if (resolvedMode != requestedMode) revert SignatureInvalid();

        AuthorizedTagQuote memory quote = _quoteAuthorizedRequest(action, request.tagger, resolvedMode, payload);
        if (quote.totalFeeWei > request.maxTotalFeeWei) {
            revert RequestFeeCeilingExceeded(quote.totalFeeWei, request.maxTotalFeeWei);
        }
        if (quote.totalFeeWei > address(this).balance) {
            revert InsufficientFunds(quote.totalFeeWei, address(this).balance);
        }

        channelApiPolicy.validateAndConsume(
            address(this),
            _hashAuthorizedTagRequest(request),
            IChannelApiPolicy.AttributionMode(uint8(resolvedMode)),
            fundingMode,
            request.policyRevision,
            quote.totalFeeWei,
            quote.recordCount,
            quote.maxTagsPerRecordSeen,
            quote.totalTags
        );

        for (uint256 i; i < payload.inputs.length; ++i) {
            _dispatchAuthorizedAction(action, payload.inputs[i], request.tagger, resolvedMode);
        }
    }

    function _dispatchAuthorizedAction(
        IETS.TaggingAction action,
        IETS.TaggingRecordRawInput calldata input,
        address payable tagger,
        IETS.AttributionMode resolvedMode
    ) internal {
        if (action == IETS.TaggingAction.APPEND) {
            _applyTags(input, tagger, true, resolvedMode);
        } else if (action == IETS.TaggingAction.REPLACE) {
            _replaceTags(input, tagger, true, resolvedMode);
        } else {
            _removeTags(input, tagger, true, resolvedMode);
        }
    }

    function _validateStaticRequest(
        AuthorizedTagRequest calldata request,
        TagExecutionPayload calldata payload
    ) internal view {
        if (request.requestVersion != AUTHORIZED_REQUEST_VERSION) {
            revert UnsupportedRequestVersion(request.requestVersion);
        }
        _parseAction(request.action);
        _parseAttributionModeClaim(request.attributionModeClaim);
        if (request.channel != address(this)) revert RequestChannelMismatch(address(this), request.channel);
        if (request.chainId != block.chainid) revert RequestChainIdMismatch(block.chainid, request.chainId);
        if (block.timestamp > request.deadline) revert RequestExpired(request.deadline, block.timestamp);

        bytes32 expectedInputsHash = _hashPayload(payload);
        if (request.inputsHash != expectedInputsHash) {
            revert InputsHashMismatch(expectedInputsHash, request.inputsHash);
        }
    }

    function _resolveFundingMode(
        AuthorizedTagRequest calldata request,
        AuthorizationBundle calldata auth
    ) internal view returns (IChannelApiPolicy.FundingMode fundingMode, bool implicitSelf) {
        if (_msgSender() == request.tagger && auth.requestSignature.length == 0) {
            return (IChannelApiPolicy.FundingMode.DIRECT, true);
        }

        if (channelApiPolicy.isRouterSubmitter(address(this), _msgSender())) {
            return (IChannelApiPolicy.FundingMode.ROUTER, false);
        }

        uint64 routerValidUntil = channelApiPolicy.routerSubmitterValidUntil(address(this), _msgSender());
        if (routerValidUntil != 0 && uint256(routerValidUntil) < block.timestamp && auth.requestSignature.length == 0) {
            revert SubmitterExpired(_msgSender(), routerValidUntil, uint64(block.timestamp));
        }

        if (auth.requestSignature.length > 0) {
            // Honor the router-submitter kill switch in sponsored mode too. We reach this point
            // only when isRouterSubmitter returned false; if the submitter still has a non-expired
            // router entry, it must be emergency-disabled (the only remaining cause).
            if (routerValidUntil != 0 && uint256(routerValidUntil) >= block.timestamp) {
                revert SubmitterEmergencyDisabled(_msgSender(), address(this));
            }
            return (IChannelApiPolicy.FundingMode.SPONSORED, false);
        }

        revert SubmitterNotAuthorized(_msgSender());
    }

    function _resolveAttributionMode(
        AuthorizedTagRequest calldata request,
        AuthorizationBundle calldata auth,
        bool implicitSelf
    ) internal view returns (IETS.AttributionMode attributionMode) {
        if (implicitSelf) {
            return IETS.AttributionMode.IMPLICIT_SELF;
        }

        if (auth.requestSignature.length == 0) revert SignatureInvalid();

        address recoveredSigner = _recoverOrRevert(_hashAuthorizedTagRequest(request), auth.requestSignature);
        if (recoveredSigner == request.tagger) {
            return IETS.AttributionMode.SELF;
        }

        uint64 signerValidUntil = channelApiPolicy.signerValidUntil(address(this), recoveredSigner);
        if (signerValidUntil == 0) revert SignerNotAuthorized(recoveredSigner);
        if (uint256(signerValidUntil) < block.timestamp) {
            revert SignerExpired(recoveredSigner, signerValidUntil, uint64(block.timestamp));
        }

        if (auth.delegationSignature.length > 0) {
            _verifyDelegation(request, auth);
            return IETS.AttributionMode.DELEGATED;
        }

        return IETS.AttributionMode.ASSERTED;
    }

    function _verifyDelegation(AuthorizedTagRequest calldata request, AuthorizationBundle calldata auth) internal view {
        if (auth.delegation.version != DELEGATION_VERSION) revert UnsupportedDelegationVersion(auth.delegation.version);
        if (auth.delegation.tagger != request.tagger || auth.delegation.channel != request.channel) {
            revert DelegationInvalid();
        }
        if (auth.delegation.chainId != block.chainid) revert DelegationInvalid();
        if (block.timestamp > auth.delegation.validUntil) {
            revert DelegationExpired(auth.delegation.validUntil, block.timestamp);
        }

        uint256 liveEpoch = channelApiPolicy.taggerEpoch(request.tagger);
        if (auth.delegation.epoch != liveEpoch) {
            revert DelegationEpochMismatch(request.tagger, auth.delegation.epoch, liveEpoch);
        }

        address recoveredTagger = _recoverOrRevert(
            _hashDelegation(address(channelApiPolicy), auth.delegation),
            auth.delegationSignature
        );
        if (recoveredTagger != request.tagger) revert DelegationInvalid();
    }

    function _quoteAuthorizedRequest(
        IETS.TaggingAction _action,
        address _tagger,
        IETS.AttributionMode _attributionMode,
        TagExecutionPayload calldata payload
    ) internal view returns (AuthorizedTagQuote memory quote) {
        if (payload.inputs.length == 0) revert IETS.NoTagsSupplied();

        (uint256 protocolFeeWei, uint32 recordCount, uint32 totalTags, uint32 maxTagsPerRecordSeen) = ets
            .quoteTaggingRequestFromRawInput(payload.inputs, address(this), _tagger, _action, _attributionMode);
        uint256 pluginFeeWei = 0;

        for (uint256 i; i < payload.inputs.length; ++i) {
            IETS.TaggingRecordRawInput calldata input = payload.inputs[i];
            if (input.tagStrings.length == 0) revert IETS.NoTagsSupplied();
            pluginFeeWei += _computePluginFeeTotal(input, _tagger, _action);
        }

        quote.recordCount = recordCount;
        quote.totalTags = totalTags;
        quote.maxTagsPerRecordSeen = maxTagsPerRecordSeen;
        quote.protocolFeeWei = protocolFeeWei;
        quote.pluginFeeWei = pluginFeeWei;
        quote.totalFeeWei = protocolFeeWei + pluginFeeWei;
    }

    function _computePluginFeeTotal(
        IETS.TaggingRecordRawInput calldata input,
        address tagger,
        IETS.TaggingAction action
    ) internal view returns (uint256) {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();
        return $.computePluginFeeTotal(input, tagger, action);
    }

    function _parseAction(uint8 action) internal pure returns (IETS.TaggingAction) {
        if (action > uint8(IETS.TaggingAction.REMOVE)) revert InvalidAction(action);
        return IETS.TaggingAction(action);
    }

    function _parseAttributionModeClaim(uint8 attributionModeClaim) internal pure returns (IETS.AttributionMode) {
        if (attributionModeClaim > uint8(IETS.AttributionMode.IMPLICIT_SELF)) {
            revert InvalidAttributionModeClaim(attributionModeClaim);
        }
        return IETS.AttributionMode(attributionModeClaim);
    }

    function _hashPayload(TagExecutionPayload calldata payload) internal pure returns (bytes32) {
        return keccak256(abi.encode(payload));
    }

    function _hashAuthorizedTagRequest(AuthorizedTagRequest calldata request) internal pure returns (bytes32) {
        bytes32 domainSeparator = _domainSeparator(ETS_CHANNEL_DOMAIN_NAME_HASH, request.chainId, request.channel);
        bytes32 structHash = keccak256(
            abi.encode(
                AUTHORIZED_TAG_REQUEST_TYPEHASH,
                request.requestVersion,
                request.channel,
                request.action,
                request.attributionModeClaim,
                request.tagger,
                request.inputsHash,
                request.maxTotalFeeWei,
                request.deadline,
                request.chainId,
                request.clientRequestId,
                request.policyRevision
            )
        );

        return _hashTypedData(domainSeparator, structHash);
    }

    function _hashDelegation(address policy, Delegation calldata delegation) internal pure returns (bytes32) {
        bytes32 domainSeparator = _domainSeparator(POLICY_PLUGIN_DOMAIN_NAME_HASH, delegation.chainId, policy);
        bytes32 structHash = keccak256(
            abi.encode(
                DELEGATION_TYPEHASH,
                delegation.version,
                delegation.tagger,
                delegation.channel,
                delegation.validUntil,
                delegation.epoch,
                delegation.chainId
            )
        );

        return _hashTypedData(domainSeparator, structHash);
    }

    function _domainSeparator(
        bytes32 nameHash,
        uint256 chainId,
        address verifyingContract
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(EIP712_DOMAIN_TYPEHASH, nameHash, EIP712_VERSION_HASH, chainId, verifyingContract));
    }

    function _hashTypedData(bytes32 domainSeparator, bytes32 structHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }

    function _recoverOrRevert(bytes32 digest, bytes calldata signature) internal pure returns (address recovered) {
        ECDSA.RecoverError error;
        (recovered, error) = ECDSA.tryRecover(digest, signature);
        if (error != ECDSA.RecoverError.NoError || recovered == address(0)) {
            revert SignatureInvalid();
        }
    }

    function _applyTags(
        IETS.TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        bool _runHooks,
        IETS.AttributionMode _attributionMode
    ) internal {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();

        // Phase 1: Access control (external calls, but no ETH spent)
        if (_runHooks) $.dispatchPreHooks(_rawInput, _tagger, IETS.TaggingAction.APPEND);

        // Phase 2: Compute ALL fees upfront. Always ask ETS Core: the protocol
        // fee includes the target-data fee, which ETS requires exactly even
        // when the tagging fee is zero or the append adds no new tags.
        (uint256 protocolFee, ) = ets.computeTaggingFeeFromRawInput(
            _rawInput,
            address(this),
            _tagger,
            IETS.TaggingAction.APPEND
        );
        uint256[] memory pluginFees;
        uint256 totalPluginFee = 0;
        if (_runHooks) {
            (pluginFees, totalPluginFee) = $.computePluginFees(_rawInput, _tagger, IETS.TaggingAction.APPEND);
        }

        // Phase 3: Validate total balance BEFORE any ETH transfers
        uint256 totalRequired = protocolFee + totalPluginFee;
        if (totalRequired > 0 && address(this).balance < totalRequired) {
            revert InsufficientFunds(totalRequired, address(this).balance);
        }

        // Phase 4: Send protocol fee to ETS Core
        ets.applyTagsWithRawInputAndMode{ value: protocolFee }(_rawInput, _tagger, address(this), _attributionMode);

        // Phase 5: Distribute precomputed plugin fees (no recomputation)
        if (_runHooks) $.distributePluginFees(_rawInput, _tagger, IETS.TaggingAction.APPEND, pluginFees);

        // Phase 6: After hooks
        if (_runHooks) $.dispatchAfterHooks(_rawInput, _tagger, IETS.TaggingAction.APPEND);
    }

    function _replaceTags(
        IETS.TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        bool _runHooks,
        IETS.AttributionMode _attributionMode
    ) internal {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();

        // Phase 1: Access control
        if (_runHooks) $.dispatchPreHooks(_rawInput, _tagger, IETS.TaggingAction.REPLACE);

        // Phase 2: Compute ALL fees upfront (tagging fee plus any target-data fee).
        (uint256 protocolFee, ) = ets.computeTaggingFeeFromRawInput(
            _rawInput,
            address(this),
            _tagger,
            IETS.TaggingAction.REPLACE
        );
        uint256[] memory pluginFees;
        uint256 totalPluginFee = 0;
        if (_runHooks) {
            (pluginFees, totalPluginFee) = $.computePluginFees(_rawInput, _tagger, IETS.TaggingAction.REPLACE);
        }

        // Phase 3: Validate total balance BEFORE any ETH transfers
        uint256 totalRequired = protocolFee + totalPluginFee;
        if (totalRequired > 0 && address(this).balance < totalRequired) {
            revert InsufficientFunds(totalRequired, address(this).balance);
        }

        // Phase 4: Send protocol fee to ETS Core
        ets.replaceTagsWithRawInputAndMode{ value: protocolFee }(_rawInput, _tagger, address(this), _attributionMode);

        // Phase 5: Distribute precomputed plugin fees
        if (_runHooks) $.distributePluginFees(_rawInput, _tagger, IETS.TaggingAction.REPLACE, pluginFees);

        // Phase 6: After hooks
        if (_runHooks) $.dispatchAfterHooks(_rawInput, _tagger, IETS.TaggingAction.REPLACE);
    }

    function _removeTags(
        IETS.TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        bool _runHooks,
        IETS.AttributionMode _attributionMode
    ) internal {
        ETSChannelPluginStorage.PluginData storage $ = ETSChannelPluginStorage.layout();

        if (_runHooks) $.dispatchPreHooks(_rawInput, _tagger, IETS.TaggingAction.REMOVE);

        // Removing tags is free, but a non-empty envelope owes the target-data
        // fee, which ETS Core requires exactly. That is the whole REMOVE fee
        // (computeTaggingFeeFromRawInput would add nothing else), so read the
        // scalar directly and skip the per-tag lookups.
        uint256 protocolFee = _rawInput.targetDataVersion != 0 ? ets.targetDataFee() : 0;
        if (protocolFee > 0 && address(this).balance < protocolFee) {
            revert InsufficientFunds(protocolFee, address(this).balance);
        }

        ets.removeTagsWithRawInputAndMode{ value: protocolFee }(_rawInput, _tagger, address(this), _attributionMode);

        if (_runHooks) $.dispatchAfterHooks(_rawInput, _tagger, IETS.TaggingAction.REMOVE);
    }

    /* solhint-disable */
    receive() external payable {}

    fallback() external payable {}
    /* solhint-enable */

    /**
     * @dev This empty reserved space is put in place to allow future versions to add new
     * variables without shifting down storage in the inheritance chain.
     * See https://docs.openzeppelin.com/contracts/4.x/upgradeable#storage_gaps
     *
     * `channelUrl` and `channelDescription` (v0.1.0) took the first two slots of the
     * original 49-slot gap.
     */
    uint256[47] private __gap;
}
