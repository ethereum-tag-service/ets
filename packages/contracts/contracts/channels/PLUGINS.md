# ETS Channel Plugin Framework

## 1. Overview

ETS channels support a pluggable hook system that lets channel owners customize access control, fees, content filtering, and post-action side effects. The framework provides four hook types executed in a deterministic order during every tagging action. Plugins are deployed as singletons (one instance per chain, shared across all channels) and store per-channel configuration in isolated storage. Two plugins ship as defaults — installed automatically on channel creation — while three more are available as opt-in installs.

## 2. Architecture

### Singleton Design

Plugins are deployed once per chain. Multiple channels reference the same plugin contract, which stores configuration in per-channel mappings (keyed by channel address). This avoids redundant deployments and makes protocol-wide upgrades straightforward.

```
┌──────────┐     ┌──────────┐     ┌──────────┐
│ Channel A │     │ Channel B │     │ Channel C │
└─────┬─────┘     └─────┬─────┘     └─────┬─────┘
      │                 │                 │
      └────────┬────────┘                 │
               │                          │
      ┌────────▼─────────┐    ┌──────────▼──────────┐
      │  TaggerGatePlugin │    │  ChannelFeePlugin   │
      │  (singleton)      │    │  (singleton)        │
      │                   │    │                     │
      │  config[A] = ...  │    │  feePerTag[A] = 0  │
      │  config[B] = ...  │    │  feePerTag[B] = 1e15│
      │  config[C] = ...  │    │  feePerTag[C] = 0  │
      └───────────────────┘    └─────────────────────┘
```

### Storage Isolation (ERC-7201)

Each channel proxy stores its plugin data at a deterministic storage slot using ERC-7201. This prevents the `PluginData` struct from colliding with the sequential storage inherited from OpenZeppelin's upgradeable contracts (Ownable, Pausable, etc.) within the same proxy:

```solidity
library ETSChannelPluginStorage {
    /// @custom:storage-location erc7201:ets.channel.plugins
    struct PluginData {
        address[] accessGates;
        address[] feePlugins;
        address[] beforePlugins;
        address[] afterPlugins;
        mapping(address => bool) installed;
        mapping(address => bytes32) pluginConfig;
        bool pluginsEnabled;
    }

    bytes32 private constant STORAGE_SLOT =
        0x36193584a6ea2f407ddf4519093c5ced823be733e46c9a67d03d857099e7c900;

    function layout() internal pure returns (PluginData storage $) {
        assembly { $.slot := STORAGE_SLOT }
    }
}
```

The `PluginData` struct is append-only. New fields must be added after the last existing field. Existing fields must not be reordered, removed, or have their types changed.

### Hook Types

| HookType | Interface | Call Type | Can Revert? | Skipped on REMOVE? |
|----------|-----------|-----------|-------------|-------------------|
| `ACCESS_GATE` | `IAccessGatePlugin` | `staticcall` | Yes (returns false → revert) | No |
| `BEFORE` | `IBeforeActionPlugin` | `call` | Yes (revert propagates) | No |
| `FEE` | `IFeePlugin` | `staticcall` / `payable call` | Yes | Yes |
| `AFTER` | `IAfterActionPlugin` | `try/catch call` | No (failures logged, never block) | No |

> **Note:** This table is ordered by execution phase, not by enum declaration. The `HookType` enum is declared as `{ ACCESS_GATE, FEE, BEFORE, AFTER }` (values 0–3).

## 3. Tagging Lifecycle

Every tagging action (APPEND, REPLACE, REMOVE) follows a deterministic dispatch sequence. For APPEND and REPLACE, the full 6-phase lifecycle runs:

