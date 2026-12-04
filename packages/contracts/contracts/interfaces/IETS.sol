// SPDX-License-Identifier: MIT

/**
 * @title IETS
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice This is the interface for the ETS.sol core contract that records ETS TaggingRecords to the blockchain.
 */

pragma solidity ^0.8.10;

interface IETS {
    // Custom errors
    error CallerNotAdministrator(address caller);
    error CallerNotChannel(address caller);
    error AddressCannotBeZero();
    error CallerNotAdminInNewContract(address caller);
    error NoTagsSupplied();
    error InvalidTagId(uint256 tagId);
    error RecordTypeTooLong(uint256 length);
    error InvalidTargetId(uint256 targetId);
    error NotAuthorized(address tagger, address expected);
    error NotAuthorizedChannel(address channel, address expected);
    error TransferFailed();
    error WrongFeeSupplied(uint256 provided, uint256 required);
    error ArrayLengthMismatch();
    error CallerNotRecordTagger(address caller, address expected);
    error TaggingRecordNotFound(uint256 taggingRecordId);
    /// @dev Creating a record whose composite key already resolves to a stored record.
    error TaggingRecordAlreadyExists(uint256 taggingRecordId);
    /// @dev A caller-supplied `_channel` differs from the executing channel (msg.sender).
    error ChannelNotCaller(address channel, address caller);
    error ProvenanceFloorViolated(uint256 taggingRecordId, AttributionMode requested, AttributionMode stored);
    /// @dev One tagging input names the same tag more than once. Checked on
    /// derived tag IDs, so case variants of one tag string ("#A", "#a") count.
    error DuplicateTagInInput(uint256 tagId);

    // Target-data envelope errors (AUTONOMOUS-TARGET-DATA-SPEC.md §10, frozen
    // names and arguments). Violations revert the whole transaction: no
    // partial emission, no partial record write, no silent truncation.

    /// @dev version/emptiness invariant violated (spec §3.2, §7).
    error InvalidTargetDataEnvelope(uint256 inputIndex, uint16 version, uint256 length);
    /// @dev one input's targetData exceeds 2,048 bytes (spec §9).
    error TargetDataSizeExceeded(uint256 inputIndex, uint256 length);
    /// @dev transaction's summed targetData exceeds 16,384 bytes (spec §9).
    error TargetDataBatchSizeExceeded(uint256 totalLength);
    /// @dev transaction carries more than 10 tagging inputs (spec §9).
    error TooManyTaggingInputs(uint256 count);

    /**
     * @notice Data structure for raw client input data, carrying the
     * target-data envelope (AUTONOMOUS-TARGET-DATA-SPEC.md §3.1, frozen names).
     *
     * The envelope invariant (spec §3.2, §7): `targetDataVersion == 0` means
     * "this input makes no observation" and is valid if and only if
     * `targetData` is empty; any nonzero version requires non-empty bytes.
     * The bytes are opaque to the protocol — never parsed, never stored.
     *
     * @param targetURI Unique resource identifier string, eg. "https://google.com"
     * @param tagStrings Array of hashtag strings, eg. ["#Love, "#Blue"]
     * @param recordType Arbitrary identifier for type of tagging record, eg. "Bookmark"
     * @param targetDataVersion Envelope version; 0 = no observation, 1 = ETS Target Metadata v0.
     * @param targetData Exact producer-supplied bytes, emitted raw as an observation.
     */
    struct TaggingRecordRawInput {
        string targetURI;
        string[] tagStrings;
        string recordType;
        uint16 targetDataVersion;
        bytes targetData;
    }

    /**
     * @notice Data structure for an Ethereum Tag Service "tagging record".
     *
     * The TaggingRecord is the fundamental data structure of ETS and reflects "who tagged what, where and why".
     *
     * Every Tagging record has a unique Id computed from the hashed composite of targetId, recordType, tagger and
     * channel addresses cast as a uint256. see computeTaggingRecordId()
     *
     * Given this design, a tagger who tags the same URI with the same tags and recordType via two different channels
     * would produce two TaggingRecords in ETS.
     *
     * @param tagIds Sequential TAG IDs from ETSToken.
     * @param targetId Id of target being tagged.
     * @param recordType Arbitrary identifier for type of tagging record.
     * @param channel Address of Channel contract that wrote tagging record.
     * @param tagger Address of wallet that initiated tagging record via channel.
     */
    struct TaggingRecord {
        uint256[] tagIds;
        uint256 targetId;
        string recordType;
        address channel;
        address tagger;
        AttributionMode attributionMode;
    }

