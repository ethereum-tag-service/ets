<!-- last-verified: 2026-04-29 -->
# ETS Glossary

## ETSChannel

The upgradeable beacon-proxy contract implementation defined in `ETSChannel.sol`. Every deployed channel instance is built from this contract type. `ETSChannel` is a contract abstraction, not the public name of one specific deployed channel.

## ETS Reference Channel

The protocol's first-party deployed channel instance — the canonical channel that ETS itself operates as a reference implementation for other channel operators to study and pattern after. It is one specific channel on a given deployment, not the contract implementation shared by all channels.

**Distinct from:**
- `ETSChannel.sol` — the upgradeable contract implementation that every deployed channel (including the ETS Reference Channel) is built from.
- The "channel core code path" — the Solidity sources under `packages/contracts/contracts/channels/` that define the channel contract type.

**Naming history:** Previously called "ETS Core Channel". Renamed to "ETS Reference Channel" to avoid confusion with `ETSChannel.sol` (the contract) and with "ETS Core" (the protocol's core registry contracts).

## Channel

Any deployed `ETSChannel` instance. The ETS Reference Channel, Tagcaster, and t4.ag channels are all examples of channels in this generic sense.