```
┌─────────────────────────────────────────────────────────────────┐
│                    Tagging Lifecycle (APPEND/REPLACE)           │
├─────────────────────────────────────────────────────────────────┤
│                                                                 │
│  Phase 1 ─ Pre-Hooks (dispatchPreHooks)                        │
│  ├─ Access Gates: staticcall canTag() → revert on false        │
│  └─ Before Plugins: call beforeAction() → revert propagates    │
│                                                                 │
│  Phase 2 ─ Fee Computation                                      │
│  ├─ Protocol fee: ets.computeTaggingFeeFromRawInput()          │
│  └─ Plugin fees: computePluginFees() → per-plugin array        │
│                                                                 │
│  Phase 3 ─ Balance Validation                                   │
│  └─ require(balance >= protocolFee + totalPluginFee)            │
│                                                                 │
│  Phase 4 ─ ETS Core Execution                                  │
│  └─ ets.applyTagsWithRawInput{value: protocolFee}(...)         │
│                                                                 │
│  Phase 5 ─ Plugin Fee Distribution                              │
│  └─ distributePluginFees() → collectFee{value}() per plugin    │
│                                                                 │
│  Phase 6 ─ After Hooks                                          │
│  └─ try afterAction() catch → emit AfterActionPluginFailed     │
│                                                                 │
└─────────────────────────────────────────────────────────────────┘
```

### Variant Paths

**REMOVE** — Only phases 1, 4, and 6 execute. No fee computation or distribution (protocol rule: removal is always free). Before-action plugins still run but fee plugins are skipped entirely.

**Authorized writes** — `applyTags(request,payload,auth)`, `replaceTags(request,payload,auth)`, and `removeTags(request,payload,auth)` are the only channel write entry points for tagging records. Legacy relay and best-effort entry points were removed in the Channel API v1 cutover, so every channel tagging write reaches the plugin framework.

## 4. Plugin Interfaces

### IETSChannelPlugin (Base)

Every plugin must implement this base interface plus ERC-165.

```solidity
interface IETSChannelPlugin is IERC165 {
    function pluginName() external view returns (string memory);
    function pluginVersion() external view returns (string memory);
}
```

### IAccessGatePlugin

Controls who can tag through a channel. Called via `staticcall` (no state changes). Returning `false` causes the channel to revert with `AccessGateDenied`.

```solidity
interface IAccessGatePlugin is IETSChannelPlugin {
    function canTag(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view returns (bool _allowed);
}
```

### IFeePlugin

Two-phase fee pattern: compute (view) → collect (payable). Both are called in the same transaction. Fee plugins are skipped entirely for REMOVE actions.

```solidity
interface IFeePlugin is IETSChannelPlugin {
    function computeAdditionalFee(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external view returns (uint256 _additionalFee);

    function collectFee(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external payable;
}
```

### IBeforeActionPlugin

State-changing hooks that run after access gates but before fees. A revert blocks the entire tagging action.

```solidity
interface IBeforeActionPlugin is IETSChannelPlugin {
    function beforeAction(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external;
}
```

### IAfterActionPlugin

Post-action hooks wrapped in try/catch. A broken after-plugin can never block tagging — failures emit `AfterActionPluginFailed` and continue.

```solidity
interface IAfterActionPlugin is IETSChannelPlugin {
    function afterAction(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external;
}
```

## 5. Default Plugins

These are installed automatically when a channel is created via `ETSChannelFactory`. The factory reads defaults from `ETSPluginDefaults` and passes them to `ETSChannel.initialize()`.

### TaggerGatePlugin (ACCESS_GATE)

Controls which addresses can tag through a channel using allowlist/blocklist logic.

**Default behavior:** ALLOWLIST mode with an empty list — everyone is allowed (wide open).

| Mode | Empty List | With Entries |
|------|-----------|--------------|
| `ALLOWLIST` | All taggers allowed | Only listed taggers allowed |
| `BLOCKLIST` | All taggers allowed | Listed taggers blocked |

