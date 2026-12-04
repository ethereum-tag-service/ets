// SPDX-License-Identifier: MIT
pragma solidity ^0.8.10;

import { IETSChannel } from "./interfaces/IETSChannel.sol";
import { IChannelApiPolicy } from "./interfaces/IChannelApiPolicy.sol";
import { IUSDCWithAuthorization } from "../interfaces/IUSDCWithAuthorization.sol";
import { ISwapRouter02 } from "../interfaces/ISwapRouter02.sol";
import { IWETH } from "../interfaces/IWETH.sol";
import { ECDSA } from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import { Ownable } from "@openzeppelin/contracts/access/Ownable.sol";
import { Pausable } from "@openzeppelin/contracts/security/Pausable.sol";

/**
 * @title ChannelApiSettlementRouter
 * @notice Atomic router-funded settlement for Channel API writes.
 */
contract ChannelApiSettlementRouter is Ownable, Pausable {
    using ECDSA for bytes32;

    uint16 private constant ROUTER_EXECUTION_INTENT_VERSION = 1;
    uint8 private constant APPLY_TAGS_ACTION = 0;

    bytes32 private constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");
    bytes32 private constant AUTHORIZED_TAG_REQUEST_TYPEHASH = keccak256(
        "AuthorizedTagRequest(uint16 requestVersion,address channel,uint8 action,uint8 attributionModeClaim,address tagger,bytes32 inputsHash,uint256 maxTotalFeeWei,uint256 deadline,uint256 chainId,bytes32 clientRequestId,uint64 policyRevision)"
    );
    bytes32 private constant ROUTER_EXECUTION_INTENT_TYPEHASH = keccak256(
        "RouterExecutionIntent(uint16 version,address payer,address channel,bytes32 requestHash,bytes32 swapPathHash,uint256 maxUsdcIn,uint64 policyRevision,uint256 deadline,uint256 nonce,uint256 chainId)"
    );
    bytes32 private constant ETS_CHANNEL_NAME_HASH = keccak256("ETSChannel");
    bytes32 private constant SETTLEMENT_ROUTER_NAME_HASH = keccak256("ChannelApiSettlementRouter");
    bytes32 private constant VERSION_HASH = keccak256("1");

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

    struct EIP3009Authorization {
        address from;
        address to;
        uint256 value;
        uint256 validAfter;
        uint256 validBefore;
        bytes32 nonce;
        bytes signature;
    }

    struct VerifiedExecution {
        address payer;
        address channelAddress;
        bytes32 requestHash;
        uint256 expectedNonce;
        uint256 quoteTotalFeeWei;
    }

    IUSDCWithAuthorization public immutable USDC;
    IWETH public immutable WETH;
    ISwapRouter02 public immutable SWAP;
    IChannelApiPolicy public immutable POLICY;
    bytes32 public immutable SWAP_PATH_HASH;

    mapping(address => uint256) public currentNonce;

    error AddressCannotBeZero();
    error RouterPaused();
    error RequestSignatureRequired();
    error UnsupportedRequestAction(uint8 action);
    error UnsupportedRouterExecutionIntentVersion(uint16 version);
    error PayerIntentExpired(uint256 deadline, uint256 currentTimestamp);
    error PayerIntentChainIdMismatch(uint256 expected, uint256 actual);
    error PayerSignatureInvalid();
    error PayerIntentPayerMismatch(address expected, address actual);
    error UsdcAuthorizationTargetMismatch(address expected, address actual);
    error PayerIntentChannelMismatch(address expected, address actual);
    error RequestHashMismatch(bytes32 expected, bytes32 actual);
    error SwapPathHashMismatch(bytes32 expected, bytes32 actual);
    error MaxUsdcInMismatch(uint256 expected, uint256 actual);
    error StalePolicyRevision(address channel, uint64 expectedRevision, uint64 currentRevision);
    error NonceMismatch(address payer, uint256 expected, uint256 actual);
    error ChannelApiPolicyMismatch(address expected, address actual);
    error RouterSubmitterNotAuthorized(address channel, address submitter);
    error RouterSubmitterExpired(address channel, address submitter, uint64 validUntil, uint64 currentTimestamp);
    error AuthorizationAlreadyUsed(address authorizer, bytes32 nonce);

    event RouterExecutionIntentConsumed(
        address indexed payer,
        address indexed channel,
        bytes32 indexed requestHash,
        uint256 nonce,
        uint256 quotedTotalFeeWei
    );
    event RouterExecuted(
        address indexed channel,
        bytes32 indexed requestHash,
        address indexed payer,
        uint256 totalFeeWei,
        uint256 refundedUsdc
    );
    event ReceivedETH(address indexed from, uint256 value);

    modifier whenRouterNotPaused() {
        if (paused()) revert RouterPaused();
        _;
    }

    receive() external payable {
        emit ReceivedETH(msg.sender, msg.value);
    }

    constructor(
        address _owner,
        IUSDCWithAuthorization _usdc,
        IWETH _weth,
        ISwapRouter02 _swap,
        IChannelApiPolicy _policy,
        bytes32 _swapPathHash
    ) {
        if (_owner == address(0)) revert AddressCannotBeZero();
        if (address(_usdc) == address(0)) revert AddressCannotBeZero();
        if (address(_weth) == address(0)) revert AddressCannotBeZero();
        if (address(_swap) == address(0)) revert AddressCannotBeZero();
        if (address(_policy) == address(0)) revert AddressCannotBeZero();
        if (_swapPathHash == bytes32(0)) revert AddressCannotBeZero();

        USDC = _usdc;
        WETH = _weth;
        SWAP = _swap;
        POLICY = _policy;
        SWAP_PATH_HASH = _swapPathHash;

        transferOwnership(_owner);
    }

    function pause() external onlyOwner {
        _pause();
    }

    function unpause() external onlyOwner {
        _unpause();
    }

    function executeWithUSDC(
        IETSChannel channel,
        IETSChannel.AuthorizedTagRequest calldata request,
        IETSChannel.TagExecutionPayload calldata payload,
        IETSChannel.AuthorizationBundle calldata auth,
        EIP3009Authorization calldata usdcAuth,
        RouterExecutionIntent calldata payerIntent,
        bytes calldata payerSignature,
        bytes calldata swapPath
    ) external whenRouterNotPaused {
        VerifiedExecution memory verified = _verifyExecution(
            channel,
            request,
            auth,
            usdcAuth,
            payerIntent,
            payerSignature,
            swapPath
        );
        verified.quoteTotalFeeWei = _quoteAuthorizedRequest(channel, request, payload);

        currentNonce[verified.payer] = verified.expectedNonce + 1;
        emit RouterExecutionIntentConsumed(
            verified.payer,
            verified.channelAddress,
            verified.requestHash,
            verified.expectedNonce,
            verified.quoteTotalFeeWei
        );

        USDC.transferWithAuthorization(
            usdcAuth.from,
            address(this),
            usdcAuth.value,
            usdcAuth.validAfter,
            usdcAuth.validBefore,
            usdcAuth.nonce,
            usdcAuth.signature
        );

        USDC.approve(address(SWAP), usdcAuth.value);
        uint256 amountIn = SWAP.exactOutput(
            ISwapRouter02.ExactOutputParams({
                path: swapPath,
                recipient: address(this),
                amountOut: verified.quoteTotalFeeWei,
                amountInMaximum: usdcAuth.value
            })
        );
        if (amountIn > usdcAuth.value) revert MaxUsdcInMismatch(usdcAuth.value, amountIn);
        USDC.approve(address(SWAP), 0);

        WETH.withdraw(verified.quoteTotalFeeWei);
        channel.deposit{ value: verified.quoteTotalFeeWei }();
        channel.applyTags(request, payload, auth);

        uint256 refundedUsdc = usdcAuth.value - amountIn;
        if (refundedUsdc > 0) {
            USDC.transfer(verified.payer, refundedUsdc);
        }

        emit RouterExecuted(
            verified.channelAddress,
            verified.requestHash,
            verified.payer,
            verified.quoteTotalFeeWei,
            refundedUsdc
        );
    }

    function _verifyExecution(
        IETSChannel channel,
        IETSChannel.AuthorizedTagRequest calldata request,
        IETSChannel.AuthorizationBundle calldata auth,
        EIP3009Authorization calldata usdcAuth,
        RouterExecutionIntent calldata payerIntent,
        bytes calldata payerSignature,
        bytes calldata swapPath
    ) internal view returns (VerifiedExecution memory verified) {
        _checkRequestAndIntentBasics(auth, request, payerIntent);

        verified.channelAddress = address(channel);
        _checkChannelPolicyAndRouter(channel, verified.channelAddress);

        verified.payer = _verifyPayerIdentity(payerIntent, payerSignature, usdcAuth, verified.channelAddress);

        verified.requestHash = _verifyHashesAndPath(request, payerIntent, usdcAuth, swapPath);

        verified.expectedNonce = _verifyPolicyRevisionAndNonce(
            request,
            payerIntent,
            verified.payer,
            verified.channelAddress
        );

        _checkUsdcAuthorizationFresh(usdcAuth);
    }

    function _checkRequestAndIntentBasics(
        IETSChannel.AuthorizationBundle calldata auth,
        IETSChannel.AuthorizedTagRequest calldata request,
        RouterExecutionIntent calldata payerIntent
    ) internal view {
        if (auth.requestSignature.length == 0) revert RequestSignatureRequired();
        if (request.action != APPLY_TAGS_ACTION) revert UnsupportedRequestAction(request.action);
        if (payerIntent.version != ROUTER_EXECUTION_INTENT_VERSION) {
            revert UnsupportedRouterExecutionIntentVersion(payerIntent.version);
        }
        if (payerIntent.chainId != block.chainid) revert PayerIntentChainIdMismatch(block.chainid, payerIntent.chainId);
        if (block.timestamp > payerIntent.deadline) revert PayerIntentExpired(payerIntent.deadline, block.timestamp);
    }

    function _checkChannelPolicyAndRouter(IETSChannel channel, address channelAddress) internal view {
        address policyAddress = address(channel.channelApiPolicy());
        if (policyAddress != address(POLICY)) {
            revert ChannelApiPolicyMismatch(address(POLICY), policyAddress);
        }

        if (!POLICY.isRouterSubmitter(channelAddress, address(this))) {
            uint64 validUntil = POLICY.routerSubmitterValidUntil(channelAddress, address(this));
            if (validUntil != 0 && uint256(validUntil) < block.timestamp) {
                revert RouterSubmitterExpired(channelAddress, address(this), validUntil, uint64(block.timestamp));
            }
            revert RouterSubmitterNotAuthorized(channelAddress, address(this));
        }
    }

    function _verifyPayerIdentity(
        RouterExecutionIntent calldata payerIntent,
        bytes calldata payerSignature,
        EIP3009Authorization calldata usdcAuth,
        address channelAddress
    ) internal view returns (address payer) {
        address recoveredPayer = _recoverOrRevert(_hashRouterExecutionIntent(payerIntent), payerSignature);
        if (recoveredPayer != payerIntent.payer) revert PayerSignatureInvalid();
        payer = payerIntent.payer;

        if (payer != usdcAuth.from) revert PayerIntentPayerMismatch(usdcAuth.from, payer);
        if (usdcAuth.to != address(this)) revert UsdcAuthorizationTargetMismatch(address(this), usdcAuth.to);
        if (payerIntent.channel != channelAddress) {
            revert PayerIntentChannelMismatch(channelAddress, payerIntent.channel);
        }
    }

    function _verifyHashesAndPath(
        IETSChannel.AuthorizedTagRequest calldata request,
        RouterExecutionIntent calldata payerIntent,
        EIP3009Authorization calldata usdcAuth,
        bytes calldata swapPath
    ) internal view returns (bytes32 requestHash) {
        requestHash = _hashAuthorizedTagRequest(request);
        if (payerIntent.requestHash != requestHash) {
            revert RequestHashMismatch(requestHash, payerIntent.requestHash);
        }

        bytes32 providedSwapPathHash = keccak256(swapPath);
        if (providedSwapPathHash != SWAP_PATH_HASH) revert SwapPathHashMismatch(SWAP_PATH_HASH, providedSwapPathHash);
        if (payerIntent.swapPathHash != SWAP_PATH_HASH) revert SwapPathHashMismatch(SWAP_PATH_HASH, payerIntent.swapPathHash);
        if (payerIntent.maxUsdcIn != usdcAuth.value) revert MaxUsdcInMismatch(usdcAuth.value, payerIntent.maxUsdcIn);
    }

    function _verifyPolicyRevisionAndNonce(
        IETSChannel.AuthorizedTagRequest calldata request,
        RouterExecutionIntent calldata payerIntent,
        address payer,
        address channelAddress
    ) internal view returns (uint256 expectedNonce) {
        uint64 livePolicyRevision = POLICY.policyRevision(channelAddress);
        if (payerIntent.policyRevision != livePolicyRevision) {
            revert StalePolicyRevision(channelAddress, payerIntent.policyRevision, livePolicyRevision);
        }
        if (request.policyRevision != livePolicyRevision) {
            revert StalePolicyRevision(channelAddress, request.policyRevision, livePolicyRevision);
        }

        expectedNonce = currentNonce[payer];
        if (payerIntent.nonce != expectedNonce) {
            revert NonceMismatch(payer, expectedNonce, payerIntent.nonce);
        }
    }

    function _checkUsdcAuthorizationFresh(EIP3009Authorization calldata usdcAuth) internal view {
        if (USDC.authorizationState(usdcAuth.from, usdcAuth.nonce)) {
            revert AuthorizationAlreadyUsed(usdcAuth.from, usdcAuth.nonce);
        }
    }

    function _quoteAuthorizedRequest(
        IETSChannel channel,
        IETSChannel.AuthorizedTagRequest calldata request,
        IETSChannel.TagExecutionPayload calldata payload
    ) internal view returns (uint256 quoteTotalFeeWei) {
        IETSChannel.AuthorizedTagQuote memory quote = channel.quoteAuthorizedRequest(request, payload);
        return quote.totalFeeWei;
    }

    function _hashAuthorizedTagRequest(IETSChannel.AuthorizedTagRequest calldata request) internal pure returns (bytes32) {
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

    function _hashRouterExecutionIntent(RouterExecutionIntent calldata intent) internal view returns (bytes32) {
        bytes32 domainSeparator = _domainSeparator(SETTLEMENT_ROUTER_NAME_HASH, intent.chainId, address(this));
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

    function _domainSeparator(
        bytes32 nameHash,
        uint256 chainId,
        address verifyingContract
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(EIP712_DOMAIN_TYPEHASH, nameHash, VERSION_HASH, chainId, verifyingContract));
    }

    function _hashTypedData(bytes32 domainSeparator, bytes32 structHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domainSeparator, structHash));
    }

    function _recoverOrRevert(bytes32 digest, bytes calldata signature) internal pure returns (address recovered) {
        ECDSA.RecoverError error;
        (recovered, error) = ECDSA.tryRecover(digest, signature);
        if (error != ECDSA.RecoverError.NoError || recovered == address(0)) revert PayerSignatureInvalid();
    }
}
