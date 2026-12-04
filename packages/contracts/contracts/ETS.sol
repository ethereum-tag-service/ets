// SPDX-License-Identifier: MIT

/**
 * @title ETS
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice This is the core ETS tagging contract that records TaggingRecords to the blockchain.
 * It also contains some governance functions around tagging fees as well as means for market
 * participants to access accrued funds.
 */

// Transient storage (EIP-1153) backs the per-transaction target-data
// accumulator (spec §9), so this contract needs a Cancun-capable compiler.
pragma solidity ^0.8.24;

import { IETS } from "./interfaces/IETS.sol";
import { IETSToken } from "./interfaces/IETSToken.sol";
import { IETSTarget } from "./interfaces/IETSTarget.sol";
import { IETSAccessControls } from "./interfaces/IETSAccessControls.sol";
import { UintArrayUtils } from "./libraries/UintArrayUtils.sol";
import { ContextUpgradeable } from "@openzeppelin/contracts-upgradeable/utils/ContextUpgradeable.sol";
import { Initializable } from "@openzeppelin/contracts-upgradeable/proxy/utils/Initializable.sol";
import { UUPSUpgradeable } from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
import { ReentrancyGuardUpgradeable } from "@openzeppelin/contracts-upgradeable/security/ReentrancyGuardUpgradeable.sol";