```solidity
enum Mode { ALLOWLIST, BLOCKLIST }

// View functions
function canTag(address _channel, address _tagger, ...) external view returns (bool);
function getMode(address _channel) external view returns (Mode);
function isListed(address _channel, address _tagger) external view returns (bool);
function getListedCount(address _channel) external view returns (uint256);

// Admin functions (channel owner only)
function setMode(address _channel, Mode _mode) external;
function setListed(address _channel, address _tagger, bool _isListed) external;
function setListedBatch(address _channel, address[] calldata _taggers, bool[] calldata _isListed) external;
```

**Configuration example:**

```solidity
// Restrict to specific taggers
TaggerGatePlugin gate = TaggerGatePlugin(gateAddress);
gate.setListed(myChannel, trustedTagger1, true);
gate.setListed(myChannel, trustedTagger2, true);
// ALLOWLIST + 2 entries = only these two addresses can tag
```

> **Note:** Switching modes reuses the same listed set — addresses are not automatically cleared. Remove entries explicitly if switching from ALLOWLIST to BLOCKLIST.

### ChannelFeePlugin (FEE)

Charges per-tag fees with a configurable recipient.

**Default behavior:** `feePerTag = 0` (free), `feeRecipient` falls back to channel owner.

**Fee formula:** `feePerTag[channel] × tagStrings.length`

```solidity
// View functions
function computeAdditionalFee(address _channel, ...) external view returns (uint256);
function getEffectiveRecipient(address _channel) public view returns (address payable);
function feePerTag(address _channel) external view returns (uint256);
function feeRecipient(address _channel) external view returns (address payable);
function totalCollected(address _channel) external view returns (uint256);

// Admin functions (channel owner only)
function setFeePerTag(address _channel, uint256 _feePerTag) external;
function setFeeRecipient(address _channel, address payable _recipient) external;
```

**Configuration example:**

```solidity
ChannelFeePlugin fee = ChannelFeePlugin(feePluginAddress);

// Charge 0.001 ETH per tag
fee.setFeePerTag(myChannel, 0.001 ether);

// Route fees to treasury instead of channel owner
fee.setFeeRecipient(myChannel, payable(treasuryAddress));
```

## 6. Opt-In Plugins

These must be explicitly installed by the channel owner after creation.

### TagFilterPlugin (BEFORE)

Filters tag strings using allowlist/blocklist logic. Comparison is **case-insensitive** (tags are normalized via `__lower()` before hashing).

**Default behavior:** ALLOWLIST mode with empty list = all tags pass. REMOVE actions always skip filtering (allows removal of retroactively blocked tags).

```solidity
enum Mode { ALLOWLIST, BLOCKLIST }

// Errors
error TagNotAllowed(string tag);   // ALLOWLIST: tag not in list
error TagBlocked(string tag);      // BLOCKLIST: tag is in list

// View functions
function getMode(address _channel) external view returns (Mode);
function isTagListed(address _channel, string calldata _tag) external view returns (bool);
function getTagListedCount(address _channel) external view returns (uint256);

// Admin functions (channel owner only)
function setMode(address _channel, Mode _mode) external;
function setTagListed(address _channel, string calldata _tag, bool _isListed) external;
function setTagListedBatch(address _channel, string[] calldata _tags, bool[] calldata _isListed) external;
```

### TargetFilterPlugin (BEFORE)

Restricts target URIs by prefix matching. Comparison is **case-sensitive** (URIs are case-sensitive for paths).

**Default behavior:** No prefixes configured = all targets pass. REMOVE actions skip filtering. Maximum 20 prefixes per channel.

```solidity
uint256 public constant MAX_PREFIXES = 20;

// Errors
error TargetNotAllowed(string targetURI);
error TooManyPrefixes(uint256 count, uint256 max);
error EmptyPrefix();

// View functions
function getPrefixes(address _channel) external view returns (string[] memory);
function getPrefixCount(address _channel) external view returns (uint256);

// Admin functions (channel owner only)
function setPrefixes(address _channel, string[] calldata _prefixes) external;
```

