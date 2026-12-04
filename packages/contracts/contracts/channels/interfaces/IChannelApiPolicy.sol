// SPDX-License-Identifier: MIT

/**
 * @title IChannelApiPolicy
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║`
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice Public policy interface for Channel API-enabled channel writes.
 *
 * This surface is intentionally explicit:
 * - sponsored mode has authorized signers but no per-channel sponsored submitter allowlist
 * - router mode has a per-channel router submitter allowlist with lifecycle expiry
 * - replay protection is a single request-hash primitive
 * - install is a safe no-op when a channel is already initialized
 */

pragma solidity ^0.8.10;

interface IChannelApiPolicy {
    // ============ ENUMS ============

    enum AttributionMode {
        ASSERTED,
        DELEGATED,
        SELF,
        IMPLICIT_SELF
    }

    enum FundingMode {
        DIRECT,
        ROUTER,
        SPONSORED
    }

    // ============ ERRORS ============

    error ApiDisabled(address channel);
    error UnauthorizedCaller(address caller, address expectedChannel);
    error FundingModeDisabled(address channel, FundingMode mode);
    error AttributionModeDisabled(address channel, AttributionMode mode);
    error SignerNotAuthorized(address channel, address signer);
    error SignerExpired(address channel, address signer, uint64 validUntil, uint64 currentTimestamp);
    error SubmitterNotAuthorized(address channel, address submitter, FundingMode mode);
    error SubmitterExpired(
        address channel,
        address submitter,
        FundingMode mode,
        uint64 validUntil,
        uint64 currentTimestamp
    );
    error RequestHashAlreadyConsumed(address channel, bytes32 requestHash);
    error StalePolicyRevision(address channel, uint64 expectedRevision, uint64 currentRevision);
    error SpendCapExceeded(
        address channel,
        uint256 totalFeeWei,
        uint256 spentInWindowWei,
        uint256 spendCapWei,
        uint256 windowSeconds
    );
    error FeeCeilingExceeded(address channel, uint256 totalFeeWei, uint256 maxFeePerRequestWei);
    error RecordCountLimitExceeded(address channel, uint32 recordCount, uint32 maxRecordsPerRequest);
    error TagsPerRecordLimitExceeded(address channel, uint32 seen, uint32 maxTagsPerRecord);
    error TotalTagsLimitExceeded(address channel, uint32 totalTags, uint32 maxTagsPerRequest);

    // ============ ENABLEMENT ============

    function isInstalled(address channel) external view returns (bool);
    function apiEnabled(address channel) external view returns (bool);
    function isFundingModeEnabled(address channel, FundingMode mode) external view returns (bool);
    function isAttributionModeAccepted(address channel, AttributionMode mode) external view returns (bool);

    // ============ AUTHORIZATION ============

    function isAuthorizedSigner(address channel, address signer) external view returns (bool);
    function signerValidUntil(address channel, address signer) external view returns (uint64);
    function isRouterSubmitter(address channel, address submitter) external view returns (bool);
    function routerSubmitterValidUntil(address channel, address submitter) external view returns (uint64);
    function isRouterSubmitterEmergencyDisabled(address channel, address submitter) external view returns (bool);

    // Sponsored mode intentionally has no per-channel submitter allowlist.
    // The recovered request signer is the sole trust object for sponsored writes.

    // ============ REPLAY PROTECTION ============

    function isRequestHashConsumed(address channel, bytes32 requestHash) external view returns (bool);

    // ============ OFFCHAIN DELEGATION ============

    function taggerEpoch(address tagger) external view returns (uint256);
    function bumpEpoch() external;

    // ============ FRESHNESS ============

    function policyRevision(address channel) external view returns (uint64);

    // ============ RISK CAPS ============

    function maxFeePerRequestWei(address channel) external view returns (uint256);
    function spendCapPerWindowWei(address channel) external view returns (uint256 cap, uint256 windowSec);
    function spentInCurrentWindow(address channel) external view returns (uint256);
    function maxRecordsPerRequest(address channel) external view returns (uint32);
    function maxTagsPerRecord(address channel) external view returns (uint32);
    function maxTagsPerRequest(address channel) external view returns (uint32);

    // ============ VALIDATION ============

    /**
     * @notice Validates channel policy and consumes the request hash on success.
     *
     * @dev IMPLICIT_SELF is a protocol carve-out:
     * it skips API-only gates (`apiEnabled`, funding-mode enablement, attribution-mode allowlist)
     * while still enforcing universal channel safety bounds like request sizing, fee ceilings,
     * spend caps, policy revision freshness, and request-hash replay protection.
     */
    function validateAndConsume(
        address channel,
        bytes32 requestHash,
        AttributionMode attributionMode,
        FundingMode fundingMode,
        uint64 expectedPolicyRevision,
        uint256 totalFeeWei,
        uint32 recordCount,
        uint32 maxTagsPerRecordSeen,
        uint32 totalTags
    ) external returns (bool);

    // ============ INSTALL LIFECYCLE ============

    /**
     * @notice Initializes policy state for a channel if not already installed.
     *
     * @dev Safe no-op on duplicate calls. Emits `ChannelPolicyInstalled` only the first time.
     * ETSChannelFactory uses this for new channels and ops scripts use it for backfill.
     */
    function install(address channel) external;

    // ============ EVENTS ============

    event ChannelPolicyInstalled(address indexed channel, address indexed installer, uint256 blockNumber);
    event ApiEnabledChanged(address indexed channel, bool enabled);
    event FundingModeToggled(address indexed channel, FundingMode indexed mode, bool enabled);
    event AttributionModeToggled(address indexed channel, AttributionMode indexed mode, bool enabled);
    event SignerAdded(address indexed channel, address indexed signer, uint64 validUntil);
    event SignerRemoved(address indexed channel, address indexed signer);
    event RouterSubmitterAdded(address indexed channel, address indexed submitter, uint64 validUntil);
    event RouterSubmitterRemoved(address indexed channel, address indexed submitter);
    event RiskCapsUpdated(
        address indexed channel,
        uint256 maxFeePerRequestWei,
        uint256 spendCapPerWindowWei,
        uint256 windowSec
    );
    event RequestSizeLimitsUpdated(address indexed channel, uint32 maxRecords, uint32 maxTagsPerRecord, uint32 maxTags);
    event RequestAuthorized(
        address indexed channel,
        bytes32 indexed requestHash,
        AttributionMode attributionMode,
        FundingMode fundingMode
    );
    event RouterSubmitterDisabledByEmergency(address indexed channel, address indexed submitter);
    event TaggerEpochBumped(address indexed tagger, uint256 newEpoch);
    event PolicyRevisionBumped(address indexed channel, uint64 newRevision, bytes32 reasonCode);
}
