// SPDX-License-Identifier: MIT

/**
 * @title ETSToken
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice This is the core ETSToken.sol contract that governs the creation & management of
 * Ethereum Tag Service tags with Clanker ERC-20 coin integration.
 *
 * TAGs use a sequential ID system (1, 2, 3...) as the canonical identifier. The coin address
 * is set asynchronously after the TAG coin is deployed via Clanker SDK by the Temporal Processor.
 *
 * TAGs use a three-tier identifier system: originalInput ("#BiTCOin"), displayVersion ("#Bitcoin"),
 * and machineName ("bitcoin"). Only one TAG exists per normalized machine name regardless of case.
 */

pragma solidity ^0.8.10;

import { IETS } from "./interfaces/IETS.sol";
import { IETSAccessControls } from "./interfaces/IETSAccessControls.sol";
import { IETSToken } from "./interfaces/IETSToken.sol";
import { IClanker } from "./interfaces/IClanker.sol";
import { IClankerLpLockerFeeConversion } from "./interfaces/IClankerLpLockerFeeConversion.sol";
import { IETSChannel } from "./channels/interfaces/IETSChannel.sol";
import { StringHelpers } from "./helpers/StringHelpers.sol";
import { Strings } from "@openzeppelin/contracts/utils/Strings.sol";
import { ReentrancyGuardUpgradeable } from "@openzeppelin/contracts-upgradeable/security/ReentrancyGuardUpgradeable.sol";
import { PausableUpgradeable } from "@openzeppelin/contracts-upgradeable/security/PausableUpgradeable.sol";
import { UUPSUpgradeable } from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";