**Configuration example:**

```solidity
TargetFilterPlugin filter = TargetFilterPlugin(filterAddress);

// Only allow tagging of Farcaster and GitHub URLs
string[] memory prefixes = new string[](2);
prefixes[0] = "https://warpcast.com/";
prefixes[1] = "https://github.com/";
filter.setPrefixes(myChannel, prefixes);
```

### RateLimiterPlugin (BEFORE)

Limits the number of tags a tagger can create within a time window. Uses `uint128` packing for storage efficiency.

**Default behavior:** `maxTags = 0` = disabled (unlimited). REMOVE actions are always exempt.

**Caller validation:** `msg.sender` must equal the `_channel` address. This prevents external contracts from griefing a tagger's rate-limit counter.

```solidity
struct RateLimitConfig {
    uint128 maxTags;        // 0 = disabled
    uint128 windowSeconds;
}

// Errors
error RateLimitExceeded(uint256 requested, uint256 remaining);
error InvalidWindowSeconds();
error CallerNotChannel();

// View functions
function getRemainingTags(address _channel, address _tagger) external view returns (uint256);
function getConfig(address _channel) external view returns (uint128 maxTags, uint128 windowSeconds);

// Admin functions (channel owner only)
function setRateLimit(address _channel, uint128 _maxTags, uint128 _windowSeconds) external;
```

**Configuration example:**

```solidity
RateLimiterPlugin limiter = RateLimiterPlugin(limiterAddress);

// 100 tags per hour per tagger
limiter.setRateLimit(myChannel, 100, 3600);

// Disable rate limiting
limiter.setRateLimit(myChannel, 0, 0);
```

> **Note:** `getRemainingTags()` returns `type(uint256).max` when disabled, full quota when window has expired, or the actual remaining count within an active window.

## 7. Channel Owner Guide

### Configure Default Plugins After Creation

Default plugins are installed automatically but start with permissive defaults. Configure them after channel creation:

```solidity
// Get plugin addresses (these are protocol-wide singletons)
address gatePlugin = channel.getInstalledPlugins(IETSChannel.HookType.ACCESS_GATE)[0];
address feePlugin = channel.getInstalledPlugins(IETSChannel.HookType.FEE)[0];

// Set up an allowlist of approved taggers
TaggerGatePlugin(gatePlugin).setListed(myChannel, approvedTagger, true);

// Charge 0.001 ETH per tag
ChannelFeePlugin(feePlugin).setFeePerTag(myChannel, 0.001 ether);
```

### Install an Opt-In Plugin

```solidity
// Install the tag filter as a BEFORE hook
channel.installPlugin(tagFilterAddress, IETSChannel.HookType.BEFORE);

// Configure it
TagFilterPlugin(tagFilterAddress).setMode(myChannel, TagFilterPlugin.Mode.BLOCKLIST);
TagFilterPlugin(tagFilterAddress).setTagListed(myChannel, "spam", true);
TagFilterPlugin(tagFilterAddress).setTagListed(myChannel, "nsfw", true);
```

### Reorder Plugin Execution

Plugins of the same hook type execute in array order. Reorder to change priority:

```solidity
// Make rate limiter run before tag filter
address[] memory newOrder = new address[](2);
newOrder[0] = rateLimiterAddress;
newOrder[1] = tagFilterAddress;
channel.reorderPlugins(IETSChannel.HookType.BEFORE, newOrder);
```

### Remove a Plugin

```solidity
channel.removePlugin(tagFilterAddress);
// Also clears any pluginConfig for that plugin
```

### Global Kill Switch

Disable all plugin hooks without uninstalling:

```solidity
channel.setPluginsEnabled(false);  // All hooks bypassed
channel.setPluginsEnabled(true);   // Re-enable
```

### Compute Fees for Frontend Integration

Use the public view function to display total cost to users before they submit:

