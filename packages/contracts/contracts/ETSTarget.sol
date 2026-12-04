// SPDX-License-Identifier: MIT

/**
 * @title IETSTarget
 * @author Ethereum Tag Service <team@ets.xyz>
 *
 *  ███████╗████████╗███████╗
 *  ██╔════╝╚══██╔══╝██╔════╝
 *  █████╗     ██║   ███████╗
 *  ██╔══╝     ██║   ╚════██║
 *  ███████╗   ██║   ███████║
 *  ╚══════╝   ╚═╝   ╚══════╝
 *
 * @notice This is core ETSTarget.sol contract for creating Target records in ETS. It includes both public
 * and administration functions.
 *
 * In ETS, a "Target" is our data structure, stored onchain, that references/points to a URI. Target records
 * are identified in ETS by their Id (targetId) which is a unsigned integer computed from the URI string.
 * Target Ids are combined with CTAG Ids by ETS core (ETS.sol) to form "Tagging Records".
 *
 * For context, from Wikipedia, URI is short for Uniform Resource Identifier and is a unique sequence of
 * characters that identifies a logical or physical resource used by web technologies. URIs may be used to
 * identify anything, including real-world objects, such as people and places, concepts, or information
 * resources such as web pages and books.
 *
 * For our purposes, as much as possible, we are restricting our interpretation of URIs to the more technical
 * parameters defined by the IETF in [RFC3986](https://www.rfc-editor.org/rfc/rfc3986). For newer protocols, such
 * as blockchains, we will lean on newer emerging URI standards such as the [Blink](https://w3c-ccg.github.io/blockchain-links)
 * and [BIP-122](https://github.com/bitcoin/bips/blob/master/bip-0122.mediawiki)
 *
 * One the thing to keep in mind with URIs & ETS Targets is that differently shaped URIs can sometimes point to the same
 * resource. The effect of that is that different Target IDs in ETS can similarly point to the same resource.
 */

/* solhint-disable no-console */

pragma solidity ^0.8.10;

import { IETSTarget } from "./interfaces/IETSTarget.sol";
import { IETSAccessControls } from "./interfaces/IETSAccessControls.sol";
import { StringHelpers } from "./helpers/StringHelpers.sol";
import { UUPSUpgradeable } from "@openzeppelin/contracts-upgradeable/proxy/utils/UUPSUpgradeable.sol";
contract ETSTarget is IETSTarget, UUPSUpgradeable, StringHelpers {
    IETSAccessControls public etsAccessControls;

    // Public constants

    string public constant NAME = "ETSTarget";
    string public constant VERSION = "0.0.1";

    /// @dev Map of targetId to Target struct.
    mapping(uint256 => Target) public targets;

    /// @dev ETS Core contract: the only caller allowed to publish target-data
    /// observations (AUTONOMOUS-TARGET-DATA-SPEC.md §5.1). Appended storage;
    /// the trailing gap below shrinks by one slot to compensate.
    address public ets;

    // Modifiers

    modifier onlyAdmin() {
        if (!etsAccessControls.isAdmin(msg.sender)) revert AccessDenied(msg.sender);
        _;
    }

    modifier onlyETSCore() {
        if (msg.sender != ets) revert CallerIsNotETSCore(msg.sender);
        _;
    }

    // ============ UUPS INTERFACE ============

    /// @custom:oz-upgrades-unsafe-allow constructor
    constructor() {
        _disableInitializers();
    }

    function initialize(address _etsAccessControls) public initializer {
        etsAccessControls = IETSAccessControls(_etsAccessControls);
    }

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
        if (!_accessControls.isAdmin(msg.sender)) revert CallerNotAdminInNewContract(msg.sender);
        etsAccessControls = _accessControls;
        emit AccessControlsSet(address(etsAccessControls));
    }

    /**
     * @notice Sets the ETS Core address so observation publishing can be
     * restricted to the core contract (spec §5.1). Requiring code at the
     * address is defense-in-depth against pointing the emitter at a plain
     * EOA by mistake; it is not a trust boundary (an EIP-7702 delegated EOA
     * has code, and an admin can still choose any contract or swap via
     * setAccessControls/UUPS). Emitter changes are indexed as history.
     *
     * @param _ets Address of the ETS Core contract.
     */
    function setETSCore(address _ets) public onlyAdmin {
        if (_ets == address(0)) revert AddressCannotBeZero();
        if (_ets.code.length == 0) revert ETSCoreNotContract(_ets);
        ets = _ets;
        emit ETSCoreSet(ets);
    }

    // ============ PUBLIC INTERFACE ============

    /// @inheritdoc IETSTarget
    function getOrCreateTargetId(string memory _targetURI) public returns (uint256) {
        uint256 _targetId = computeTargetId(_targetURI);
        if (bytes(targets[_targetId].targetURI).length > 0) {
            return _targetId;
        }

        return createTarget(_targetURI);
    }

    /// @inheritdoc IETSTarget
    function createTarget(string memory _targetURI) public returns (uint256 targetId) {
        if (targetExistsByURI(_targetURI)) revert TargetIdExists(_targetURI);
        if (bytes(_targetURI).length == 0) revert EmptyTarget();

        uint256 _targetId = computeTargetId(_targetURI);
        targets[_targetId] = Target({ targetURI: _targetURI, createdBy: msg.sender });
        emit TargetCreated(_targetId, _targetURI, msg.sender);
        return _targetId;
    }

    /// @inheritdoc IETSTarget
    function observeTargetData(
        uint256 _targetId,
        address _tagger,
        address _channel,
        uint8 _attributionMode,
        uint16 _targetDataVersion,
        bytes calldata _targetData
    ) external onlyETSCore {
        // Attribution parameters arrive verified by ETS Core (spec §5.1). The
        // payload is emitted raw and never written to storage (spec §5.3).
        emit TargetDataObserved(
            _targetId,
            _tagger,
            _channel,
            _attributionMode,
            _targetDataVersion,
            keccak256(_targetData),
            _targetData
        );
    }

    // ============ PUBLIC VIEW FUNCTIONS ============

    /// @inheritdoc IETSTarget
    function computeTargetId(string memory _targetURI) public pure returns (uint256) {
        // ? Should we lowercase
        bytes32 targetId = keccak256(bytes(_targetURI));
        return uint256(targetId);
    }

    /// @inheritdoc IETSTarget
    function targetExistsByURI(string memory _targetURI) public view returns (bool) {
        uint256 targetId = computeTargetId(_targetURI);
        return targetExistsById(targetId);
    }

    /// @inheritdoc IETSTarget
    function targetExistsById(uint256 _targetId) public view returns (bool) {
        return bytes(targets[_targetId].targetURI).length > 0;
    }

    /// @inheritdoc IETSTarget
    function getTargetByURI(string memory _targetURI) public view returns (Target memory) {
        uint256 targetId = computeTargetId(_targetURI);
        return getTargetById(targetId);
    }

    /// @inheritdoc IETSTarget
    function getTargetById(uint256 _targetId) public view returns (Target memory) {
        return targets[_targetId];
    }

    /**
     * @dev This empty reserved space is put in place to allow future versions to add new
     * variables without shifting down storage in the inheritance chain.
     * See https://docs.openzeppelin.com/contracts/4.x/upgradeable#storage_gaps
     */
    uint256[49] private __gap;
}