    /**
     * @dev Action types available for tags in a tagging record.
     *
     * 0 - APPEND Add tags to a tagging record.
     * 1 - REPLACE Replace (overwrite) tags in a tagging record.
     * 2 - REMOVE Remove tags in a tagging record.
     */
    enum TaggingAction {
        APPEND,
        REPLACE,
        REMOVE
    }

    /**
     * @dev Attribution strength stored on each tagging record.
     *
     * 0 - ASSERTED Channel claims the tagger identity without direct proof.
     * 1 - DELEGATED Tagger granted the channel an offchain delegation.
     * 2 - SELF Tagger signed the exact request.
     * 3 - IMPLICIT_SELF Tagger called the channel directly as msg.sender.
     */
    enum AttributionMode {
        ASSERTED,
        DELEGATED,
        SELF,
        IMPLICIT_SELF
    }

    /**
     * @dev emitted when the ETS Access Controls is set.
     *
     * @param newAccessControls contract address access controls is set to.
     */
    event AccessControlsSet(address newAccessControls);

    /**
     * @dev emitted when ETS tagging fee is set.
     *
     * @param newTaggingFee new tagging fee.
     */
    event TaggingFeeSet(uint256 newTaggingFee);

    /**
     * @dev emitted when tagging fees are accrued to the treasury.
     *
     * @param treasury address receiving the accrued fees.
     * @param amount total fee amount accrued.
     * @param tagCount number of tags in the transaction.
     */
    event TaggingFeesAccrued(address indexed treasury, uint256 amount, uint256 tagCount);

    /**
     * @dev emitted when the ETS target-data fee is set.
     *
     * @param newTargetDataFee new per-input target-data fee in wei.
     */
    event TargetDataFeeSet(uint256 newTargetDataFee);

    /**
     * @dev emitted once per raw input that carries a non-empty target-data envelope
     * (targetDataVersion != 0), for every action, when a non-zero target-data fee accrues
     * to the treasury. Emitted in the same call as the input's TargetDataObserved.
     *
     * @param treasury address receiving the accrued fee (platform address).
     * @param channel channel contract that executed the input and paid the fee.
     * @param tagger tagger the input was attributed to.
     * @param amount target-data fee accrued, in wei.
     */
    event TargetDataFeeAccrued(
        address indexed treasury,
        address indexed channel,
        address indexed tagger,
        uint256 amount
    );

    /**
     * @dev DEPRECATED - Event kept for subgraph backwards compatibility.
     * Fee distribution is now 100% to platform treasury (MVP).
     * This event is no longer emitted by ETS contracts.
     */
    event PercentagesSet(uint256 platformPercentage, uint256 channelPercentage);

    /**
     * @dev emitted when a new tagging record is recorded within ETS.
     *
     * @param taggingRecordId (indexed) Unique identifier of tagging record.
     * @param tagIds Array of tag IDs in this record.
     * @param targetId (indexed) ID of the target being tagged.
     * @param recordType Type of tagging record.
     * @param channel (indexed) Channel contract that created the record.
     * @param tagger Address that created the tagging record.
     */
    event TaggingRecordCreated(
        uint256 indexed taggingRecordId,
        uint256[] tagIds,
        uint256 indexed targetId,
        string recordType,
        address indexed channel,
        address tagger
    );

    /**
     * @dev emitted when a new tagging record is recorded within ETS with explicit
     * attribution-mode provenance for downstream Channel API consumers.
     *
     * @param taggingRecordId (indexed) Unique identifier of tagging record.
     * @param tagIds Array of tag IDs in this record.
     * @param targetId (indexed) ID of the target being tagged.
     * @param recordType Type of tagging record.
     * @param channel (indexed) Channel contract that created the record.
     * @param tagger Address that created the tagging record.
     * @param attributionMode Stored attribution mode for the record.
     */
    event TaggingRecordCreatedV2(
        uint256 indexed taggingRecordId,
        uint256[] tagIds,
        uint256 indexed targetId,
        string recordType,
        address indexed channel,
        address tagger,
        AttributionMode attributionMode
    );