```solidity
(uint256 protocolFee, uint256 pluginFee, uint256 totalFee) =
    channel.computeTaggingFee(rawInput, IETS.TaggingAction.APPEND);

// Send totalFee as msg.value when rawInputArray contains a single input.
// For multiple inputs, compute and sum fees for each TaggingRecordRawInput individually.
channel.applyTags{value: totalFee}(rawInputArray);
```

## 8. Building Custom Plugins

### Decision Matrix: Which Hook Type?

| Goal | Hook Type | Interface |
|------|-----------|-----------|
| Permit/deny taggers | `ACCESS_GATE` | `IAccessGatePlugin` |
| Charge additional fees | `FEE` | `IFeePlugin` |
| Validate/filter content before tagging | `BEFORE` | `IBeforeActionPlugin` |
| React to completed tags (analytics, events) | `AFTER` | `IAfterActionPlugin` |

### Step-by-Step

1. **Implement the interface** — Choose one hook type and implement its interface plus `IETSChannelPlugin`.
2. **Declare ERC-165 support** — Return `true` for both `type(IETSChannelPlugin).interfaceId` and your hook interface's ID. The install function validates this.
3. **Use per-channel storage** — Store configuration in `mapping(address => ...)` keyed by channel address. Never use single-value state variables, as the singleton is shared by all channels.
4. **Deploy as a singleton** — Deploy once. Channel owners install the same address.

### Per-Channel Storage Pattern

```solidity
contract MyBeforePlugin is IBeforeActionPlugin, ERC165 {
    // Per-channel config — NOT a single global value
    mapping(address => uint256) public someConfig;

    modifier onlyChannelOwner(address _channel) {
        if (msg.sender != IETSChannel(_channel).getOwner()) revert CallerNotChannelOwner();
        _;
    }

    function beforeAction(
        address _channel,
        address _tagger,
        IETS.TaggingRecordRawInput calldata _rawInput,
        IETS.TaggingAction _action
    ) external override {
        uint256 config = someConfig[_channel];
        // ... your logic using per-channel config
    }

    function setSomeConfig(address _channel, uint256 _value) external onlyChannelOwner(_channel) {
        someConfig[_channel] = _value;
    }

    function pluginName() external pure override returns (string memory) {
        return "MyBeforePlugin";
    }

    function pluginVersion() external pure override returns (string memory) {
        return "1.0.0";
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return
            interfaceId == type(IETSChannelPlugin).interfaceId ||
            interfaceId == type(IBeforeActionPlugin).interfaceId ||
            super.supportsInterface(interfaceId);
    }
}
```

### Security Considerations

