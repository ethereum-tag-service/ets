# Bug Report: RPC Transport Hitting Remote RPCs on Local Anvil Fork

## Summary

When running the Temporal Processor against a local Anvil fork of Base Sepolia (chainId 84532), the `createFallbackTransport` utility and various activities are hitting remote RPC endpoints (Alchemy, Infura, public Base Sepolia) instead of the local Anvil instance. This causes workflows to fail because remote RPCs don't have locally-created blockchain state.

## Symptoms

1. **TagCreatedWorkflow fails** with `InvalidTagId(3717)` error
   - Tag is created locally on Anvil (tagId 3717)
   - When `setTagCoinAddress(3717, coinAddress)` is called, it reverts
   - Root cause: The contract call hits remote RPC where `totalTagsCreated` is 3716 (the real Base Sepolia value), not 3717

2. **TargetEnrichmentWorkflow not triggering** (previously fixed in eventListener.ts)
   - Historical event scan found 0 events despite 4 existing on local Anvil
   - EventScanner was hitting Alchemy/Infura instead of localhost

## Root Cause Analysis

The `createFallbackTransport(chainId, configuredRpcUrl?)` function in `rpcTransport.ts` has a critical flaw:

```typescript
function getRpcUrls(chainId: number, configuredRpcUrl?: string): string[] {
  // If configured RPC is localhost, ONLY use localhost
  if (isLocalRpc(configuredRpcUrl)) {
    return [configuredRpcUrl!];
  }

  // For chainId 84532 (Base Sepolia), builds remote URLs
  if (chainId === 84532) {
    // Returns Alchemy, Infura, public Base Sepolia URLs
  }
}
```

**The Problem**: When `configuredRpcUrl` is NOT passed, the function uses chainId alone to build URLs. For chainId 84532, it returns remote Base Sepolia URLs even when running against a local Anvil fork.

## Files Affected

### Fixed (eventListener.ts)
- `eventListener.ts:47` - Now passes `config.blockchain.rpcUrl`

### Still Broken (activities)
These files call `createFallbackTransport(chainId)` WITHOUT passing `config.blockchain.rpcUrl`:

1. **deployClankerDirectActivity.ts** - 5 call sites
   - Line 352: preCheckClient
   - Line 407: publicClient
   - Line 425: walletClient
   - Line 586: publicClient in setTagCoinAddressOnChain
   - Line 595: walletClient in setTagCoinAddressOnChain

2. **metadataActivities.ts** - 2 call sites
   - Line 88: publicClient
   - Line 97: walletClient

3. **tagcasterActivities.ts** - 2 call sites
   - Line 265: publicClient
   - Line 303: walletClient

4. **targetEnrichmentActivities.ts** - 2 call sites
   - Line 135: walletClient
   - Line 140: publicClient

## Proposed Fix

Update ALL `createFallbackTransport` calls to pass `config.blockchain.rpcUrl`:

```typescript
// Before
transport: createFallbackTransport(chainId)

// After
transport: createFallbackTransport(chainId, config.blockchain.rpcUrl)
```

## Additional Complexity

After fixing the code, the running Temporal Processor process needs to be restarted to pick up the changes. However:

1. The processor startup requires correct environment configuration
2. Multiple environment variables control behavior: `ENVIRONMENT`, `ETS_ENVIRONMENT`, `NODE_ENV`, `HARDHAT_NETWORK`
3. The exact startup command/script used isn't documented in the session

## Verification Plan

After fix and restart:

1. Create a new tag: `pnpm ets tags create "#testfix" --network localhost`
2. Check workflow completes: `temporal workflow list --limit 5`
3. Verify logs show `"isLocal":true,"providerCount":1`
4. Apply tag to URL: `pnpm ets tags apply "https://example.com" "#testfix" --network localhost`
5. Verify TargetEnrichmentWorkflow completes

## Related Issues

- Issue #547.7 - Temporal Determinism (parent issue)
- The idempotency implementation itself is correct; this is an infrastructure/RPC configuration bug

## Files Changed (Partial Fix Applied)

The following edits were made but need process restart to take effect:

- `deployClankerDirectActivity.ts` - Updated 5 call sites
- `metadataActivities.ts` - Updated 2 call sites
- `tagcasterActivities.ts` - Updated 2 call sites
- `targetEnrichmentActivities.ts` - Updated 2 call sites
