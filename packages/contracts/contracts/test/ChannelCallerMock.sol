// SPDX-License-Identifier: MIT

pragma solidity ^0.8.10;

/**
 * @title ChannelCallerMock
 * @notice Minimal registered-channel caller for exercising ETS Core's
 * channel-gated entry points directly in tests.
 *
 * The spec §5.4 write-path gate (AUTONOMOUS-TARGET-DATA-SPEC.md) admits only
 * registered, unpaused channel CONTRACTS to the tagging entry points, so tests
 * can no longer call ETS Core from a bare CHANNEL_ADMIN_ROLE account. This
 * mock is registered via ETSAccessControls.registerChannel and forwards
 * arbitrary calls, letting tests hit core enforcement without ETSChannel's own
 * pre-validation in the way. isPaused() is what isChannelAndNotPaused probes.
 */
contract ChannelCallerMock {
    error BatchLengthMismatch(uint256 dataLength, uint256 valuesLength);

    bool private _pausedFlag;

    receive() external payable {}

    function setPaused(bool _paused) external {
        _pausedFlag = _paused;
    }

    function isPaused() external view returns (bool) {
        return _pausedFlag;
    }

    /// @notice Forward one call, bubbling any revert data unchanged.
    function execute(address _target, bytes calldata _data) external payable returns (bytes memory) {
        return _call(_target, _data, msg.value);
    }

    /// @notice Forward several calls in ONE transaction — exercises the spec §9
    /// transaction-scope accumulator across multiple envelope executions.
    /// Call values are drawn from this contract's balance, so fund it first.
    function executeBatch(address _target, bytes[] calldata _data, uint256[] calldata _values) external payable {
        if (_data.length != _values.length) revert BatchLengthMismatch(_data.length, _values.length);
        for (uint256 i; i < _data.length; ++i) {
            _call(_target, _data[i], _values[i]);
        }
    }

    function _call(address _target, bytes memory _data, uint256 _value) private returns (bytes memory) {
        // solhint-disable-next-line avoid-low-level-calls
        (bool ok, bytes memory ret) = _target.call{ value: _value }(_data);
        if (!ok) {
            // solhint-disable-next-line no-inline-assembly
            assembly {
                revert(add(ret, 0x20), mload(ret))
            }
        }
        return ret;
    }
}