- **Reentrancy** — `ETSChannel` uses `ReentrancyGuardUpgradeable`. Your plugin should not assume it can re-enter the channel during hook execution.
- **Caller validation** — For state-changing hooks (BEFORE, AFTER), validate that `msg.sender` is the expected channel if your logic tracks per-call state (see RateLimiterPlugin's `CallerNotChannel` check).
- **Fee determinism** — `computeAdditionalFee()` and `collectFee()` are called in the same transaction. The fee amount passed to `collectFee` is the value precomputed by `computeAdditionalFee`. Ensure your computation is deterministic between the two calls.
- **REMOVE safety** — BEFORE plugins should consider whether to enforce restrictions on REMOVE actions. The built-in plugins skip REMOVE to allow users to remove retroactively-invalid content.

## 9. Protocol Invariants

These guarantees are enforced by the framework and must never be violated:

1. **Plugin fees never affect protocol fees** — Protocol and plugin fee computations are independent. Plugin fees are additional, not substitutes.
2. **Fee determinism** — The fee amount passed to `collectFee()` is exactly what `computeAdditionalFee()` returned in the same transaction. No recomputation occurs.
3. **Channel tagging writes reach hooks** — The legacy relay and best-effort hook-bypass paths are removed. Channel tagging writes use the unified authorized entry points and dispatch through the plugin framework.
4. **REMOVE never triggers fee plugins** — Fee computation and distribution are skipped entirely for REMOVE actions at the channel level.
5. **After-action hooks never block tagging** — All `afterAction()` calls are wrapped in try/catch. Failures emit `AfterActionPluginFailed` but the tagging transaction succeeds.
6. **ERC-7201 storage isolation** — Plugin data lives at a deterministic slot (`erc7201:ets.channel.plugins`), preventing collisions with channel proxy storage and beacon upgrades.
7. **ERC-165 validation on install** — `installPlugin()` checks that the plugin supports both `IETSChannelPlugin` and the hook-specific interface before allowing installation.

## 10. Events & Errors Reference

### Events

| Event | Parameters | Emitted When |
|-------|-----------|--------------|
| `PluginInstalled` | `address indexed plugin, HookType indexed hookType` | Plugin added to a channel |
| `PluginRemoved` | `address indexed plugin, HookType indexed hookType` | Plugin removed from a channel |
| `PluginsReordered` | `HookType indexed hookType` | Plugin execution order changed |
| `PluginsEnabledChanged` | `bool enabled` | Global plugin toggle flipped |
| `PluginConfigChanged` | `address indexed plugin, bytes32 config` | Per-plugin config updated via `setPluginConfig` |
| `AfterActionPluginFailed` | `address indexed plugin, bytes reason` | An after-action plugin reverted (non-blocking) |

### Errors

| Error | Parameters | Thrown When |
|-------|-----------|------------|
| `PluginAlreadyInstalled` | `address plugin` | Attempting to install a plugin that's already active |
| `PluginNotInstalled` | `address plugin` | Attempting to remove a plugin that isn't installed |
| `PluginInterfaceNotSupported` | `address plugin, HookType hookType` | Plugin doesn't implement required ERC-165 interface |
| `PluginArrayLengthMismatch` | `HookType hookType` | Reorder array length doesn't match installed count |
| `AccessGateDenied` | `address plugin, address tagger` | An access gate returned `false` |
| `DuplicateInReorder` | — | Duplicate address detected in reorder array |
| `InvalidHookType` | `uint8 hookType` | Unrecognized hook type value |

## 11. Contract File Map

| File | Purpose |
|------|---------|
| `interfaces/IETSChannelPlugin.sol` | Base plugin interface (name, version, ERC-165) |
| `interfaces/IAccessGatePlugin.sol` | Access gate hook interface |
| `interfaces/IBeforeActionPlugin.sol` | Before-action hook interface |
| `interfaces/IFeePlugin.sol` | Two-phase fee hook interface |
| `interfaces/IAfterActionPlugin.sol` | After-action hook interface |
| `interfaces/IETSChannel.sol` | Channel interface with HookType enum and plugin management |
| `interfaces/IETSPluginDefaults.sol` | Default plugin registry interface |
| `libraries/ETSChannelPluginStorage.sol` | ERC-7201 namespaced storage layout |
| `libraries/ETSChannelPluginLib.sol` | Plugin dispatch and management library |
| `plugins/TaggerGatePlugin.sol` | Default: tagger allowlist/blocklist (ACCESS_GATE) |
| `plugins/ChannelFeePlugin.sol` | Default: per-tag fee with configurable recipient (FEE) |
| `plugins/TagFilterPlugin.sol` | Opt-in: tag string allowlist/blocklist (BEFORE) |
| `plugins/TargetFilterPlugin.sol` | Opt-in: target URI prefix filter (BEFORE) |
| `plugins/RateLimiterPlugin.sol` | Opt-in: per-tagger rate limiting (BEFORE) |
| `ETSPluginDefaults.sol` | Protocol registry of default plugins |
| `ETSChannel.sol` | Channel implementation with 6-phase plugin dispatch |
| `ETSChannelBeacon.sol` | Upgradeable beacon for channel proxies |