    /**
     * @dev emitted when a tagging record is updated.
     *
     * @param taggingRecordId tagging record being updated.
     * @param action Type of update applied as TaggingAction enum.
     * @param tagIds Current tag IDs after the update.
     */
    event TaggingRecordUpdated(uint256 indexed taggingRecordId, TaggingAction action, uint256[] tagIds);

    /**
     * @dev emitted when admin batch sets tag usage counts.
     *
     * @param tagIds Array of tag IDs updated.
     * @param counts Array of new usage counts.
     */
    event TagUsageCountsUpdated(uint256[] tagIds, uint256[] counts);

    /**
     * @dev emitted when ETS participant draws down funds accrued to their contract or wallet.
     *
     * @param who contract or wallet address being drawn down.
     * @param amount amount being drawn down.
     */
    event FundsWithdrawn(address indexed who, uint256 amount);

    /**
     * @dev emitted when a tagger directly modifies their own tagging record via escape hatch.
     *
     * @param taggingRecordId (indexed) tagging record being modified.
     * @param tagger (indexed) address of the tagger who modified the record.
     * @param action the tagging action performed.
     */
    event TaggerSelfModified(uint256 indexed taggingRecordId, address indexed tagger, TaggingAction action);

    // ============ PUBLIC INTERFACE ============

    /**
     * @notice Create a new tagging record.
     *
     * Requirements:
     *
     *   - Caller must be channel contract.
     *   - TAG coin(s) and TargetId must exist.
     *   - No record may exist for (targetId, recordType, caller, tagger); reverts with
     *     TaggingRecordAlreadyExists otherwise. Use the append/replace/remove paths to
     *     modify an existing record.
     *
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _targetId targetId of the URI being tagged. See ETSTarget.sol
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _tagger Address calling Channel contract to create tagging record.
     */
    function createTaggingRecord(
        uint256[] memory _tagIds,
        uint256 _targetId,
        string calldata _recordType,
        address _tagger
    ) external payable;

    /**
     * @notice Get or create TAG from tag string.
     *
     * Combo function that accepts a tag string and returns corresponding TAG ID if it exists,
     * or if it doesn't exist, creates a new TAG and then returns corresponding ID.
     *
     * Only ETS Channel contracts may call this function.
     *
     * @param _tag Tag string.
     * @param _creator Address credited with creating TAG.
     * @return tagId Sequential TAG ID.
     */
    function getOrCreateTagId(string calldata _tag, address payable _creator) external payable returns (uint256 tagId);

    /**
     * @notice Create TAG from tag string.
     *
     * Reverts if tag exists or is invalid.
     *
     * Only ETS Channel contracts may call this function.
     *
     * @param _tag Tag string.
     * @param _creator Address credited with creating TAG.
     * @return tagId Sequential TAG ID.
     */
    function createTag(string calldata _tag, address payable _creator) external payable returns (uint256 tagId);

    /**
     * @notice Mint a TAG coin for an existing tag.
     *
     * Only ETS Channel contracts may call this function.
     *
     * @param _tagId Sequential TAG ID.
     * @param _minter Address initiating the mint (EOA).
     * @return coinAddress Deployed Clanker ERC-20 coin address.
     */
    function mintTagCoin(uint256 _tagId, address _minter) external payable returns (address coinAddress);

