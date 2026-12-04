// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETSChannel } from "../interfaces/IETSChannel.sol";
import { IChannelApiPolicy } from "../interfaces/IChannelApiPolicy.sol";

/**
 * @title ChannelApiPolicyPlugin
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 * @notice Per-channel policy registry for Channel API-enabled writes.
 *
 * @dev This singleton stores policy state keyed by channel address and tagger address.
 * It is called explicitly by the upcoming unified ETSChannel entry points rather than
 * participating in the legacy hook pipeline.
 */
contract ChannelApiPolicyPlugin is IChannelApiPolicy {
    // Fresh installs stay API-locked while preserving the direct IMPLICIT_SELF path.
    uint32 private constant DEFAULT_MAX_RECORDS_PER_REQUEST = 1;
    uint32 private constant DEFAULT_MAX_TAGS_PER_RECORD = 5;
    uint32 private constant DEFAULT_MAX_TAGS_PER_REQUEST = 5;
    uint256 private constant DEFAULT_MAX_FEE_PER_REQUEST_WEI = type(uint256).max;
    uint256 private constant DEFAULT_SPEND_CAP_PER_WINDOW_WEI = type(uint256).max;
    uint256 private constant DEFAULT_SPEND_CAP_WINDOW_SECONDS = 1 hours;

    bytes32 private constant REASON_API_ENABLED = "API_ENABLED";
    bytes32 private constant REASON_FUNDING_MODE = "FUNDING_MODE";
    bytes32 private constant REASON_ATTRIBUTION_MODE = "ATTRIBUTION_MODE";
    bytes32 private constant REASON_SIGNER_ADDED = "SIGNER_ADDED";
    bytes32 private constant REASON_SIGNER_REMOVED = "SIGNER_REMOVED";
    bytes32 private constant REASON_ROUTER_SUBMITTER_ADDED = "ROUTER_SUBMITTER_ADDED";
    bytes32 private constant REASON_ROUTER_SUBMITTER_REMOVED = "ROUTER_SUBMITTER_REMOVED";
    bytes32 private constant REASON_RISK_CAPS = "RISK_CAPS";
    bytes32 private constant REASON_REQUEST_LIMITS = "REQUEST_LIMITS";
    bytes32 private constant REASON_ROUTER_EMERGENCY = "ROUTER_EMERGENCY";

    struct ChannelPolicyState {
        bool installed;
        bool apiEnabled;
        uint8 fundingModeMask;
        uint8 attributionModeMask;
        uint64 policyRevision;
        uint64 currentWindowStartedAt;
        uint256 maxFeePerRequestWei;
        uint256 spendCapPerWindowWei;
        uint256 windowSec;
        uint256 spentInCurrentWindow;
        uint32 maxRecordsPerRequest;
        uint32 maxTagsPerRecord;
        uint32 maxTagsPerRequest;
    }

    mapping(address => ChannelPolicyState) private channelPolicy;
    mapping(address => mapping(address => uint64)) private signerValidUntilByChannel;
    mapping(address => mapping(address => uint64)) private routerSubmitterValidUntilByChannel;
    mapping(address => mapping(address => bool)) private routerSubmitterEmergencyDisabledByChannel;
    mapping(address => mapping(bytes32 => bool)) private requestHashConsumedByChannel;
    mapping(address => uint256) private taggerEpochByAddress;

    error CallerNotChannelOwner();
    error ChannelNotInstalled(address channel);
    error AddressCannotBeZero();
    error ValidUntilCannotBeZero();
    error FundingModeNotConfigurable(FundingMode mode);
    error AttributionModeNotConfigurable(AttributionMode mode);

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    modifier onlyInstalledChannel(address _channel) {
        if (!channelPolicy[_channel].installed) revert ChannelNotInstalled(_channel);
        _;
    }

    // ============ ENABLEMENT ============

    function isInstalled(address _channel) external view override returns (bool) {
        return channelPolicy[_channel].installed;
    }

    function apiEnabled(address _channel) external view override returns (bool) {
        ChannelPolicyState storage state = channelPolicy[_channel];
        return state.installed && state.apiEnabled;
    }

    function isFundingModeEnabled(address _channel, FundingMode _mode) external view override returns (bool) {
        ChannelPolicyState storage state = channelPolicy[_channel];
        return _isFundingModeEnabled(state, _mode);
    }

    function isAttributionModeAccepted(address _channel, AttributionMode _mode) external view override returns (bool) {
        ChannelPolicyState storage state = channelPolicy[_channel];
        return _isAttributionModeAccepted(state, _mode);
    }

    // ============ AUTHORIZATION ============

    function isAuthorizedSigner(address _channel, address _signer) external view override returns (bool) {
        if (!channelPolicy[_channel].installed) return false;
        uint64 validUntil = signerValidUntilByChannel[_channel][_signer];
        return validUntil != 0 && uint256(validUntil) >= block.timestamp;
    }

    function signerValidUntil(address _channel, address _signer) external view override returns (uint64) {
        return signerValidUntilByChannel[_channel][_signer];
    }

    function isRouterSubmitter(address _channel, address _submitter) external view override returns (bool) {
        if (!channelPolicy[_channel].installed) return false;
        if (routerSubmitterEmergencyDisabledByChannel[_channel][_submitter]) return false;

        uint64 validUntil = routerSubmitterValidUntilByChannel[_channel][_submitter];
        return validUntil != 0 && uint256(validUntil) >= block.timestamp;
    }

    function routerSubmitterValidUntil(address _channel, address _submitter) external view override returns (uint64) {
        return routerSubmitterValidUntilByChannel[_channel][_submitter];
    }

    function isRouterSubmitterEmergencyDisabled(
        address _channel,
        address _submitter
    ) external view override returns (bool) {
        return routerSubmitterEmergencyDisabledByChannel[_channel][_submitter];
    }

    // ============ REPLAY PROTECTION ============

    function isRequestHashConsumed(address _channel, bytes32 _requestHash) external view override returns (bool) {
        return requestHashConsumedByChannel[_channel][_requestHash];
    }

    // ============ OFFCHAIN DELEGATION ============

    function taggerEpoch(address _tagger) external view override returns (uint256) {
        return taggerEpochByAddress[_tagger];
    }

    function bumpEpoch() external override {
        uint256 newEpoch = taggerEpochByAddress[msg.sender] + 1;
        taggerEpochByAddress[msg.sender] = newEpoch;
        emit TaggerEpochBumped(msg.sender, newEpoch);
    }

    // ============ FRESHNESS ============

    function policyRevision(address _channel) external view override returns (uint64) {
        return channelPolicy[_channel].policyRevision;
    }

    // ============ RISK CAPS ============

    function maxFeePerRequestWei(address _channel) external view override returns (uint256) {
        return channelPolicy[_channel].maxFeePerRequestWei;
    }

    function spendCapPerWindowWei(address _channel) external view override returns (uint256 cap, uint256 windowSec) {
        ChannelPolicyState storage state = channelPolicy[_channel];
        return (state.spendCapPerWindowWei, state.windowSec);
    }

    function spentInCurrentWindow(address _channel) external view override returns (uint256) {
        ChannelPolicyState storage state = channelPolicy[_channel];
        return _isSpendWindowExpired(state) ? 0 : state.spentInCurrentWindow;
    }

    function maxRecordsPerRequest(address _channel) external view override returns (uint32) {
        return channelPolicy[_channel].maxRecordsPerRequest;
    }

    function maxTagsPerRecord(address _channel) external view override returns (uint32) {
        return channelPolicy[_channel].maxTagsPerRecord;
    }

    function maxTagsPerRequest(address _channel) external view override returns (uint32) {
        return channelPolicy[_channel].maxTagsPerRequest;
    }

    // ============ VALIDATION ============

    function validateAndConsume(
        address _channel,
        bytes32 _requestHash,
        AttributionMode _attributionMode,
        FundingMode _fundingMode,
        uint64 _expectedPolicyRevision,
        uint256 _totalFeeWei,
        uint32 _recordCount,
        uint32 _maxTagsPerRecordSeen,
        uint32 _totalTags
    ) external override returns (bool) {
        if (msg.sender != _channel) revert UnauthorizedCaller(msg.sender, _channel);

        ChannelPolicyState storage state = channelPolicy[_channel];
        if (!state.installed) revert ChannelNotInstalled(_channel);

        _validateAttributionAndFunding(state, _channel, _attributionMode, _fundingMode);

        if (_expectedPolicyRevision != state.policyRevision) {
            revert StalePolicyRevision(_channel, _expectedPolicyRevision, state.policyRevision);
        }

        _validateLimits(state, _channel, _recordCount, _maxTagsPerRecordSeen, _totalTags);

        bool resetSpendWindow = _validateBudget(state, _channel, _totalFeeWei, _fundingMode);

        if (requestHashConsumedByChannel[_channel][_requestHash]) {
            revert RequestHashAlreadyConsumed(_channel, _requestHash);
        }

        _applySpendWindowState(state, resetSpendWindow, _totalFeeWei, _fundingMode);
        requestHashConsumedByChannel[_channel][_requestHash] = true;

        emit RequestAuthorized(_channel, _requestHash, _attributionMode, _fundingMode);
        return true;
    }

    // ============ INSTALL LIFECYCLE ============

    function install(address _channel) external override {
        if (_channel == address(0)) revert AddressCannotBeZero();

        ChannelPolicyState storage state = channelPolicy[_channel];
        if (state.installed) return;

        state.installed = true;
        state.maxFeePerRequestWei = DEFAULT_MAX_FEE_PER_REQUEST_WEI;
        state.spendCapPerWindowWei = DEFAULT_SPEND_CAP_PER_WINDOW_WEI;
        state.windowSec = DEFAULT_SPEND_CAP_WINDOW_SECONDS;
        state.currentWindowStartedAt = uint64(block.timestamp);
        state.maxRecordsPerRequest = DEFAULT_MAX_RECORDS_PER_REQUEST;
        state.maxTagsPerRecord = DEFAULT_MAX_TAGS_PER_RECORD;
        state.maxTagsPerRequest = DEFAULT_MAX_TAGS_PER_REQUEST;

        emit ChannelPolicyInstalled(_channel, msg.sender, block.number);
    }

    // ============ OWNER CONFIG ============

    function setApiEnabled(
        address _channel,
        bool _enabled
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        ChannelPolicyState storage state = channelPolicy[_channel];
        if (state.apiEnabled == _enabled) return;

        state.apiEnabled = _enabled;

        emit ApiEnabledChanged(_channel, _enabled);
        _bumpPolicyRevision(_channel, state, REASON_API_ENABLED);
    }

    function setFundingMode(
        address _channel,
        FundingMode _mode,
        bool _enabled
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        if (_mode == FundingMode.DIRECT) revert FundingModeNotConfigurable(_mode);

        ChannelPolicyState storage state = channelPolicy[_channel];
        uint8 updatedMask = _setBit(state.fundingModeMask, _fundingModeBit(_mode), _enabled);
        if (updatedMask == state.fundingModeMask) return;

        state.fundingModeMask = updatedMask;

        emit FundingModeToggled(_channel, _mode, _enabled);
        _bumpPolicyRevision(_channel, state, REASON_FUNDING_MODE);
    }

    function setAttributionMode(
        address _channel,
        AttributionMode _mode,
        bool _enabled
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        if (_mode == AttributionMode.IMPLICIT_SELF) revert AttributionModeNotConfigurable(_mode);

        ChannelPolicyState storage state = channelPolicy[_channel];
        uint8 updatedMask = _setBit(state.attributionModeMask, _attributionModeBit(_mode), _enabled);
        if (updatedMask == state.attributionModeMask) return;

        state.attributionModeMask = updatedMask;

        emit AttributionModeToggled(_channel, _mode, _enabled);
        _bumpPolicyRevision(_channel, state, REASON_ATTRIBUTION_MODE);
    }

    function addSigner(
        address _channel,
        address _signer,
        uint64 _validUntil
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        if (_signer == address(0)) revert AddressCannotBeZero();
        if (_validUntil == 0) revert ValidUntilCannotBeZero();

        if (signerValidUntilByChannel[_channel][_signer] == _validUntil) return;

        signerValidUntilByChannel[_channel][_signer] = _validUntil;

        emit SignerAdded(_channel, _signer, _validUntil);
        _bumpPolicyRevision(_channel, channelPolicy[_channel], REASON_SIGNER_ADDED);
    }

    function removeSigner(address _channel, address _signer) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        if (signerValidUntilByChannel[_channel][_signer] == 0) return;

        delete signerValidUntilByChannel[_channel][_signer];

        emit SignerRemoved(_channel, _signer);
        _bumpPolicyRevision(_channel, channelPolicy[_channel], REASON_SIGNER_REMOVED);
    }

    function addRouterSubmitter(
        address _channel,
        address _submitter,
        uint64 _validUntil
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        if (_submitter == address(0)) revert AddressCannotBeZero();
        if (_validUntil == 0) revert ValidUntilCannotBeZero();

        bool wasEmergencyDisabled = routerSubmitterEmergencyDisabledByChannel[_channel][_submitter];
        if (routerSubmitterValidUntilByChannel[_channel][_submitter] == _validUntil && !wasEmergencyDisabled) return;

        routerSubmitterValidUntilByChannel[_channel][_submitter] = _validUntil;
        delete routerSubmitterEmergencyDisabledByChannel[_channel][_submitter];

        emit RouterSubmitterAdded(_channel, _submitter, _validUntil);
        _bumpPolicyRevision(_channel, channelPolicy[_channel], REASON_ROUTER_SUBMITTER_ADDED);
    }

    function removeRouterSubmitter(
        address _channel,
        address _submitter
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        bool hasEntry = routerSubmitterValidUntilByChannel[_channel][_submitter] != 0;
        bool isEmergencyDisabled = routerSubmitterEmergencyDisabledByChannel[_channel][_submitter];
        if (!hasEntry && !isEmergencyDisabled) return;

        delete routerSubmitterValidUntilByChannel[_channel][_submitter];
        delete routerSubmitterEmergencyDisabledByChannel[_channel][_submitter];

        emit RouterSubmitterRemoved(_channel, _submitter);
        _bumpPolicyRevision(_channel, channelPolicy[_channel], REASON_ROUTER_SUBMITTER_REMOVED);
    }

    function setRiskCaps(
        address _channel,
        uint256 _maxFeePerRequestWei,
        uint256 _spendCapPerWindowWei,
        uint256 _windowSec
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        ChannelPolicyState storage state = channelPolicy[_channel];

        state.maxFeePerRequestWei = _maxFeePerRequestWei;
        state.spendCapPerWindowWei = _spendCapPerWindowWei;
        state.windowSec = _windowSec;
        state.spentInCurrentWindow = 0;
        state.currentWindowStartedAt = uint64(block.timestamp);

        emit RiskCapsUpdated(_channel, _maxFeePerRequestWei, _spendCapPerWindowWei, _windowSec);
        _bumpPolicyRevision(_channel, state, REASON_RISK_CAPS);
    }

    function setRequestSizeLimits(
        address _channel,
        uint32 _maxRecordsPerRequest,
        uint32 _maxTagsPerRecord,
        uint32 _maxTagsPerRequest
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        ChannelPolicyState storage state = channelPolicy[_channel];

        if (
            state.maxRecordsPerRequest == _maxRecordsPerRequest &&
            state.maxTagsPerRecord == _maxTagsPerRecord &&
            state.maxTagsPerRequest == _maxTagsPerRequest
        ) {
            return;
        }

        state.maxRecordsPerRequest = _maxRecordsPerRequest;
        state.maxTagsPerRecord = _maxTagsPerRecord;
        state.maxTagsPerRequest = _maxTagsPerRequest;

        emit RequestSizeLimitsUpdated(_channel, _maxRecordsPerRequest, _maxTagsPerRecord, _maxTagsPerRequest);
        _bumpPolicyRevision(_channel, state, REASON_REQUEST_LIMITS);
    }

    function disableRouterSubmitterEmergency(
        address _channel,
        address _submitter
    ) external onlyInstalledChannel(_channel) onlyChannelOwner(_channel) {
        if (_submitter == address(0)) revert AddressCannotBeZero();
        if (
            routerSubmitterValidUntilByChannel[_channel][_submitter] == 0 ||
            routerSubmitterEmergencyDisabledByChannel[_channel][_submitter]
        ) {
            return;
        }

        routerSubmitterEmergencyDisabledByChannel[_channel][_submitter] = true;

        emit RouterSubmitterDisabledByEmergency(_channel, _submitter);
        _bumpPolicyRevision(_channel, channelPolicy[_channel], REASON_ROUTER_EMERGENCY);
    }

    // ============ INTERNAL ============

    function _bumpPolicyRevision(
        address _channel,
        ChannelPolicyState storage _state,
        bytes32 _reasonCode
    ) internal {
        _state.policyRevision += 1;
        emit PolicyRevisionBumped(_channel, _state.policyRevision, _reasonCode);
    }

    function _fundingModeBit(FundingMode _mode) internal pure returns (uint8) {
        if (_mode == FundingMode.DIRECT) revert FundingModeNotConfigurable(_mode);
        return uint8(1 << uint8(_mode));
    }

    function _fundingModeConsumesBudget(FundingMode _mode) internal pure returns (bool) {
        return _mode == FundingMode.DIRECT || _mode == FundingMode.ROUTER || _mode == FundingMode.SPONSORED;
    }

    function _attributionModeBit(AttributionMode _mode) internal pure returns (uint8) {
        if (_mode == AttributionMode.IMPLICIT_SELF) revert AttributionModeNotConfigurable(_mode);
        return uint8(1 << uint8(_mode));
    }

    function _setBit(uint8 _mask, uint8 _bit, bool _enabled) internal pure returns (uint8) {
        if (_enabled) return _mask | _bit;
        return _mask & ~_bit;
    }

    function _isBitSet(uint8 _mask, uint8 _bit) internal pure returns (bool) {
        return (_mask & _bit) != 0;
    }

    function _isFundingModeEnabled(ChannelPolicyState storage _state, FundingMode _mode) internal view returns (bool) {
        if (!_state.installed) return false;
        if (_mode == FundingMode.DIRECT) return true;
        return _isBitSet(_state.fundingModeMask, _fundingModeBit(_mode));
    }

    function _isAttributionModeAccepted(
        ChannelPolicyState storage _state,
        AttributionMode _mode
    ) internal view returns (bool) {
        if (!_state.installed) return false;
        if (_mode == AttributionMode.IMPLICIT_SELF) return true;
        return _isBitSet(_state.attributionModeMask, _attributionModeBit(_mode));
    }

    function _isSpendWindowExpired(ChannelPolicyState storage _state) internal view returns (bool) {
        if (!_state.installed || _state.windowSec == 0 || _state.currentWindowStartedAt == 0) return false;
        return block.timestamp > uint256(_state.currentWindowStartedAt) + _state.windowSec;
    }

    function _validateAttributionAndFunding(
        ChannelPolicyState storage _state,
        address _channel,
        AttributionMode _attributionMode,
        FundingMode _fundingMode
    ) internal view {
        if (_attributionMode == AttributionMode.IMPLICIT_SELF) return;

        if (!_state.apiEnabled) revert ApiDisabled(_channel);
        if (!_isFundingModeEnabled(_state, _fundingMode)) revert FundingModeDisabled(_channel, _fundingMode);
        if (!_isAttributionModeAccepted(_state, _attributionMode)) {
            revert AttributionModeDisabled(_channel, _attributionMode);
        }
    }

    function _validateLimits(
        ChannelPolicyState storage _state,
        address _channel,
        uint32 _recordCount,
        uint32 _maxTagsPerRecordSeen,
        uint32 _totalTags
    ) internal view {
        if (_recordCount > _state.maxRecordsPerRequest) {
            revert RecordCountLimitExceeded(_channel, _recordCount, _state.maxRecordsPerRequest);
        }
        if (_maxTagsPerRecordSeen > _state.maxTagsPerRecord) {
            revert TagsPerRecordLimitExceeded(_channel, _maxTagsPerRecordSeen, _state.maxTagsPerRecord);
        }
        if (_totalTags > _state.maxTagsPerRequest) {
            revert TotalTagsLimitExceeded(_channel, _totalTags, _state.maxTagsPerRequest);
        }
    }

    function _validateBudget(
        ChannelPolicyState storage _state,
        address _channel,
        uint256 _totalFeeWei,
        FundingMode _fundingMode
    ) internal view returns (bool resetSpendWindow) {
        resetSpendWindow = _isSpendWindowExpired(_state);
        if (!_fundingModeConsumesBudget(_fundingMode)) return resetSpendWindow;

        if (_totalFeeWei > _state.maxFeePerRequestWei) {
            revert FeeCeilingExceeded(_channel, _totalFeeWei, _state.maxFeePerRequestWei);
        }

        uint256 effectiveSpentInWindow = _state.spentInCurrentWindow;
        if (resetSpendWindow) {
            effectiveSpentInWindow = 0;
        }
        if (effectiveSpentInWindow + _totalFeeWei > _state.spendCapPerWindowWei) {
            revert SpendCapExceeded(
                _channel,
                _totalFeeWei,
                effectiveSpentInWindow,
                _state.spendCapPerWindowWei,
                _state.windowSec
            );
        }
    }

    function _applySpendWindowState(
        ChannelPolicyState storage _state,
        bool _resetSpendWindow,
        uint256 _totalFeeWei,
        FundingMode _fundingMode
    ) internal {
        if (_resetSpendWindow) {
            _state.spentInCurrentWindow = 0;
            _state.currentWindowStartedAt = uint64(block.timestamp);
        } else if (_state.currentWindowStartedAt == 0) {
            _state.currentWindowStartedAt = uint64(block.timestamp);
        }
        if (_fundingModeConsumesBudget(_fundingMode)) {
            _state.spentInCurrentWindow += _totalFeeWei;
        }
    }
}