contract ETS is IETS, Initializable, ContextUpgradeable, ReentrancyGuardUpgradeable, UUPSUpgradeable {
    using UintArrayUtils for uint256[];

    struct ProjectedRequestRecord {
        bool exists;
        uint256 recordId;
        uint256[] normalizedTagKeys;
        AttributionMode attributionMode;
    }

    struct QuoteRequestContext {
        address channel;
        address tagger;
        TaggingAction action;
        AttributionMode attributionMode;
    }

    // Public variables

    /// @dev ETS access controls contract.
    IETSAccessControls public etsAccessControls;

    /// @dev CTAG erc-721 token contract.
    IETSToken public etsToken;

    /// @dev ETS Targets contract.
    IETSTarget public etsTarget;

    /// @dev Fee in native currency (ETH on Base) collected by ETS for tagging.
    uint256 public override taggingFee;

    /// @dev Map for holding amount accrued to participant address wallets.
    mapping(address => uint256) public accrued;

    /// @dev Map for holding lifetime amount drawn down from accrued by participants.
    mapping(address => uint256) public paid;

    /// @dev Map of tagging id to tagging record.
    mapping(uint256 => TaggingRecord) public taggingRecords;

    /// @dev Map of tag ID to number of times tag has been applied in tagging records.
    mapping(uint256 => uint256) public tagAppliedInTaggingRecord;

    /// @dev Fee in native currency charged once per raw input that carries a
    /// non-empty target-data envelope, for every action (ets-yxy3). Appended
    /// after the original state variables and taken from __gap (49 -> 48).
    uint256 public override targetDataFee;

    /// Public constants

    string public constant NAME = "ETS Core";
    string public constant VERSION = "0.0.1";
    uint256 public constant MODULO = 100;

    // Consensus-enforced target-data limits (AUTONOMOUS-TARGET-DATA-SPEC.md §9).
    uint256 public constant MAX_TAGGING_INPUTS_PER_TX = 10;
    uint256 public constant MAX_TARGET_DATA_BYTES_PER_INPUT = 2048;
    uint256 public constant MAX_TARGET_DATA_BYTES_PER_TX = 16384;

    /// @dev Transient-storage slots (EIP-1153) for the spec §9 per-transaction
    /// accumulator. Transient values reset to zero when the transaction ends,
    /// so the caps bind across every envelope execution and every channel a
    /// single transaction touches, with no persistent storage footprint.
    bytes32 private constant TX_INPUT_COUNT_TSLOT = keccak256("ets.targetData.txInputCount");
    bytes32 private constant TX_DATA_BYTES_TSLOT = keccak256("ets.targetData.txDataBytes");

    /// Modifiers

    /// @dev When applied to a method, only allows execution when the sender has the admin role.
    modifier onlyAdmin() {
        if (!etsAccessControls.isAdmin(_msgSender())) revert CallerNotAdministrator(_msgSender());
        _;
    }

    /// @dev Gate for CTAG creation and coin minting (getOrCreateTagId, createTag,
    /// mintTagCoin). Unlike the spec §5.4 tagging-path gate below, it also admits
    /// bare CHANNEL_ADMIN_ROLE holders. The caller-supplied `_creator`/`_minter`
    /// on these entry points assign economic reward slots (IETSToken rewards);
    /// they are not provenance evidence under spec §6, which covers only the
    /// `tagger`/`attributionMode` carried by TargetDataObserved. Tightening or
    /// keeping this wider gate is tracked in ets-jwwn.
    modifier onlyChannel() {
        if (!etsAccessControls.isChannel(_msgSender())) revert CallerNotChannel(_msgSender());
        _;
    }

    /// @dev Spec §5.4 write-path gate: tagging entry points that accept a
    /// caller-supplied tagger or attribution mode admit only registered,
    /// unpaused channel contracts. Bare CHANNEL_ADMIN_ROLE never qualifies.
    modifier onlyUnpausedChannel() {
        if (!etsAccessControls.isChannelAndNotPaused(_msgSender())) revert CallerNotChannel(_msgSender());
        _;
    }

    // ============ UUPS INTERFACE ============

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(
        IETSAccessControls _etsAccessControls,
        IETSToken _etsToken,
        IETSTarget _etsTarget,
        uint256 _taggingFee,
        uint256 _targetDataFee
    ) public initializer {
        __ReentrancyGuard_init();
        etsAccessControls = _etsAccessControls;
        etsToken = _etsToken;
        etsTarget = _etsTarget;
        setTaggingFee(_taggingFee);
        setTargetDataFee(_targetDataFee);
    }

    // Ensure that only address with admin role can upgrade.
    // solhint-disable-next-line
    function _authorizeUpgrade(address) internal override onlyAdmin {}

    // ============ OWNER INTERFACE ============

    /**
     * @notice Sets ETSAccessControls on the ETSTarget contract so functions can be
     * restricted to ETS platform only. Note Caller of this function must be deployer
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

    /// @notice Sets the fee required to tag an NFT asset.
    /// @param _fee Value of the fee in WEI.
    function setTaggingFee(uint256 _fee) public onlyAdmin {
        taggingFee = _fee;
        emit TaggingFeeSet(taggingFee);
    }

    /// @notice Sets the fee charged once per raw input carrying a non-empty
    /// target-data envelope, for every action (spec §8, §14.4).
    /// @param _fee Value of the fee in WEI.
    function setTargetDataFee(uint256 _fee) public onlyAdmin {
        targetDataFee = _fee;
        emit TargetDataFeeSet(_fee);
    }

    // ============ PUBLIC INTERFACE ============

    /// @inheritdoc IETS
    function createTaggingRecord(
        uint256[] memory _tagIds,
        uint256 _targetId,
        string calldata _recordType,
        address _tagger
    ) public payable nonReentrant onlyUnpausedChannel {
        // Precomputed-ID entry point: carries no envelope and behaves exactly
        // as a version-0 envelope (spec §3.3) — no observation, one input
        // against the per-transaction caps.
        _registerTaggingInput(0);
        uint256 tagCount = _tagIds.length;
        if (tagCount == 0) revert NoTagsSupplied();
        for (uint256 i; i < tagCount; ++i) {
            if (!etsToken.tagExistsById(_tagIds[i])) revert InvalidTagId(_tagIds[i]);
        }
        if (bytes(_recordType).length < 3 || bytes(_recordType).length >= 31)
            revert RecordTypeTooLong(bytes(_recordType).length);
        if (!etsTarget.targetExistsById(_targetId)) revert InvalidTargetId(_targetId);
        _processProtocolFees(tagCount, false, _tagger);
        _createTaggingRecord(_tagIds, _targetId, _recordType, _msgSender(), _tagger, AttributionMode.ASSERTED);
    }

    /// @inheritdoc IETS
    function getOrCreateTagId(
        string calldata _tag,
        address payable _creator
    ) public payable onlyChannel returns (uint256 tagId) {
        return etsToken.getOrCreateTagId(_tag, payable(_msgSender()), _creator);
    }

    /// @inheritdoc IETS
    function createTag(
        string calldata _tag,
        address payable _creator
    ) public payable nonReentrant onlyChannel returns (uint256 tagId) {
        return etsToken.createTag(_tag, payable(_msgSender()), _creator);
    }

    /// @inheritdoc IETS
    function mintTagCoin(
        uint256 _tagId,
        address _minter
    ) public payable nonReentrant onlyChannel returns (address coinAddress) {
        return etsToken.mintTagCoin{ value: msg.value }(_tagId, _msgSender(), _minter);
    }

    /// @inheritdoc IETS
    function applyTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel
    ) public payable nonReentrant onlyUnpausedChannel {
        _applyTagsWithRawInput(_rawInput, _tagger, _channel, AttributionMode.ASSERTED);
    }

    /// @inheritdoc IETS
    function applyTagsWithRawInputAndMode(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) public payable nonReentrant onlyUnpausedChannel {
        _applyTagsWithRawInput(_rawInput, _tagger, _channel, _attributionMode);
    }

    /// @inheritdoc IETS
    function applyTagsWithCompositeKey(
        uint256[] memory _tagIds,
        uint256 _targetId,
        string calldata _recordType,
        address payable _tagger,
        address _channel
    ) public payable nonReentrant onlyUnpausedChannel {
        _requireChannelIsCaller(_channel);
        // No envelope on precomputed-ID inputs: version-0 behavior (spec §3.3).
        _registerTaggingInput(0);
        uint256 tagCount = _tagIds.length;
        if (tagCount == 0) revert NoTagsSupplied();
        _validateTagIds(_tagIds);

        uint256 taggingRecordId = computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger);
        if (taggingRecordExists(taggingRecordId)) {
            // Mode-less entry point acts with ASSERTED authority, so the
            // Provenance Floor bars it from modifying a stronger record.
            _enforceProvenanceFloor(taggingRecordId, AttributionMode.ASSERTED);
            _appendTagsToRecord(taggingRecordId, _tagIds, _tagger, false);
        } else {
            // Process tagging fees before creating the record (matches public
            // createTaggingRecord semantics — without this the new authorized
            // path silently bypasses fee accrual).
            _processProtocolFees(tagCount, false, _tagger);
            _createTaggingRecord(_tagIds, _targetId, _recordType, _msgSender(), _tagger, AttributionMode.ASSERTED);
        }
    }

    /// @inheritdoc IETS
    function replaceTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel
    ) public payable nonReentrant onlyUnpausedChannel {
        _replaceTagsWithRawInput(_rawInput, _tagger, _channel, AttributionMode.ASSERTED);
    }

    /// @inheritdoc IETS
    function replaceTagsWithRawInputAndMode(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) public payable nonReentrant onlyUnpausedChannel {
        _replaceTagsWithRawInput(_rawInput, _tagger, _channel, _attributionMode);
    }

    /// @inheritdoc IETS
    function replaceTagsWithCompositeKey(
        uint256[] calldata _tagIds,
        uint256 _targetId,
        string memory _recordType,
        address payable _tagger,
        address _channel
    ) public payable nonReentrant onlyUnpausedChannel {
        _requireChannelIsCaller(_channel);
        // No envelope on precomputed-ID inputs: version-0 behavior (spec §3.3).
        _registerTaggingInput(0);
        _validateTagIds(_tagIds);
        uint256 taggingRecordId = computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger);
        _enforceProvenanceFloor(taggingRecordId, AttributionMode.ASSERTED);
        _replaceTagsInRecord(taggingRecordId, _tagIds, _tagger, false);
    }

    /// @inheritdoc IETS
    function removeTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        address _channel
    ) public payable nonReentrant onlyUnpausedChannel {
        _removeTagsWithRawInput(_rawInput, _tagger, _channel, AttributionMode.ASSERTED);
    }

    /// @inheritdoc IETS
    function removeTagsWithRawInputAndMode(
        TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) public payable nonReentrant onlyUnpausedChannel {
        _removeTagsWithRawInput(_rawInput, _tagger, _channel, _attributionMode);
    }

    /// @inheritdoc IETS
    function removeTagsWithCompositeKey(
        uint256[] calldata _tagIds,
        uint256 _targetId,
        string memory _recordType,
        address payable _tagger,
        address _channel
    ) public nonReentrant onlyUnpausedChannel {
        _requireChannelIsCaller(_channel);
        // No envelope on precomputed-ID inputs: version-0 behavior (spec §3.3).
        _registerTaggingInput(0);
        uint256 taggingRecordId = computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger);
        _enforceProvenanceFloor(taggingRecordId, AttributionMode.ASSERTED);
        _removeTagsFromRecord(taggingRecordId, _tagIds, _tagger, false);
    }

    /// @inheritdoc IETS
    function appendTags(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        address _tagger
    ) public payable nonReentrant onlyUnpausedChannel {
        // No envelope on precomputed-ID inputs: version-0 behavior (spec §3.3).
        _registerTaggingInput(0);
        _validateTagIds(_tagIds);
        _enforceProvenanceFloor(_taggingRecordId, AttributionMode.ASSERTED);
        _appendTagsToRecord(_taggingRecordId, _tagIds, _tagger, false);
    }

    /// @inheritdoc IETS
    function replaceTags(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        address _tagger
    ) public payable nonReentrant onlyUnpausedChannel {
        // No envelope on precomputed-ID inputs: version-0 behavior (spec §3.3).
        _registerTaggingInput(0);
        _validateTagIds(_tagIds);
        _enforceProvenanceFloor(_taggingRecordId, AttributionMode.ASSERTED);
        _replaceTagsInRecord(_taggingRecordId, _tagIds, _tagger, false);
    }

    /// @inheritdoc IETS
    function removeTags(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        address _tagger
    ) public nonReentrant onlyUnpausedChannel {
        // No envelope on precomputed-ID inputs: version-0 behavior (spec §3.3).
        _registerTaggingInput(0);
        _enforceProvenanceFloor(_taggingRecordId, AttributionMode.ASSERTED);
        _removeTagsFromRecord(_taggingRecordId, _tagIds, _tagger, false);
    }

    /// @inheritdoc IETS
    function drawDown(address payable _account) external nonReentrant {
        uint256 balanceDue = totalDue(_account);
        if (balanceDue > 0 && balanceDue <= address(this).balance) {
            paid[_account] = paid[_account] + balanceDue;

            (bool success, ) = _account.call{ value: balanceDue }("");
            if (!success) revert TransferFailed();

            emit FundsWithdrawn(_account, balanceDue);
        }
    }

    /// @inheritdoc IETS
    function taggerModifyTags(
        uint256 _taggingRecordId,
        uint256[] calldata _tagIds,
        TaggingAction _action
    ) external payable nonReentrant {
        if (_tagIds.length == 0) revert NoTagsSupplied();
        if (!taggingRecordExists(_taggingRecordId)) revert TaggingRecordNotFound(_taggingRecordId);
        if (taggingRecords[_taggingRecordId].tagger != _msgSender()) {
            revert CallerNotRecordTagger(_msgSender(), taggingRecords[_taggingRecordId].tagger);
        }

        // Copy calldata to memory because UintArrayUtils requires memory arrays.
        uint256[] memory tagIds = _tagIds;
        _validateTagIds(tagIds);
        _requireNoDuplicateTagIds(tagIds);

        bool changed;
        if (_action == TaggingAction.APPEND) {
            changed = _taggerAppend(_taggingRecordId, tagIds);
        } else if (_action == TaggingAction.REPLACE) {
            changed = _taggerReplace(_taggingRecordId, tagIds);
        } else {
            changed = _taggerRemove(_taggingRecordId, tagIds);
        }

        if (changed) {
            emit TaggerSelfModified(_taggingRecordId, _msgSender(), _action);
        }
    }

    /// @inheritdoc IETS
    function batchSetTagUsageCounts(uint256[] calldata _tagIds, uint256[] calldata _counts) external onlyAdmin {
        if (_tagIds.length != _counts.length) revert ArrayLengthMismatch();
        for (uint256 i; i < _tagIds.length; ++i) {
            tagAppliedInTaggingRecord[_tagIds[i]] = _counts[i];
        }
        emit TagUsageCountsUpdated(_tagIds, _counts);
    }

    // ============ PUBLIC VIEW FUNCTIONS ============

    /// @inheritdoc IETS
    function getTagAppliedInTaggingRecord(uint256 _tagId) external view returns (uint256) {
        return tagAppliedInTaggingRecord[_tagId];
    }

    /// @inheritdoc IETS
    function computeTaggingRecordIdFromRawInput(
        TaggingRecordRawInput memory _rawInput,
        address _channel,
        address _tagger
    ) public view returns (uint256 taggingRecordId) {
        return
            computeTaggingRecordIdFromCompositeKey(
                etsTarget.computeTargetId(_rawInput.targetURI),
                _rawInput.recordType,
                _channel,
                _tagger
            );
    }

    /// @inheritdoc IETS
    function computeTaggingRecordIdFromCompositeKey(
        uint256 _targetId,
        string memory _recordType,
        address _channel,
        address _tagger
    ) public pure returns (uint256 taggingRecordId) {
        taggingRecordId = uint256(keccak256(abi.encodePacked(_targetId, _recordType, _channel, _tagger)));
    }

    /// @inheritdoc IETS
    function computeTaggingFeeFromRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address _channel,
        address _tagger,
        TaggingAction _action
    ) public view returns (uint256 fee, uint256 tagCount) {
        uint256 rawTagCount = _rawInput.tagStrings.length;
        uint256[] memory tagIds = new uint256[](rawTagCount);
        for (uint256 i; i < rawTagCount; ++i) {
            tagIds[i] = etsToken.getTagIdByString(_rawInput.tagStrings[i]);
        }
        (fee, tagCount) = computeTaggingFee(
            computeTaggingRecordIdFromRawInput(_rawInput, _channel, _tagger),
            tagIds,
            _action
        );
        // A non-empty envelope owes the target-data fee on every action,
        // REMOVE included (mirrors the write path's _processProtocolFees).
        if (_rawInput.targetDataVersion != 0) fee += targetDataFee;
    }

    /// @inheritdoc IETS
    function computeTaggingFeeFromCompositeKey(
        uint256[] memory _tagIds,
        uint256 _targetId,
        string calldata _recordType,
        address _channel,
        address _tagger,
        TaggingAction _action
    ) public view returns (uint256 fee, uint256 tagCount) {
        return
            computeTaggingFee(
                computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger),
                _tagIds,
                _action
            );
    }

    /// @inheritdoc IETS
    function computeTaggingFee(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        TaggingAction _action
    ) public view returns (uint256 fee, uint256 tagCount) {
        // Return quickly when no tagging record exists.
        if (!taggingRecordExists(_taggingRecordId)) {
            return (_computeTaggingFee(_tagIds.length), _tagIds.length);
        }

        if (TaggingAction(_action) == TaggingAction.APPEND) {
            // remove tagging record tag IDs from input tag IDs to return number of new tags applied.
            _tagIds = UintArrayUtils.difference(_tagIds, taggingRecords[_taggingRecordId].tagIds);
        }

        if (TaggingAction(_action) == TaggingAction.REPLACE) {
            // Remove tags from tagging record not in replacement tag set.
            uint256[] memory taggingRecordTags = taggingRecords[_taggingRecordId].tagIds;
            uint256[] memory tagsToRemove = UintArrayUtils.difference(taggingRecords[_taggingRecordId].tagIds, _tagIds);
            if (tagsToRemove.length > 0) {
                taggingRecordTags = UintArrayUtils.difference(taggingRecords[_taggingRecordId].tagIds, tagsToRemove);
            }

            _tagIds = UintArrayUtils.difference(_tagIds, taggingRecordTags);
        }

        if (TaggingAction(_action) == TaggingAction.REMOVE) {
            // Find tags shared by supplied tags and tagging record tags.
            _tagIds = UintArrayUtils.intersect(_tagIds, taggingRecords[_taggingRecordId].tagIds);

            // No fee charged for removing tags at the present time, but still nice to give
            // clients a way to know how many tags will be removed.
            return (0, _tagIds.length);
        }

        return (_computeTaggingFee(_tagIds.length), _tagIds.length);
    }

    /// @inheritdoc IETS
    function quoteTaggingRequestFromRawInput(
        TaggingRecordRawInput[] calldata _inputs,
        address _channel,
        address _tagger,
        TaggingAction _action,
        AttributionMode _attributionMode
    ) public view returns (uint256 protocolFee, uint32 recordCount, uint32 totalTags, uint32 maxTagsPerRecordSeen) {
        if (_inputs.length == 0) revert NoTagsSupplied();
        // Payload-level envelope validation (spec §3.2, §9) with real input
        // indexes. Every channel quote runs before any value transfer, so an
        // invalid envelope rejects the whole request here, ahead of the
        // write-path re-enforcement per input.
        if (_inputs.length > MAX_TAGGING_INPUTS_PER_TX) revert TooManyTaggingInputs(_inputs.length);

        ProjectedRequestRecord[] memory projectedRecords = new ProjectedRequestRecord[](_inputs.length);
        uint256 projectedCount = 0;
        uint256 totalDataLength = 0;
        QuoteRequestContext memory quoteContext = QuoteRequestContext({
            channel: _channel,
            tagger: _tagger,
            action: _action,
            attributionMode: _attributionMode
        });
        recordCount = uint32(_inputs.length);

        for (uint256 i; i < _inputs.length; ++i) {
            TaggingRecordRawInput calldata input = _inputs[i];
            if (input.tagStrings.length == 0) revert NoTagsSupplied();

            totalDataLength = _validateQuotedEnvelope(input, i, totalDataLength);

            uint32 inputTagCount = uint32(input.tagStrings.length);
            totalTags += inputTagCount;
            if (inputTagCount > maxTagsPerRecordSeen) {
                maxTagsPerRecordSeen = inputTagCount;
            }

            (projectedCount, protocolFee) = _quoteRawInputRecord(
                projectedRecords,
                projectedCount,
                input,
                quoteContext,
                protocolFee
            );
        }
    }

    /// @inheritdoc IETS
    function getTaggingRecordFromRawInput(
        TaggingRecordRawInput memory _rawInput,
        address _channel,
        address _tagger
    )
        public
        view
        returns (uint256[] memory tagIds, uint256 targetId, string memory recordType, address channel, address tagger)
    {
        return
            this.getTaggingRecordFromId(
                computeTaggingRecordIdFromCompositeKey(
                    etsTarget.computeTargetId(_rawInput.targetURI),
                    _rawInput.recordType,
                    _channel,
                    _tagger
                )
            );
    }

    /// @inheritdoc IETS
    function getTaggingRecordFromCompositeKey(
        uint256 _targetId,
        string memory _recordType,
        address _channel,
        address _tagger
    )
        public
        view
        returns (uint256[] memory tagIds, uint256 targetId, string memory recordType, address channel, address tagger)
    {
        return
            this.getTaggingRecordFromId(
                computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger)
            );
    }

    /// @inheritdoc IETS
    function getTaggingRecordFromId(
        uint256 _id
    )
        public
        view
        returns (uint256[] memory tagIds, uint256 targetId, string memory recordType, address channel, address tagger)
    {
        TaggingRecord storage taggingRecord = taggingRecords[_id];
        return (
            taggingRecord.tagIds,
            taggingRecord.targetId,
            taggingRecord.recordType,
            taggingRecord.channel,
            taggingRecord.tagger
        );
    }

    /// @inheritdoc IETS
    function getTaggingRecordAttributionMode(uint256 _id) public view returns (AttributionMode attributionMode) {
        if (!taggingRecordExists(_id)) revert TaggingRecordNotFound(_id);
        return taggingRecords[_id].attributionMode;
    }

    /// @inheritdoc IETS
    function taggingRecordExistsByRawInput(
        TaggingRecordRawInput memory _rawInput,
        address _channel,
        address _tagger
    ) public view returns (bool) {
        return
            taggingRecordExists(
                computeTaggingRecordIdFromCompositeKey(
                    etsTarget.computeTargetId(_rawInput.targetURI),
                    _rawInput.recordType,
                    _channel,
                    _tagger
                )
            );
    }

    /// @inheritdoc IETS
    function taggingRecordExistsByCompositeKey(
        uint256 _targetId,
        string memory _recordType,
        address _channel,
        address _tagger
    ) public view returns (bool) {
        return taggingRecordExists(computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger));
    }

    /// @inheritdoc IETS
    function taggingRecordExists(uint256 _taggingRecordId) public view returns (bool) {
        return taggingRecords[_taggingRecordId].targetId != 0;
    }

    /// @inheritdoc IETS
    function totalDue(address _account) public view returns (uint256 _due) {
        return accrued[_account] - paid[_account];
    }

    function _quoteRawInputRecord(
        ProjectedRequestRecord[] memory projectedRecords,
        uint256 projectedCount,
        TaggingRecordRawInput calldata input,
        QuoteRequestContext memory quoteContext,
        uint256 runningProtocolFee
    ) private view returns (uint256, uint256) {
        uint256 recordId = computeTaggingRecordIdFromRawInput(input, quoteContext.channel, quoteContext.tagger);
        (bool found, uint256 recordIndex) = _findProjectedRequestRecord(projectedRecords, projectedCount, recordId);
        ProjectedRequestRecord memory projected = found ? projectedRecords[recordIndex] : _loadProjectedRequestRecord(recordId);

        if (!found) {
            recordIndex = projectedCount;
            projectedCount += 1;
        }

        uint256[] memory inputTagKeys = _normalizeInputTagKeys(input.tagStrings);

        if (quoteContext.action == TaggingAction.APPEND) {
            // Mirror the write path: appending to an existing record must meet its floor.
            if (projected.exists) _enforceQuoteProvenanceFloor(projected, recordId, quoteContext);

            uint256[] memory newTagKeys = inputTagKeys.difference(projected.normalizedTagKeys);
            projected.normalizedTagKeys = projected.normalizedTagKeys.extend(newTagKeys);
            projected.exists = true;
            projected.attributionMode = quoteContext.attributionMode;
            runningProtocolFee += _computeTaggingFee(newTagKeys.length);
        } else if (quoteContext.action == TaggingAction.REPLACE) {
            _enforceQuoteProvenanceFloor(projected, recordId, quoteContext);

            uint256[] memory nextTags = projected.normalizedTagKeys;
            uint256[] memory notShared = nextTags.difference(inputTagKeys);
            if (notShared.length > 0) {
                nextTags = nextTags.difference(notShared);
            }

            uint256[] memory newTagKeys = inputTagKeys.difference(nextTags);
            projected.normalizedTagKeys = nextTags.extend(newTagKeys);
            runningProtocolFee += _computeTaggingFee(newTagKeys.length);
        } else {
            _enforceQuoteProvenanceFloor(projected, recordId, quoteContext);

            uint256[] memory shared = inputTagKeys.intersect(projected.normalizedTagKeys);
            projected.normalizedTagKeys = projected.normalizedTagKeys.difference(shared);
        }

        // Target-data fee follows emission: every action, no-ops included.
        if (input.targetDataVersion != 0) runningProtocolFee += targetDataFee;

        projectedRecords[recordIndex] = projected;
        return (projectedCount, runningProtocolFee);
    }

    function _enforceQuoteProvenanceFloor(
        ProjectedRequestRecord memory projected,
        uint256 recordId,
        QuoteRequestContext memory quoteContext
    ) private pure {
        if (!projected.exists) revert TaggingRecordNotFound(recordId);
        if (_attributionStrength(quoteContext.attributionMode) < _attributionStrength(projected.attributionMode)) {
            revert ProvenanceFloorViolated(recordId, quoteContext.attributionMode, projected.attributionMode);
        }
    }

    function _findProjectedRequestRecord(
        ProjectedRequestRecord[] memory projectedRecords,
        uint256 projectedCount,
        uint256 recordId
    ) private pure returns (bool found, uint256 index) {
        for (uint256 i; i < projectedCount; ++i) {
            if (projectedRecords[i].recordId == recordId) {
                return (true, i);
            }
        }

        return (false, 0);
    }

    function _loadProjectedRequestRecord(uint256 recordId) private view returns (ProjectedRequestRecord memory projected) {
        projected.recordId = recordId;
        projected.exists = taggingRecordExists(recordId);
        if (!projected.exists) {
            projected.normalizedTagKeys = new uint256[](0);
            projected.attributionMode = AttributionMode.ASSERTED;
            return projected;
        }

        (uint256[] memory tagIds, , , , ) = getTaggingRecordFromId(recordId);
        projected.normalizedTagKeys = _normalizeStoredTagKeys(tagIds);
        projected.attributionMode = taggingRecords[recordId].attributionMode;
    }

    function _normalizeInputTagKeys(string[] calldata tagStrings) private pure returns (uint256[] memory tagKeys) {
        tagKeys = new uint256[](tagStrings.length);
        for (uint256 i; i < tagStrings.length; ++i) {
            tagKeys[i] = _normalizedTagKey(tagStrings[i]);
        }
    }

    function _normalizeStoredTagKeys(uint256[] memory tagIds) private view returns (uint256[] memory tagKeys) {
        tagKeys = new uint256[](tagIds.length);
        for (uint256 i; i < tagIds.length; ++i) {
            tagKeys[i] = uint256(keccak256(bytes(etsToken.getTagById(tagIds[i]).machineName)));
        }
    }

    function _normalizedTagKey(string memory tag) private pure returns (uint256) {
        bytes memory input = bytes(tag);
        bytes memory lower = new bytes(input.length);
        for (uint256 i; i < input.length; ++i) {
            if (input[i] >= 0x41 && input[i] <= 0x5A) {
                lower[i] = bytes1(uint8(input[i]) + 32);
            } else {
                lower[i] = input[i];
            }
        }
        return uint256(keccak256(lower));
    }

    // ============ INTERNAL FUNCTIONS ============

    /**
     * @dev Apply (create-or-append) path over one raw input. Validates the
     * target-data envelope and registers the input against the per-transaction
     * caps BEFORE any external call or value transfer (spec §9, §10), then
     * performs the tagging action and finally publishes the observation
     * (spec §5.3: atomic with the action, only on success).
     */
    function _applyTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) private {
        _requireChannelIsCaller(_channel);
        _validateAndRegisterEnvelope(_rawInput);

        // Derive tag IDs for the tagStrings.
        uint256 tagCount = _rawInput.tagStrings.length;
        if (tagCount == 0) revert NoTagsSupplied();

        uint256[] memory tagIds = new uint256[](tagCount);
        for (uint256 i; i < tagCount; ++i) {
            tagIds[i] = getOrCreateTagId(_rawInput.tagStrings[i], _tagger);
        }

        uint256 taggingRecordId = computeTaggingRecordIdFromRawInput(_rawInput, _channel, _tagger);
        uint256 targetId;
        // The target-data fee follows emission (spec §8): one charge per
        // input with a non-empty envelope, whatever the action's effect.
        bool hasTargetData = _rawInput.targetDataVersion != 0;

        if (taggingRecordExists(taggingRecordId)) {
            // Appending modifies the record, so the Provenance Floor applies:
            // a weaker attribution mode may not add tags to a stronger record.
            _enforceProvenanceFloor(taggingRecordId, _attributionMode);
            _appendTagsToRecord(taggingRecordId, tagIds, _tagger, hasTargetData);
            targetId = taggingRecords[taggingRecordId].targetId;
        } else {
            // Derive targetId from targetURI. Will revert if targetURI is empty.
            targetId = etsTarget.getOrCreateTargetId(_rawInput.targetURI);
            // Process protocol fees before creating the record (matches public
            // createTaggingRecord semantics — without this the new authorized
            // path silently bypasses fee accrual; regression caught by
            // ETS-ContractHardening fee-accounting tests).
            _processProtocolFees(tagCount, hasTargetData, _tagger);
            // Require new tagging records be inserted by calling channel.
            _createTaggingRecord(tagIds, targetId, _rawInput.recordType, _msgSender(), _tagger, _attributionMode);
        }

        _observeTargetData(targetId, _tagger, _attributionMode, _rawInput);
    }

    /// @dev Replace path over one raw input; see _applyTagsWithRawInput for ordering.
    function _replaceTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) private {
        _requireChannelIsCaller(_channel);
        _validateAndRegisterEnvelope(_rawInput);

        uint256 tagCount = _rawInput.tagStrings.length;
        if (tagCount == 0) revert NoTagsSupplied();

        uint256[] memory tagIds = new uint256[](tagCount);
        for (uint256 i; i < tagCount; ++i) {
            // New tags are created via calling channel.
            tagIds[i] = getOrCreateTagId(_rawInput.tagStrings[i], _tagger);
        }

        uint256 taggingRecordId = computeTaggingRecordIdFromRawInput(_rawInput, _channel, _tagger);
        _enforceProvenanceFloor(taggingRecordId, _attributionMode);
        _replaceTagsInRecord(taggingRecordId, tagIds, _tagger, _rawInput.targetDataVersion != 0);

        _observeTargetData(taggingRecords[taggingRecordId].targetId, _tagger, _attributionMode, _rawInput);
    }

    /// @dev Remove path over one raw input; see _applyTagsWithRawInput for ordering.
    function _removeTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) private {
        _requireChannelIsCaller(_channel);
        _validateAndRegisterEnvelope(_rawInput);

        uint256 rawTagCount = _rawInput.tagStrings.length;
        uint256[] memory tagIds = new uint256[](rawTagCount);
        for (uint256 i; i < rawTagCount; ++i) {
            tagIds[i] = etsToken.getTagIdByString(_rawInput.tagStrings[i]);
        }
        uint256 taggingRecordId = computeTaggingRecordIdFromRawInput(_rawInput, _channel, _tagger);
        _enforceProvenanceFloor(taggingRecordId, _attributionMode);
        _removeTagsFromRecord(taggingRecordId, tagIds, _tagger, _rawInput.targetDataVersion != 0);

        // Emission is uniform across actions (spec §8): a REMOVE carrying
        // fresh target data still publishes it (and pays the target-data
        // fee), and never retracts anything.
        _observeTargetData(taggingRecords[taggingRecordId].targetId, _tagger, _attributionMode, _rawInput);
    }

    /// @dev Append tags to an existing record: shared by the id-based entry
    /// point and the raw-input paths. Caller handles gating and input registration.
    /// Collects the input's protocol fee (new tags plus, when `_hasTargetData`,
    /// the target-data fee) even when nothing new is appended.
    function _appendTagsToRecord(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        address _tagger,
        bool _hasTargetData
    ) private {
        if (_tagIds.length == 0) revert NoTagsSupplied();
        _requireNoDuplicateTagIds(_tagIds);
        if (taggingRecords[_taggingRecordId].tagger != _tagger)
            revert NotAuthorized(_tagger, taggingRecords[_taggingRecordId].tagger);
        if (taggingRecords[_taggingRecordId].channel != _msgSender())
            revert NotAuthorizedChannel(_msgSender(), taggingRecords[_taggingRecordId].channel);

        // Filter out new tags from the supplied tags.
        _tagIds = UintArrayUtils.difference(_tagIds, taggingRecords[_taggingRecordId].tagIds);

        _processProtocolFees(_tagIds.length, _hasTargetData, _tagger);
        if (_tagIds.length > 0) {
            _appendTags(_taggingRecordId, _tagIds);
        }
    }

    /// @dev Replace a record's tag set; see _appendTagsToRecord for caller contract.
    function _replaceTagsInRecord(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        address _tagger,
        bool _hasTargetData
    ) private {
        if (_tagIds.length == 0) revert NoTagsSupplied();
        _requireNoDuplicateTagIds(_tagIds);
        if (taggingRecords[_taggingRecordId].tagger != _tagger)
            revert NotAuthorized(_tagger, taggingRecords[_taggingRecordId].tagger);
        if (taggingRecords[_taggingRecordId].channel != _msgSender())
            revert NotAuthorizedChannel(_msgSender(), taggingRecords[_taggingRecordId].channel);

        // Find all the tags NOT SHARED by the tagging record and the replacement set.
        uint256[] memory notShared = UintArrayUtils.difference(taggingRecords[_taggingRecordId].tagIds, _tagIds);

        // Remove these from the tagging record.
        if (notShared.length > 0) {
            _removeTags(_taggingRecordId, notShared);
        }

        // Filter out new tags from the replacement set
        _tagIds = UintArrayUtils.difference(_tagIds, taggingRecords[_taggingRecordId].tagIds);

        _processProtocolFees(_tagIds.length, _hasTargetData, _tagger);
        if (_tagIds.length > 0) {
            _appendTags(_taggingRecordId, _tagIds);
        }
    }

    /// @dev Remove tags from a record; see _appendTagsToRecord for caller contract.
    /// Removing tags is free, but a non-empty envelope still owes the target-data fee.
    function _removeTagsFromRecord(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        address _tagger,
        bool _hasTargetData
    ) private {
        if (_tagIds.length == 0) revert NoTagsSupplied();
        _requireNoDuplicateTagIds(_tagIds);
        if (taggingRecords[_taggingRecordId].tagger != _tagger)
            revert NotAuthorized(_tagger, taggingRecords[_taggingRecordId].tagger);
        if (taggingRecords[_taggingRecordId].channel != _msgSender())
            revert NotAuthorizedChannel(_msgSender(), taggingRecords[_taggingRecordId].channel);

        _processProtocolFees(0, _hasTargetData, _tagger);

        // Find tags shared by supplied tags and tagging record tags.
        _tagIds = UintArrayUtils.intersect(_tagIds, taggingRecords[_taggingRecordId].tagIds);

        if (_tagIds.length > 0) {
            // No tagging fee when tags are removed.
            _removeTags(_taggingRecordId, _tagIds);
        }
    }

    /// @dev Per-input envelope checks for the quote path (spec §3.2, §9) with
    /// payload-relative indexes; returns the running target-data byte total.
    function _validateQuotedEnvelope(
        TaggingRecordRawInput calldata _input,
        uint256 _inputIndex,
        uint256 _runningTotal
    ) private pure returns (uint256) {
        uint256 length = _input.targetData.length;
        uint16 version = _input.targetDataVersion;
        if (version == 0 ? length != 0 : length == 0) revert InvalidTargetDataEnvelope(_inputIndex, version, length);
        if (length > MAX_TARGET_DATA_BYTES_PER_INPUT) revert TargetDataSizeExceeded(_inputIndex, length);
        _runningTotal += length;
        if (_runningTotal > MAX_TARGET_DATA_BYTES_PER_TX) revert TargetDataBatchSizeExceeded(_runningTotal);
        return _runningTotal;
    }

    /**
     * @dev Enforce the per-input envelope invariants (spec §3.2, §7, §9) and
     * register one input against the transaction-scope caps. The inputIndex in
     * the per-input errors is 0: a direct per-input call is its own envelope
     * execution (spec §2); batch submitters get payload-relative indexes from
     * quoteTaggingRequestFromRawInput, which every channel quote runs first.
     */
    function _validateAndRegisterEnvelope(TaggingRecordRawInput calldata _rawInput) private {
        uint256 length = _rawInput.targetData.length;
        uint16 version = _rawInput.targetDataVersion;
        if (version == 0 ? length != 0 : length == 0) revert InvalidTargetDataEnvelope(0, version, length);
        if (length > MAX_TARGET_DATA_BYTES_PER_INPUT) revert TargetDataSizeExceeded(0, length);
        _registerTaggingInput(length);
    }

    /**
     * @dev Transaction-scope accumulator (spec §9): counts every tagging input
     * and its target-data bytes across all envelope executions and channels in
     * the current transaction. Transient storage resets when the transaction
     * ends, and a failed transaction emits nothing, so the caps are consensus
     * limits with no storage residue.
     */
    function _registerTaggingInput(uint256 _dataLength) private {
        bytes32 countSlot = TX_INPUT_COUNT_TSLOT;
        bytes32 bytesSlot = TX_DATA_BYTES_TSLOT;
        uint256 count;
        uint256 totalLength;
        // solhint-disable-next-line no-inline-assembly
        assembly {
            count := tload(countSlot)
            totalLength := tload(bytesSlot)
        }
        ++count;
        totalLength += _dataLength;
        if (count > MAX_TAGGING_INPUTS_PER_TX) revert TooManyTaggingInputs(count);
        if (totalLength > MAX_TARGET_DATA_BYTES_PER_TX) revert TargetDataBatchSizeExceeded(totalLength);
        // solhint-disable-next-line no-inline-assembly
        assembly {
            tstore(countSlot, count)
            tstore(bytesSlot, totalLength)
        }
    }

    /**
     * @dev Publish the observation for one processed input (spec §5.3): at
     * most once per input, same transaction, only after the tagging action
     * succeeded, no storage write of the payload. A version-0 envelope
     * publishes nothing (spec §7). The channel is the executing caller and the
     * attribution mode is the resolved mode of this action (spec §6).
     */
    function _observeTargetData(
        uint256 _targetId,
        address _tagger,
        AttributionMode _attributionMode,
        TaggingRecordRawInput calldata _rawInput
    ) private {
        if (_rawInput.targetDataVersion == 0) return;
        etsTarget.observeTargetData(
            _targetId,
            _tagger,
            _msgSender(),
            uint8(_attributionMode),
            _rawInput.targetDataVersion,
            _rawInput.targetData
        );
    }

    /// @dev write a tagging record, mapping a taggingRecordId to a TaggingRecord struct.
    function _createTaggingRecord(
        uint256[] memory _tagIds,
        uint256 _targetId,
        string calldata _recordType,
        address _channel,
        address _tagger,
        AttributionMode _attributionMode
    ) private {
        _requireNoDuplicateTagIds(_tagIds);
        uint256 taggingRecordId = computeTaggingRecordIdFromCompositeKey(_targetId, _recordType, _channel, _tagger);
        // Creation never overwrites. A stored record changes only through the
        // channel append/replace/remove paths, each of which enforces the
        // Provenance Floor (mode-less entry points act as ASSERTED) and counts
        // only genuinely new tags, or through the tagger's own escape hatch
        // (taggerModifyTags).
        if (taggingRecordExists(taggingRecordId)) revert TaggingRecordAlreadyExists(taggingRecordId);
        taggingRecords[taggingRecordId] = TaggingRecord({
            tagIds: _tagIds,
            targetId: _targetId,
            recordType: _recordType,
            channel: _channel,
            tagger: _tagger,
            attributionMode: _attributionMode
        });

        for (uint256 i; i < _tagIds.length; ++i) {
            ++tagAppliedInTaggingRecord[_tagIds[i]];
        }

        emit TaggingRecordCreated(taggingRecordId, _tagIds, _targetId, _recordType, _channel, _tagger);
        emit TaggingRecordCreatedV2(taggingRecordId, _tagIds, _targetId, _recordType, _channel, _tagger, _attributionMode);
    }

    /// @dev Records are keyed and created under the executing channel
    /// (msg.sender), so a caller-supplied `_channel` must name that same
    /// channel; otherwise existence checks and record creation could resolve
    /// different composite keys.
    function _requireChannelIsCaller(address _channel) private view {
        if (_channel != _msgSender()) revert ChannelNotCaller(_channel, _msgSender());
    }

    /// @dev One input may name each tag once (ets-ahrv). Runs on the final
    /// tag-ID array of every create/append/replace/remove path, so the check
    /// covers derived IDs: case variants of one string resolve to one ID.
    /// ID 0 is never a tag and is exempt. Every adding path rejects it through
    /// tag-existence checks, so the exemption is reachable only on REMOVE
    /// paths, where raw input derives 0 for unknown tag strings (distinct
    /// inputs that remove nothing). O(n^2): core sets no per-input tag cap, and n is bounded in
    /// practice by channel policy (ChannelApiPolicyPlugin default 5 per record).
    function _requireNoDuplicateTagIds(uint256[] memory _tagIds) private pure {
        uint256 length = _tagIds.length;
        for (uint256 i = 1; i < length; ++i) {
            uint256 tagId = _tagIds[i];
            if (tagId == 0) continue;
            for (uint256 j; j < i; ++j) {
                if (_tagIds[j] == tagId) revert DuplicateTagInInput(tagId);
            }
        }
    }

    function _enforceProvenanceFloor(uint256 _taggingRecordId, AttributionMode _requestedMode) private view {
        if (!taggingRecordExists(_taggingRecordId)) revert TaggingRecordNotFound(_taggingRecordId);

        AttributionMode storedMode = taggingRecords[_taggingRecordId].attributionMode;
        if (_attributionStrength(_requestedMode) < _attributionStrength(storedMode)) {
            revert ProvenanceFloorViolated(_taggingRecordId, _requestedMode, storedMode);
        }
    }

    function _attributionStrength(AttributionMode _mode) private pure returns (uint8) {
        if (_mode == AttributionMode.ASSERTED) return 0;
        if (_mode == AttributionMode.DELEGATED) return 1;
        return 2;
    }

    /**
     * @dev Append tags to a tagging record
     */
    function _appendTags(uint256 _taggingRecordId, uint256[] memory _tagIds) private {
        // Merge _tagIds with existing tags.
        taggingRecords[_taggingRecordId].tagIds = UintArrayUtils.extend(
            taggingRecords[_taggingRecordId].tagIds,
            _tagIds
        );

        for (uint256 i; i < _tagIds.length; ++i) {
            ++tagAppliedInTaggingRecord[_tagIds[i]];
        }

        emit TaggingRecordUpdated(_taggingRecordId, TaggingAction.APPEND, taggingRecords[_taggingRecordId].tagIds);
    }

    /**
     * @dev Remove tags from tagging record.
     *
     * Note: tagAppliedInTaggingRecord counters are append-only by design. They are NOT
     * decremented on removal because they track lifetime usage, not current usage. This is
     * intentional — the counters feed into TAG coin minting thresholds where cumulative
     * application history matters more than current tag presence.
     *
     * @param _taggingRecordId tagging record being updated.
     * @param _tagIds tag IDs to remove from tagging record.
     */
    function _removeTags(uint256 _taggingRecordId, uint256[] memory _tagIds) private {
        taggingRecords[_taggingRecordId].tagIds = UintArrayUtils.difference(
            taggingRecords[_taggingRecordId].tagIds,
            _tagIds
        );
        emit TaggingRecordUpdated(_taggingRecordId, TaggingAction.REMOVE, taggingRecords[_taggingRecordId].tagIds);
    }

    function _computeTaggingFee(uint256 _tagCount) internal view returns (uint256) {
        return _tagCount * taggingFee;
    }

    /**
     * @dev Single protocol-fee collection point for one tagging input. Every
     * write path calls it exactly once per input, including no-op actions, so
     * msg.value must always equal the fee the input owes:
     * `_newTagCount * taggingFee + (_hasTargetData ? targetDataFee : 0)`.
     * A mismatch reverts, so ETH sent with a no-op is never stranded.
     * Precomputed-ID paths pass `_hasTargetData = false` (version-0 behavior,
     * spec §3.3); raw-input paths pass `targetDataVersion != 0`, so the
     * target-data fee follows emission (spec §8).
     */
    function _processProtocolFees(uint256 _newTagCount, bool _hasTargetData, address _tagger) private {
        uint256 tagFee = _computeTaggingFee(_newTagCount);
        uint256 dataFee = _hasTargetData ? targetDataFee : 0;
        uint256 requiredFee = tagFee + dataFee;
        if (msg.value != requiredFee) revert WrongFeeSupplied(msg.value, requiredFee);
        if (_newTagCount == 0 && dataFee == 0) return;

        // MVP: both components accrue once to the treasury (not per tag).
        address treasury = etsAccessControls.getPlatformAddress();
        accrued[treasury] = accrued[treasury] + requiredFee;

        if (_newTagCount > 0) emit TaggingFeesAccrued(treasury, tagFee, _newTagCount);
        if (dataFee > 0) emit TargetDataFeeAccrued(treasury, _msgSender(), _tagger, dataFee);

        // Phase 2: Per-tag market operations tracked in GitHub issue #558.2
        // - Use fee to market buy TAG coin at tagAddress
        // - Distribute purchased tokens: 40% tagger cashback, 40% burn, 20% treasury
        // - Track and reward active taggers
    }

    /// @dev Validate that all tag IDs exist (tagExistsById rejects 0). Runs on
    /// every precomputed-ID path that adds tags: createTaggingRecord checks
    /// inline, and the escape hatch, appendTags, replaceTags and the composite
    /// apply/replace entry points call this. Channel remove paths skip it:
    /// removing an unknown ID is a no-op. Raw-input paths derive IDs from existing or
    /// newly created tags, so they need no check.
    function _validateTagIds(uint256[] memory _tagIds) private view {
        for (uint256 i; i < _tagIds.length; ++i) {
            if (!etsToken.tagExistsById(_tagIds[i])) revert InvalidTagId(_tagIds[i]);
        }
    }

    /// @dev Charge fees for genuinely new tags and append them. Reverts if no new tags but ETH was sent.
    function _chargeFeeAndAppend(uint256 _taggingRecordId, uint256[] memory _newTags) private returns (bool) {
        if (_newTags.length > 0) {
            _processProtocolFees(_newTags.length, false, _msgSender());
            _appendTags(_taggingRecordId, _newTags);
            return true;
        }
        if (msg.value != 0) revert WrongFeeSupplied(msg.value, 0);
        return false;
    }

    /// @dev Tagger escape hatch: append new tags, charging fees only for genuinely new ones.
    function _taggerAppend(uint256 _taggingRecordId, uint256[] memory _tagIds) private returns (bool) {
        uint256[] memory newTags = UintArrayUtils.difference(_tagIds, taggingRecords[_taggingRecordId].tagIds);
        return _chargeFeeAndAppend(_taggingRecordId, newTags);
    }

    /// @dev Tagger escape hatch: replace tags, removing old and adding new.
    function _taggerReplace(uint256 _taggingRecordId, uint256[] memory _tagIds) private returns (bool) {
        uint256[] memory toRemove = UintArrayUtils.difference(taggingRecords[_taggingRecordId].tagIds, _tagIds);
        bool changed;
        if (toRemove.length > 0) {
            _removeTags(_taggingRecordId, toRemove);
            changed = true;
        }
        uint256[] memory newTags = UintArrayUtils.difference(_tagIds, taggingRecords[_taggingRecordId].tagIds);
        bool appended = _chargeFeeAndAppend(_taggingRecordId, newTags);
        return changed || appended;
    }

    /// @dev Tagger escape hatch: remove tags, no fee charged.
    function _taggerRemove(uint256 _taggingRecordId, uint256[] memory _tagIds) private returns (bool) {
        if (msg.value != 0) revert WrongFeeSupplied(msg.value, 0);
        uint256[] memory shared = UintArrayUtils.intersect(_tagIds, taggingRecords[_taggingRecordId].tagIds);
        if (shared.length > 0) {
            _removeTags(_taggingRecordId, shared);
            return true;
        }
        return false;
    }

    /**
     * @dev This empty reserved space is put in place to allow future versions to add new
     * variables without shifting down storage in the inheritance chain.
     * See https://docs.openzeppelin.com/contracts/4.x/upgradeable#storage_gaps
     *
     * 49 -> 48: one slot taken by `targetDataFee` (ets-yxy3).
     */
    uint256[48] private __gap;
}