    /**
     * @notice Apply one or more tags to a targetURI using tagging record raw client input data.
     *
     * Like its sister function applyTagsWithCompositeKey, records new ETS Tagging Record or appends tags to an
     * existing record if found to already exist. This function differs in that it creates new ETS target records
     * and TAG tokens for novel targetURIs and hashtag strings respectively. This function can only be called by
     * Channel contracts.
     *
     * Fees (every raw-input write path): msg.value must equal exactly
     * `newTagCount * taggingFee + (targetDataVersion != 0 ? targetDataFee : 0)`, where newTagCount
     * is the number of tags the action actually adds. A no-op append still pays targetDataFee
     * when it carries an envelope, and any mismatch reverts with WrongFeeSupplied.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _tagger Address that calls Channel to tag a targetURI.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     */
    function applyTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel
    ) external payable;

    /**
     * @notice Apply tags from raw input while explicitly persisting attribution mode
     * for Channel API and legacy channel callers that have already resolved provenance.
     *
     * When the tagging record already exists, the tags are appended to it and the
     * Provenance Floor applies: reverts with ProvenanceFloorViolated if `_attributionMode`
     * is weaker than the record's stored attribution mode.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _tagger Address that calls Channel to tag a targetURI.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     * @param _attributionMode Resolved attribution mode to persist on record creation, and
     * to check against the stored mode when appending to an existing record.
     */
    function applyTagsWithRawInputAndMode(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) external payable;

    /**
     * @notice Apply one or more tags to a targetId using using tagging record composite key.
     *
     * Records new ETS Tagging Record to the blockchain or appends tags if Tagging Record already exists. TAG coins and
     * targetId are created if they don't exist. Caller must be Channel contract.
     *
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _targetId targetId of the URI being tagged. See ETSTarget.sol
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _tagger Address of that calls Channel to create tagging record.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     */
    function applyTagsWithCompositeKey(
        uint256[] calldata _tagIds,
        uint256 _targetId,
        string memory _recordType,
        address payable _tagger,
        address _channel
    ) external payable;

    /**
     * @notice Replace entire tag set in tagging record using raw data for record lookup.
     *
     * If supplied tag strings don't have CTAGs, new ones are minted.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _tagger Address that calls Channel to tag a targetURI.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     */
    function replaceTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel
    ) external payable;

    /**
     * @notice Replace tags from raw input while enforcing the Provenance Floor
     * against the supplied attribution mode.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _tagger Address that calls Channel to tag a targetURI.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     * @param _attributionMode Resolved attribution mode for this modification request.
     */
    function replaceTagsWithRawInputAndMode(
        TaggingRecordRawInput calldata _rawInput,
        address payable _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) external payable;

    /**
     * @notice Replace entire tag set in tagging record using composite key for record lookup.
     *
     * This function overwrites the tags in a tagging record with the supplied tags, only
     * charging for the new tags in the replacement set.
     *
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _targetId targetId of the URI being tagged. See ETSTarget.sol
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _tagger Address of that calls Channel to create tagging record.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     */
    function replaceTagsWithCompositeKey(
        uint256[] calldata _tagIds,
        uint256 _targetId,
        string memory _recordType,
        address payable _tagger,
        address _channel
    ) external payable;

    /**
     * @notice Remove one or more tags from a tagging record using raw data for record lookup.
     *
     * Removing tags carries no tagging fee, but a non-empty target-data envelope costs
     * targetDataFee like every other raw-input action: msg.value must equal exactly
     * targetDataFee when targetDataVersion != 0, and 0 otherwise (WrongFeeSupplied).
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _tagger Address that calls Channel to tag a targetURI.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     */
    function removeTagsWithRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        address _channel
    ) external payable;

    /**
     * @notice Remove tags from raw input while enforcing the Provenance Floor
     * against the supplied attribution mode.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _tagger Address that calls Channel to tag a targetURI.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     * @param _attributionMode Resolved attribution mode for this modification request.
     */
    function removeTagsWithRawInputAndMode(
        TaggingRecordRawInput calldata _rawInput,
        address _tagger,
        address _channel,
        AttributionMode _attributionMode
    ) external payable;

    /**
     * @notice Remove one or more tags from a tagging record using composite key for record lookup.
     *
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _targetId targetId of the URI being tagged. See ETSTarget.sol
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _tagger Address of that calls Channel to create tagging record.
     * @param _channel Address of Channel contract that facilitated tagging record. Must equal
     * msg.sender (the executing channel); reverts with ChannelNotCaller otherwise.
     */
    function removeTagsWithCompositeKey(
        uint256[] calldata _tagIds,
        uint256 _targetId,
        string memory _recordType,
        address payable _tagger,
        address _channel
    ) external;

    /**
     * @notice Append one or more tags to a tagging record.
     *
     * @param _taggingRecordId tagging record being updated.
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _tagger Address of that calls Channel to tag a targetURI.
     */
    function appendTags(uint256 _taggingRecordId, uint256[] calldata _tagIds, address _tagger) external payable;

    /**
     * @notice Replaces tags in tagging record.
     *
     * This function overwrites the tags in a tagging record with the supplied tags, only
     * charging for the new tags in the replacement set.
     *
     * @param _taggingRecordId tagging record being updated.
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _tagger Address of that calls Channel to tag a targetURI.
     */
    function replaceTags(uint256 _taggingRecordId, uint256[] calldata _tagIds, address _tagger) external payable;

    /**
     * @notice Remove one or more tags from a tagging record.
     *
     * @param _taggingRecordId tagging record being updated.
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _tagger Address of that calls Channel to tag a targetURI.
     */
    function removeTags(uint256 _taggingRecordId, uint256[] calldata _tagIds, address _tagger) external;

    /**
     * @notice Function for withdrawing funds from an accrual account. Can be called by the account owner
     * or on behalf of the account. Does nothing when there is nothing due to the account.
     *
     * @param _account Address of account being drawn down and which will receive the funds.
     */
    function drawDown(address payable _account) external;

    /**
     * @notice Allows a tagger to directly modify tags on their own tagging record
     * without going through a channel. This is the tagger sovereignty escape hatch.
     *
     * @dev This function does NOT require the caller to be a channel. The caller must be
     * the original tagger of the record. This intentionally bypasses channel-gated access
     * to provide tagger sovereignty.
     *
     * Fees are charged for APPEND/REPLACE (new tags only), free for REMOVE.
     * All tag IDs must already exist (no tag creation via escape hatch).
     * Event is only emitted when the record is actually modified (no-ops are silent).
     *
     * @param _taggingRecordId The tagging record to modify.
     * @param _tagIds Array of tag IDs to append, replace with, or remove.
     * @param _action The action to perform (APPEND, REPLACE, REMOVE).
     */
    function taggerModifyTags(
        uint256 _taggingRecordId,
        uint256[] calldata _tagIds,
        TaggingAction _action
    ) external payable;

    /**
     * @notice Batch set tag usage counts for backfill purposes.
     * Only callable by admin.
     *
     * @param _tagIds Array of tag IDs.
     * @param _counts Array of usage counts corresponding to each tag ID.
     */
    function batchSetTagUsageCounts(uint256[] calldata _tagIds, uint256[] calldata _counts) external;

    // ============ PUBLIC VIEW FUNCTIONS ============

    /**
     * @notice Get the number of times a tag has been applied in tagging records.
     *
     * @param _tagId Sequential tag ID.
     * @return Number of times the tag has been applied.
     */
    function getTagAppliedInTaggingRecord(uint256 _tagId) external view returns (uint256);

    /**
     * @notice Compute a taggingRecordId from raw input.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _channel Address of tagging record Channel contract.
     * @param _tagger Address interacting with Channel to tag content ("Tagger").
     *
     * @return taggingRecordId Unique identifier for a tagging record.
     */
    function computeTaggingRecordIdFromRawInput(
        TaggingRecordRawInput calldata _rawInput,
        address _channel,
        address _tagger
    ) external view returns (uint256 taggingRecordId);

    /**
     * @notice Compute & return a taggingRecordId.
     *
     * Every TaggingRecord in ETS is mapped to by it's taggingRecordId. This Id is a composite key
     * composed of targetId, recordType, channel contract address and tagger address hashed and cast as a uint256.
     *
     * @param _targetId Id of target being tagged (see ETSTarget.sol).
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _channel Address of tagging record Channel contract.
     * @param _tagger Address interacting with Channel to tag content ("Tagger").
     *
     * @return taggingRecordId Unique identifier for a tagging record.
     */
    function computeTaggingRecordIdFromCompositeKey(
        uint256 _targetId,
        string memory _recordType,
        address _channel,
        address _tagger
    ) external pure returns (uint256 taggingRecordId);

    /**
     * @notice Compute the protocol fee (msg.value) for one raw input and desired action.
     *
     * The fee is the tagging fee for the tags the action adds plus, when the input carries a
     * non-empty target-data envelope (targetDataVersion != 0), targetDataFee. The envelope
     * term applies to every action, REMOVE included.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _channel Address of tagging record Channel contract.
     * @param _tagger Address interacting with Channel to tag content ("Tagger").
     * @param _action Integer representing action to be performed according to enum TaggingAction.
     *
     * @return fee Protocol fee in wei: tagging fee plus any target-data fee.
     * @return tagCount Number of new tags being added to tagging record.
     */
    function computeTaggingFeeFromRawInput(
        TaggingRecordRawInput memory _rawInput,
        address _channel,
        address _tagger,
        TaggingAction _action
    ) external view returns (uint256 fee, uint256 tagCount);

    /**
     * @notice Compute tagging fee for TAG coins, tagging record composite key and desired action.
     *
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _channel Address of tagging record Channel contract.
     * @param _tagger Address interacting with Channel to tag content ("Tagger").
     * @param _action Integer representing action to be performed according to enum TaggingAction.
     *
     * @return fee Calculated tagging fee in ETH.
     * @return tagCount Number of new tags being added to tagging record.
     */
    function computeTaggingFeeFromCompositeKey(
        uint256[] memory _tagIds,
        uint256 _targetId,
        string calldata _recordType,
        address _channel,
        address _tagger,
        TaggingAction _action
    ) external view returns (uint256 fee, uint256 tagCount);

    /**
     * @notice Compute tagging fee for TAG coins, tagging record id and desired action.
     *
     * If the global, service wide tagging fee is set (see ETS.taggingFee() & ETS.setTaggingFee()) ETS charges a per tag for all
     * new tags applied to a tagging record. This applies to both new tagging records and modified tagging records.
     *
     * Computing the tagging fee involves checking to see if a tagging record exists and if so, given the desired action
     * (append or replace) determining the number of new tags being added and multiplying by the ETS per tag fee.
     *
     * @param _taggingRecordId Id of tagging record.
     * @param _tagIds Array of sequential TAG IDs from ETSToken.
     * @param _action Integer representing action to be performed according to enum TaggingAction.
     *
     * @return fee Calculated tagging fee in ETH.
     * @return tagCount Number of new tags being added to tagging record.
     */
    function computeTaggingFee(
        uint256 _taggingRecordId,
        uint256[] memory _tagIds,
        TaggingAction _action
    ) external view returns (uint256 fee, uint256 tagCount);

    /**
     * @notice Quote the protocol-fee portion of a sequential raw-input request exactly as
     * ETS would execute it, including same-request mutations against the same record.
     * Each input contributes the tagging fee for the tags it adds plus targetDataFee when it
     * carries a non-empty target-data envelope (every action, REMOVE included).
     *
     * @param _inputs Raw input records in execution order.
     * @param _channel Address of the channel that will execute the request.
     * @param _tagger Address attributed as the tagger.
     * @param _action Requested tagging action.
     * @param _attributionMode Requested attribution mode for provenance-floor checks.
     *
     * @return protocolFee Total protocol fee across the request.
     * @return recordCount Number of raw input records in the request.
     * @return totalTags Total number of tag strings across the request.
     * @return maxTagsPerRecordSeen Maximum tag count seen in any one raw input record.
     */
    function quoteTaggingRequestFromRawInput(
        TaggingRecordRawInput[] calldata _inputs,
        address _channel,
        address _tagger,
        TaggingAction _action,
        AttributionMode _attributionMode
    ) external view returns (uint256 protocolFee, uint32 recordCount, uint32 totalTags, uint32 maxTagsPerRecordSeen);

    /**
     * @notice Retrieve a tagging record from it's raw input.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _channel Address of tagging record Channel contract.
     * @param _tagger Address interacting with Channel to tag content ("Tagger").
     *
     * @return tagIds Sequential TAG IDs.
     * @return targetId TargetId that was tagged.
     * @return recordType Type of tagging record.
     * @return channel Address of tagging record Channel contract.
     * @return tagger Address interacting with Channel to tag content ("Tagger").
     */
    function getTaggingRecordFromRawInput(
        TaggingRecordRawInput memory _rawInput,
        address _channel,
        address _tagger
    )
        external
        view
        returns (uint256[] memory tagIds, uint256 targetId, string memory recordType, address channel, address tagger);

    /**
     * @notice Retrieve a tagging record from composite key parts.
     *
     * @param _targetId Id of target being tagged.
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _channel Address of Channel contract that wrote tagging record.
     * @param _tagger Address of wallet that initiated tagging record via channel.
     *
     * @return tagIds Sequential TAG IDs.
     * @return targetId TargetId that was tagged.
     * @return recordType Type of tagging record.
     * @return channel Address of tagging record Channel contract.
     * @return tagger Address interacting with Channel to tag content ("Tagger").
     */
    function getTaggingRecordFromCompositeKey(
        uint256 _targetId,
        string memory _recordType,
        address _channel,
        address _tagger
    )
        external
        view
        returns (uint256[] memory tagIds, uint256 targetId, string memory recordType, address channel, address tagger);

    /**
     * @notice Retrieve a tagging record from Id.
     *
     * @param _id taggingRecordId.
     *
     * @return tagIds Sequential TAG IDs.
     * @return targetId TargetId that was tagged.
     * @return recordType Type of tagging record.
     * @return channel Address of tagging record Channel contract.
     * @return tagger Address interacting with Channel to tag content ("Tagger").
     */
    function getTaggingRecordFromId(
        uint256 _id
    )
        external
        view
        returns (uint256[] memory tagIds, uint256 targetId, string memory recordType, address channel, address tagger);

    /**
     * @notice Return the stored attribution mode for a tagging record.
     *
     * @param _id taggingRecordId.
     * @return attributionMode Stored attribution mode for the record.
     */
    function getTaggingRecordAttributionMode(uint256 _id) external view returns (AttributionMode attributionMode);

    /**
     * @notice Check that a tagging record exists for given raw input.
     *
     * @param _rawInput Raw client input data formed as TaggingRecordRawInput struct.
     * @param _channel Address of tagging record Channel contract.
     * @param _tagger Address interacting with Channel to tag content ("Tagger").
     *
     * @return boolean; true for exists, false for not.
     */
    function taggingRecordExistsByRawInput(
        TaggingRecordRawInput memory _rawInput,
        address _channel,
        address _tagger
    ) external view returns (bool);

    /**
     * @notice Check that a tagging record exists by its composite key parts.
     *
     * @param _targetId Id of target being tagged.
     * @param _recordType Arbitrary identifier for type of tagging record.
     * @param _channel Address of Channel contract that wrote tagging record.
     * @param _tagger Address of wallet that initiated tagging record via channel.
     *
     * @return boolean; true for exists, false for not.
     */
    function taggingRecordExistsByCompositeKey(
        uint256 _targetId,
        string memory _recordType,
        address _channel,
        address _tagger
    ) external view returns (bool);

    /**
     * @notice Check that a tagging record exists by its Id.
     *
     * @param _taggingRecordId taggingRecordId.
     *
     * @return boolean; true for exists, false for not.
     */
    function taggingRecordExists(uint256 _taggingRecordId) external view returns (bool);

    /**
     * @notice Function to check how much ETH has been accrued by an address factoring in amount paid out.
     *
     * @param _account Address of the account being queried.
     * @return _due Amount of WEI due to account.
     */
    function totalDue(address _account) external view returns (uint256 _due);

    /**
     * @notice Function to retrieve the ETS platform tagging fee.
     *
     * @return tagging fee.
     */
    function taggingFee() external view returns (uint256);

    /**
     * @notice Per-input protocol fee in wei for a raw input that carries a non-empty
     * target-data envelope (targetDataVersion != 0), charged for every action on top of
     * any tagging fee and accrued to the platform treasury (TargetDataFeeAccrued).
     *
     * @return target-data fee.
     */
    function targetDataFee() external view returns (uint256);
}
