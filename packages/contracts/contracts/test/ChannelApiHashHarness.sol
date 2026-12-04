// SPDX-License-Identifier: MIT

pragma solidity ^0.8.10;

contract ChannelApiHashHarness {
    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant AUTHORIZED_TAG_REQUEST_TYPEHASH = keccak256(
        "AuthorizedTagRequest(uint16 requestVersion,address channel,uint8 action,uint8 attributionModeClaim,address tagger,bytes32 inputsHash,uint256 maxTotalFeeWei,uint256 deadline,uint256 chainId,bytes32 clientRequestId,uint64 policyRevision)"
    );
    bytes32 private constant DELEGATION_TYPEHASH =
        keccak256("Delegation(uint16 version,address tagger,address channel,uint256 validUntil,uint256 epoch,uint256 chainId)");
    bytes32 private constant ROUTER_EXECUTION_INTENT_TYPEHASH = keccak256(
        "RouterExecutionIntent(uint16 version,address payer,address channel,bytes32 requestHash,bytes32 swapPathHash,uint256 maxUsdcIn,uint64 policyRevision,uint256 deadline,uint256 nonce,uint256 chainId)"
    );
    bytes32 private constant ETS_CHANNEL_NAME_HASH = keccak256("ETSChannel");
    bytes32 private constant POLICY_PLUGIN_NAME_HASH = keccak256("ChannelApiPolicyPlugin");
    bytes32 private constant SETTLEMENT_ROUTER_NAME_HASH = keccak256("ChannelApiSettlementRouter");
    bytes32 private constant VERSION_HASH = keccak256("1");

    /// Extended tagging input of AUTONOMOUS-TARGET-DATA-SPEC.md §3.1: the
    /// frozen envelope fields appended after the pre-cutover fields. The only
    /// wire input since the ets-ount.5/.7 cutover; the legacy 3-field shape
    /// was deleted with no compatibility surface.
    struct ExtendedTagExecutionInput {
        string targetURI;
        string[] tagStrings;
        string recordType;
        uint16 targetDataVersion;
        bytes targetData;
    }

    struct ExtendedTagExecutionPayload {
        ExtendedTagExecutionInput[] inputs;
    }

    struct AuthorizedTagRequest {
        uint16 requestVersion;
        address channel;
        uint8 action;
        uint8 attributionModeClaim;
        address tagger;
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

    struct RouterExecutionIntent {
        uint16 version;
        address payer;
        address channel;
        bytes32 requestHash;
        bytes32 swapPathHash;
        uint256 maxUsdcIn;
        uint64 policyRevision;
        uint256 deadline;
        uint256 nonce;
        uint256 chainId;
    }

    /// The inputsHash of spec §4.1: abi.encode of the payload struct is the
    /// single outer tuple wrapping the inputs array — the wrapped form the
    /// TypeScript fixtures pin. The only payload encoding since the cutover.
    function hashExtendedTagExecutionPayload(
        ExtendedTagExecutionPayload calldata payload
    ) external pure returns (bytes32) {
        return keccak256(abi.encode(payload));
    }

    /// keccak256 over the exact envelope bytes (spec §5.1 targetDataHash).
    function hashTargetData(bytes calldata targetData) external pure returns (bytes32) {
        return keccak256(targetData);
    }

    function hashAuthorizedTagRequest(AuthorizedTagRequest calldata request) external pure returns (bytes32) {
        bytes32 domainSeparator = _domainSeparator(ETS_CHANNEL_NAME_HASH, request.chainId, request.channel);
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

    function hashDelegation(address policyPlugin, Delegation calldata delegation) external pure returns (bytes32) {
        bytes32 domainSeparator = _domainSeparator(POLICY_PLUGIN_NAME_HASH, delegation.chainId, policyPlugin);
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

    function hashRouterExecutionIntent(
        address router,
        RouterExecutionIntent calldata intent
    ) external pure returns (bytes32) {
        bytes32 domainSeparator = _domainSeparator(SETTLEMENT_ROUTER_NAME_HASH, intent.chainId, router);
        bytes32 structHash = keccak256(
            abi.encode(
                ROUTER_EXECUTION_INTENT_TYPEHASH,
                intent.version,
                intent.payer,
                intent.channel,
                intent.requestHash,
                intent.swapPathHash,
                intent.maxUsdcIn,
                intent.policyRevision,
                intent.deadline,
                intent.nonce,
                intent.chainId
            )
        );

        return _hashTypedData(domainSeparator, structHash);
    }

    function _domainSeparator(bytes32 nameHash, uint256 chainId, address verifyingContract) private pure returns (bytes32) {
        return keccak256(abi.encode(EIP712_DOMAIN_TYPEHASH, nameHash, VERSION_HASH, chainId, verifyingContract));
    }

    function _hashTypedData(bytes32 domainSeparator, bytes32 structHash) private pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }
}