contract ETSToken is IETSToken, ReentrancyGuardUpgradeable, PausableUpgradeable, UUPSUpgradeable, StringHelpers {
    using Strings for uint256;
    IETS public ets;
    IETSAccessControls public etsAccessControls;

    // Public constants
    string public constant NAME = "ETS TAG Token";
    string public constant VERSION = "0.4.0";

    /**
     * Version History:
     * - 0.0.1: Initial deployment
     * - 0.1.0: Added totalTagsCreated counter; Updated TagCreated event signature (breaking change)
     * - 0.2.0: Sequential tag ID architecture; Removed ClankerAddressHelper dependency;
     *          Added setTagCoinAddress for async coin deployment; TagCoinDeployed event
     * - 0.3.0: Added an offchain-relay swap-reporting surface (removed in ets-ount.6)
     * - 0.4.0: Added Clanker config storage, setters, and v2 initializer
     */

    // Clanker deployment constants (match deployClankerDirectActivity.ts)
    uint24 private constant CLANKER_BASE_FEE = 10000;
    uint24 private constant CLANKER_MAX_LP_FEE = 50000;
    uint256 private constant CLANKER_REFERENCE_TICK_FILTER_PERIOD = 30;
    uint256 private constant CLANKER_RESET_PERIOD = 120;
    int24 private constant CLANKER_RESET_TICK_FILTER = 200;
    uint256 private constant CLANKER_FEE_CONTROL_NUMERATOR = 500000000;
    uint24 private constant CLANKER_DECAY_FILTER_BPS = 7500;
    int24 private constant CLANKER_TICK_IF_TOKEN0 = -230400;
    int24 private constant CLANKER_TICK_SPACING = 200;
    int24 private constant CLANKER_TICK_LOWER = -230400;
    int24 private constant CLANKER_TICK_UPPER = -120000;

    struct PoolKey {
        address currency0;
        address currency1;
        uint24 fee;
        int24 tickSpacing;
        address hooks;
    }

    struct Univ4EthDevBuyExtensionData {
        PoolKey pairedTokenPoolKey;
        uint128 pairedTokenAmountOutMinimum;
        address recipient;
    }

    // Public variables
    uint256 public tagMinStringLength;
    uint256 public tagMaxStringLength;

    // Tag counter - also serves as the next tag ID
    uint256 public totalTagsCreated;

    /// @dev Map of tag ID to TAG record (primary lookup).
    mapping(uint256 => Tag) public tagIdToTag;

    /// @dev Map of machine name hash to tag ID for quick lookup.
    mapping(bytes32 => uint256) public machineNameHashToTagId;

    /// @dev Map of coin address to tag ID for reverse lookup.
    mapping(address => uint256) public coinAddressToTagId;

    // Clanker configuration
    address public clankerFactory;
    address public clankerHook;
    address public clankerPairedToken;
    address public clankerLocker;
    address public clankerMevModule;

    // Role-based reward slots for LP fee distribution
    bytes32 public constant REWARD_ROLE_CREATOR = keccak256("CREATOR");
    bytes32 public constant REWARD_ROLE_MINTER = keccak256("MINTER");
    bytes32 public constant REWARD_ROLE_CHANNEL = keccak256("CHANNEL");
    bytes32 public constant REWARD_ROLE_PROTOCOL = keccak256("PROTOCOL");

    RewardSlot[] private _rewardSlots;
    address public clankerDevBuyExtension;

    /// Modifiers
    modifier onlyETSCore() {
        if (_msgSender() != address(ets)) revert CallerIsNotETSCore(_msgSender());
        _;
    }

    modifier onlyAdmin() {
        if (!etsAccessControls.isAdmin(_msgSender())) revert AccessDenied(_msgSender());
        _;
    }

    // ============ UUPS INTERFACE ============

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(
        IETSAccessControls _etsAccessControls,
        uint256 _tagMinStringLength,
        uint256 _tagMaxStringLength
    ) public initializer {
        __ReentrancyGuard_init();
        __Pausable_init();

        // Initialize ETSToken settings using public
        // functions so our subgraph can capture them.
        // To call them requires etsAccessControls being
        // set so we set that manually first.
        etsAccessControls = _etsAccessControls;
        setTagMinStringLength(_tagMinStringLength);
        setTagMaxStringLength(_tagMaxStringLength);
    }

    // solhint-disable-next-line
    function _authorizeUpgrade(address) internal override onlyAdmin {}

    // ============ OWNER INTERFACE ============

    /**
     * @notice Sets ETS core on the ETSToken contract so functions can be
     * restricted to ETS platform only.
     *
     * @param _ets Address of ETS contract.
     */
    function setETSCore(IETS _ets) public onlyAdmin {
        if (address(_ets) == address(0)) revert AddressCannotBeZero();
        ets = _ets;
        emit ETSCoreSet(address(ets));
    }

    /**
     * @notice Sets ETSAccessControls on the ETSToken contract function calls can be
     * restricted to ETS platform only. Note: Caller of this function must be deployer
     * or pre-set as admin of new contract.
     *
     * @param _accessControls Address of ETSAccessControls contract.
     */
    function setAccessControls(IETSAccessControls _accessControls) public onlyAdmin {
        if (address(_accessControls) == address(0)) revert AddressCannotBeZero();
        if (!_accessControls.isAdmin(_msgSender())) revert CallerNotAdminInNewContract(_msgSender());
        etsAccessControls = _accessControls;
        emit AccessControlsSet(address(etsAccessControls));
    }

    /**
     * @notice Pauses ETSToken contract.
     */
    function pause() public onlyAdmin whenNotPaused {
        _pause();
    }

    /**
     * @notice Unpauses ETSToken contract.
     */
    function unPause() public onlyAdmin whenPaused {
        _unpause();
    }

    /// @inheritdoc IETSToken
    function setTagMaxStringLength(uint256 _tagMaxStringLength) public onlyAdmin {
        tagMaxStringLength = _tagMaxStringLength;
        emit TagMaxStringLengthSet(_tagMaxStringLength);
    }

    /// @inheritdoc IETSToken
    function setTagMinStringLength(uint256 _tagMinStringLength) public onlyAdmin {
        tagMinStringLength = _tagMinStringLength;
        emit TagMinStringLengthSet(_tagMinStringLength);
    }

    /// @inheritdoc IETSToken
    function setClankerConfig(ClankerConfig calldata _config) external onlyAdmin {
        _setClankerConfig(_config);
    }

    /// @inheritdoc IETSToken
    function setClankerDevBuyExtension(address _extension) external onlyAdmin {
        clankerDevBuyExtension = _extension;
        emit ClankerDevBuyExtensionSet(_extension);
    }

    /// @inheritdoc IETSToken
    function setRewardSlots(RewardSlot[] calldata _slots) external onlyAdmin {
        _setRewardSlots(_slots);
    }

    /**
     * @notice Initialize Clanker config and reward slots for v2 upgrade.
     * @dev Use with upgradeToAndCall to avoid partial configuration windows.
     * @param _config Clanker configuration values.
     * @param _slots Reward slot configuration.
     */
    function initializeV2ClankerConfig(
        ClankerConfig calldata _config,
        RewardSlot[] calldata _slots
    ) external reinitializer(2) onlyAdmin {
        _setClankerConfig(_config);
        _setRewardSlots(_slots);
    }

    // ============ PUBLIC INTERFACE ============

    /**
     * @notice Get or create a TAG and return the full Tag struct.
     * @param _tag Tag string.
     * @param _channel Address of Channel contract calling ETS Core.
     * @param _creator Address credited with creating TAG.
     * @return tag The Tag struct.
     */
    function getOrCreateTag(
        string calldata _tag,
        address payable _channel,
        address payable _creator
    ) public returns (Tag memory tag) {
        string memory machineName = __lower(_tag);
        bytes32 machineNameHash = keccak256(bytes(machineName));
        uint256 tagId = machineNameHashToTagId[machineNameHash];

        if (tagId == 0) {
            tagId = createTag(_tag, _channel, _creator);
        }
        return tagIdToTag[tagId];
    }

    /// @inheritdoc IETSToken
    function getOrCreateTagId(
        string calldata _tag,
        address payable _channel,
        address payable _creator
    ) public returns (uint256 tagId) {
        string memory machineName = __lower(_tag);
        bytes32 machineNameHash = keccak256(bytes(machineName));
        tagId = machineNameHashToTagId[machineNameHash];

        if (tagId == 0) {
            tagId = createTag(_tag, _channel, _creator);
        }
        return tagId;
    }

    /// @inheritdoc IETSToken
    function createTag(
        string calldata _tag,
        address payable _channel,
        address payable _creator
    ) public nonReentrant onlyETSCore returns (uint256 tagId) {
        // Perform basic tag string validation.
        _assertTagIsValid(_tag);

        // Generate three-tier identifiers
        string memory originalInput = _tag;
        string memory machineName = __lower(_tag);
        string memory displayVersion = _formatDisplayVersion(_tag);

        // Check if TAG already exists
        bytes32 machineNameHash = keccak256(bytes(machineName));
        if (machineNameHashToTagId[machineNameHash] != 0) {
            revert TagAlreadyExists(machineName);
        }

        // Increment tag counter to get the new tag ID
        ++totalTagsCreated;
        tagId = totalTagsCreated;

        // Store TAG data in state (using sequential tag ID as key)
        // Note: coinAddress is address(0) until set by setTagCoinAddress()
        tagIdToTag[tagId] = Tag({
            tagId: tagId,
            originalInput: originalInput,
            displayVersion: displayVersion,
            machineName: machineName,
            coinAddress: address(0),
            creator: _creator,
            channel: _channel,
            timestamp: block.timestamp
        });

        // Quick lookup mapping
        machineNameHashToTagId[machineNameHash] = tagId;

        // Emit event (no coin address - that comes later via TagCoinDeployed)
        emit TagCreated(tagId, originalInput, displayVersion, machineName, _creator, _channel, block.timestamp);

        return tagId;
    }

    /// @inheritdoc IETSToken
    function mintTagCoin(
        uint256 _tagId,
        address _channel,
        address _minter
    ) external payable nonReentrant whenNotPaused onlyETSCore returns (address coinAddress) {
        if (_tagId == 0 || _tagId > totalTagsCreated) {
            revert InvalidTagId(_tagId);
        }

        Tag storage tag = tagIdToTag[_tagId];

        if (tag.coinAddress != address(0)) {
            revert CoinAddressAlreadySet(_tagId);
        }

        if (msg.value > 0 && clankerDevBuyExtension == address(0)) {
            revert ClankerDevBuyNotConfigured();
        }

        _assertClankerConfigured();

        IClanker.DeploymentConfig memory deploymentConfig = _buildDeploymentConfig(tag, _channel, _minter, msg.value);

        // Clanker.deployToken forwards full msg.value to DevBuy extension for initial swap.
        // Clanker reverts if extension swap fails; excess ETH is not returned.
        coinAddress = IClanker(clankerFactory).deployToken{ value: msg.value }(deploymentConfig);

        if (coinAddress == address(0)) {
            revert ClankerDeploymentFailed();
        }

        if (coinAddressToTagId[coinAddress] != 0) {
            revert CoinAddressAlreadyUsed(coinAddress, coinAddressToTagId[coinAddress]);
        }

        tag.coinAddress = coinAddress;
        coinAddressToTagId[coinAddress] = _tagId;

        emit TagCoinMinted(_tagId, coinAddress, _minter, tag.creator, _channel);
    }

    /// @inheritdoc IETSToken
    /// @dev Deprecated: Use mintTagCoin instead. Kept as emergency admin fallback.
    function setTagCoinAddress(uint256 _tagId, address _coinAddress) external onlyAdmin {
        // Validate coin address is non-zero
        if (_coinAddress == address(0)) {
            revert ZeroCoinAddress();
        }

        // Validate coin address isn't already assigned to another tag
        if (coinAddressToTagId[_coinAddress] != 0) {
            revert CoinAddressAlreadyUsed(_coinAddress, coinAddressToTagId[_coinAddress]);
        }

        // Validate tag ID
        if (_tagId == 0 || _tagId > totalTagsCreated) {
            revert InvalidTagId(_tagId);
        }

        // Ensure coin address hasn't already been set for this tag
        if (tagIdToTag[_tagId].coinAddress != address(0)) {
            revert CoinAddressAlreadySet(_tagId);
        }

        // Set the coin address
        tagIdToTag[_tagId].coinAddress = _coinAddress;

        // Create reverse lookup
        coinAddressToTagId[_coinAddress] = _tagId;

        // Emit event
        emit TagCoinDeployed(_tagId, _coinAddress);
    }

    // ============ INTERNAL HELPER FUNCTIONS ============

    function _buildDeploymentConfig(
        Tag storage tag,
        address _channel,
        address _minter,
        uint256 _msgValue
    ) internal view returns (IClanker.DeploymentConfig memory) {
        address channelOwner = _resolveChannelOwner(_channel);
        address platformAddress = etsAccessControls.getPlatformAddress();

        IClanker.TokenConfig memory tokenConfig = IClanker.TokenConfig({
            tokenAdmin: platformAddress,
            name: string(abi.encodePacked("TAG Coin: ", tag.displayVersion)),
            symbol: _buildTokenSymbol(tag.machineName),
            salt: keccak256(abi.encodePacked(tag.tagId)),
            image: "",
            metadata: "",
            context: _buildContext(tag.tagId, tag.machineName),
            originatingChainId: block.chainid
        });

        IClanker.PoolConfig memory poolConfig = IClanker.PoolConfig({
            hook: clankerHook,
            pairedToken: clankerPairedToken,
            tickIfToken0IsClanker: CLANKER_TICK_IF_TOKEN0,
            tickSpacing: CLANKER_TICK_SPACING,
            poolData: _encodePoolData()
        });

        IClanker.LockerConfig memory lockerConfig = _buildLockerConfig(tag.creator, _minter, channelOwner);

        IClanker.MevModuleConfig memory mevModuleConfig = IClanker.MevModuleConfig({
            mevModule: clankerMevModule,
            mevModuleData: new bytes(0)
        });

        IClanker.ExtensionConfig[] memory extensionConfigs =
            _msgValue > 0 ? new IClanker.ExtensionConfig[](1) : new IClanker.ExtensionConfig[](0);

        if (_msgValue > 0) {
            extensionConfigs[0] = IClanker.ExtensionConfig({
                extension: clankerDevBuyExtension,
                msgValue: _msgValue,
                extensionBps: 0,
                extensionData: _encodeDevBuyExtensionData(_minter)
            });
        }

        return IClanker.DeploymentConfig({
            tokenConfig: tokenConfig,
            poolConfig: poolConfig,
            lockerConfig: lockerConfig,
            mevModuleConfig: mevModuleConfig,
            extensionConfigs: extensionConfigs
        });
    }

    function _buildTokenSymbol(string memory machineName) internal pure returns (string memory) {
        bytes memory input = bytes(machineName);
        uint256 startIndex = 0;

        if (input.length > 0 && input[0] == 0x23) {
            startIndex = 1;
        }

        uint256 symbolLength = input.length > startIndex ? input.length - startIndex : 0;
        bytes memory symbolBytes = new bytes(symbolLength + 1);
        symbolBytes[0] = "$";

        for (uint256 i = 0; i < symbolLength; ++i) {
            bytes1 char = input[i + startIndex];
            if (char >= 0x61 && char <= 0x7A) {
                char = bytes1(uint8(char) - 32);
            }
            symbolBytes[i + 1] = char;
        }

        return string(symbolBytes);
    }

    function _buildContext(uint256 tagId, string memory machineName) internal pure returns (string memory) {
        return string(
            abi.encodePacked(
                "{\"interface\":\"ETS\",\"platform\":\"Ethereum Tag Service\",\"messageId\":\"",
                tagId.toString(),
                "\",\"id\":\"",
                machineName,
                "\"}"
            )
        );
    }

    function _encodePoolData() internal pure returns (bytes memory) {
        return
            abi.encode(
                CLANKER_BASE_FEE,
                CLANKER_MAX_LP_FEE,
                CLANKER_REFERENCE_TICK_FILTER_PERIOD,
                CLANKER_RESET_PERIOD,
                CLANKER_RESET_TICK_FILTER,
                CLANKER_FEE_CONTROL_NUMERATOR,
                CLANKER_DECAY_FILTER_BPS
            );
    }

    function _encodeDevBuyExtensionData(address _minter) internal pure returns (bytes memory) {
        PoolKey memory poolKey = PoolKey({
            currency0: address(0),
            currency1: address(0),
            fee: 0,
            tickSpacing: 0,
            hooks: address(0)
        });

        Univ4EthDevBuyExtensionData memory data = Univ4EthDevBuyExtensionData({
            pairedTokenPoolKey: poolKey,
            pairedTokenAmountOutMinimum: uint128(0),
            recipient: _minter
        });

        return abi.encode(data);
    }

    function _buildLockerConfig(
        address creator,
        address minter,
        address channelOwner
    ) internal view returns (IClanker.LockerConfig memory) {
        uint256 slotCount = _rewardSlots.length;
        address[] memory rewardAdmins = new address[](slotCount);
        address[] memory rewardRecipients = new address[](slotCount);
        uint16[] memory rewardBps = new uint16[](slotCount);

        address platformAddress = etsAccessControls.getPlatformAddress();

        for (uint256 i = 0; i < slotCount; ++i) {
            RewardSlot storage slot = _rewardSlots[i];
            address resolved = _resolveRewardRole(slot.role, creator, minter, channelOwner, platformAddress);
            if (resolved == address(0)) revert AddressCannotBeZero();
            rewardAdmins[i] = resolved;
            rewardRecipients[i] = resolved;
            rewardBps[i] = slot.bps;
        }

        int24[] memory tickLower = new int24[](1);
        int24[] memory tickUpper = new int24[](1);
        uint16[] memory positionBps = new uint16[](1);

        tickLower[0] = CLANKER_TICK_LOWER;
        tickUpper[0] = CLANKER_TICK_UPPER;
        positionBps[0] = 10_000;

        return
            IClanker.LockerConfig({
                locker: clankerLocker,
                rewardAdmins: rewardAdmins,
                rewardRecipients: rewardRecipients,
                rewardBps: rewardBps,
                tickLower: tickLower,
                tickUpper: tickUpper,
                positionBps: positionBps,
                lockerData: _buildLockerData(slotCount)
            });
    }

    function _resolveRewardRole(
        bytes32 role,
        address creator,
        address minter,
        address channelOwner,
        address platformAddress
    ) internal pure returns (address) {
        if (role == REWARD_ROLE_CREATOR) return creator;
        if (role == REWARD_ROLE_MINTER) return minter;
        if (role == REWARD_ROLE_CHANNEL) return channelOwner;
        if (role == REWARD_ROLE_PROTOCOL) return platformAddress;
        revert UnrecognizedRewardRole(role);
    }

    function _buildLockerData(uint256 recipientCount) internal pure returns (bytes memory) {
        IClankerLpLockerFeeConversion.FeeIn[] memory feePreference =
            new IClankerLpLockerFeeConversion.FeeIn[](recipientCount);

        for (uint256 i = 0; i < recipientCount; ++i) {
            feePreference[i] = IClankerLpLockerFeeConversion.FeeIn.Both;
        }

        return
            abi.encode(
                IClankerLpLockerFeeConversion.LpFeeConversionInfo({ feePreference: feePreference })
            );
    }

    function _resolveChannelOwner(address _channel) internal view returns (address) {
        if (_channel == address(0)) revert AddressCannotBeZero();
        // EOA channels (e.g., CHANNEL_ADMIN_ROLE addresses) have no code — treat as own owner
        if (_channel.code.length == 0) {
            return _channel;
        }
        // For contracts, getOwner() must succeed and return a non-zero address
        address payable owner = IETSChannel(_channel).getOwner();
        if (owner == address(0)) {
            revert AddressCannotBeZero();
        }
        return owner;
    }

    /**
     * @dev Generate canonical display format from input tag.
     * @param _input Tag string input.
     * @return displayVersion Canonical display format.
     */
    function _formatDisplayVersion(string memory _input) internal pure returns (string memory) {
        // For now, return input as-is. Can be enhanced later with title case logic.
        return _input;
    }

    function _assertClankerConfigured() internal view {
        if (
            clankerFactory == address(0) ||
            clankerHook == address(0) ||
            clankerPairedToken == address(0) ||
            clankerLocker == address(0) ||
            clankerMevModule == address(0) ||
            _rewardSlots.length == 0
        ) {
            revert ClankerNotConfigured();
        }
    }

    // ============ PUBLIC VIEW FUNCTIONS ============

    /// @inheritdoc IETSToken
    function tagExistsByString(string calldata _tag) public view returns (bool) {
        string memory machineName = __lower(_tag);
        bytes32 machineNameHash = keccak256(bytes(machineName));
        return machineNameHashToTagId[machineNameHash] != 0;
    }

    /// @inheritdoc IETSToken
    function tagExistsById(uint256 _tagId) public view returns (bool) {
        return _tagId > 0 && _tagId <= totalTagsCreated;
    }

    /// @inheritdoc IETSToken
    function tagExistsByCoinAddress(address _coinAddress) public view returns (bool) {
        return coinAddressToTagId[_coinAddress] != 0;
    }

    /// @inheritdoc IETSToken
    function getTagIdByString(string calldata _tag) public view returns (uint256) {
        string memory machineName = __lower(_tag);
        bytes32 machineNameHash = keccak256(bytes(machineName));
        return machineNameHashToTagId[machineNameHash];
    }

    /// @inheritdoc IETSToken
    function getTagByString(string calldata _tag) public view returns (Tag memory) {
        string memory machineName = __lower(_tag);
        bytes32 machineNameHash = keccak256(bytes(machineName));
        uint256 tagId = machineNameHashToTagId[machineNameHash];
        return tagIdToTag[tagId];
    }

    /// @inheritdoc IETSToken
    function getTagById(uint256 _tagId) public view returns (Tag memory) {
        return tagIdToTag[_tagId];
    }

    /// @inheritdoc IETSToken
    function getTagByCoinAddress(address _coinAddress) public view returns (Tag memory) {
        uint256 tagId = coinAddressToTagId[_coinAddress];
        return tagIdToTag[tagId];
    }

    /// @inheritdoc IETSToken
    function getTagCoinAddress(uint256 _tagId) public view returns (address) {
        return tagIdToTag[_tagId].coinAddress;
    }

    /// @inheritdoc IETSToken
    function getPlatformAddress() public view returns (address payable) {
        return etsAccessControls.getPlatformAddress();
    }

    /// @notice Returns the full Clanker configuration as a struct for atomic reads.
    function getClankerConfig() public view returns (ClankerConfig memory) {
        return ClankerConfig({
            factory: clankerFactory,
            hook: clankerHook,
            pairedToken: clankerPairedToken,
            locker: clankerLocker,
            mevModule: clankerMevModule
        });
    }

    /// @inheritdoc IETSToken
    function getClankerDevBuyExtension() external view returns (address) {
        return clankerDevBuyExtension;
    }

    /// @notice Returns the current reward slot configuration.
    function getRewardSlots() public view returns (RewardSlot[] memory) {
        return _rewardSlots;
    }

    // ============ INTERNAL FUNCTIONS ============

    /**
     * @dev Private method used for validating a TAG string before creation.
     *
     * A series of assertions are performed reverting the transaction for any validation violations.
     *
     * @param _tag Proposed tag string.
     */
    function _assertTagIsValid(string memory _tag) private view {
        bytes memory tagStringBytes = bytes(_tag);
        if (tagStringBytes.length < tagMinStringLength || tagStringBytes.length > tagMaxStringLength) {
            revert InvalidTagFormat(tagStringBytes.length, tagMinStringLength, tagMaxStringLength);
        }

        if (tagStringBytes[0] != 0x23) revert TagMustStartWithHash();

        if (!_validateTagCharacters(tagStringBytes)) revert NumericOnlyTag();
    }

    /**
     * @dev Validates tag characters and checks for non-digit content.
     * @param tagStringBytes The tag string as bytes.
     * @return hasNonDigit True if tag contains at least one non-digit character after the hash.
     */
    function _validateTagCharacters(bytes memory tagStringBytes) private pure returns (bool hasNonDigit) {
        for (uint256 i = 1; i < tagStringBytes.length; ++i) {
            bytes1 char = tagStringBytes[i];
            if (char == 0x20) revert SpacesInTag();
            if (char == 0x23) revert TagContainsPrefix();
            // Check if character is NOT a digit (0x30-0x39 are '0'-'9')
            if (char < 0x30 || char > 0x39) {
                hasNonDigit = true;
            }
        }
    }

    function _setClankerConfig(ClankerConfig calldata _config) internal {
        _validateClankerConfig(_config);

        clankerFactory = _config.factory;
        clankerHook = _config.hook;
        clankerPairedToken = _config.pairedToken;
        clankerLocker = _config.locker;
        clankerMevModule = _config.mevModule;

        emit ClankerConfigSet(_config);
    }

    function _validateClankerConfig(ClankerConfig calldata _config) internal pure {
        if (
            _config.factory == address(0) ||
            _config.hook == address(0) ||
            _config.pairedToken == address(0) ||
            _config.locker == address(0) ||
            _config.mevModule == address(0)
        ) {
            revert AddressCannotBeZero();
        }
    }

    function _setRewardSlots(RewardSlot[] calldata _slots) internal {
        _validateRewardSlots(_slots);

        delete _rewardSlots;
        for (uint256 i = 0; i < _slots.length; ++i) {
            _rewardSlots.push(_slots[i]);
        }

        emit RewardSlotsSet(_slots);
    }

    function _validateRewardSlots(RewardSlot[] calldata _slots) internal pure {
        uint256 len = _slots.length;
        if (len == 0) revert InvalidRewardSlots();

        uint256 totalBps;
        for (uint256 i = 0; i < len; ++i) {
            bytes32 role = _slots[i].role;
            if (
                role != REWARD_ROLE_CREATOR &&
                role != REWARD_ROLE_MINTER &&
                role != REWARD_ROLE_CHANNEL &&
                role != REWARD_ROLE_PROTOCOL
            ) revert UnrecognizedRewardRole(role);

            for (uint256 j = 0; j < i; ++j) {
                if (_slots[j].role == role) revert InvalidRewardSlots();
            }

            totalBps += _slots[i].bps;
        }

        if (totalBps != 10_000) revert InvalidRewardSlots();
    }

    /**
     * @dev This empty reserved space is put in place to allow future versions to add new
     * variables without shifting down storage in the inheritance chain.
     * See https://docs.openzeppelin.com/contracts/4.x/upgradeable#storage_gaps
     */
    uint256[44] private __gap;
}
