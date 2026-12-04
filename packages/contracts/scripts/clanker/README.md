# Clanker TAG Coin Integration

This directory contains scripts and tools for the ETS Clanker TAG coin integration POC.

## Overview

The Clanker integration enables ETS to deploy TAG coins as ERC-20 tokens through Clanker's v4 factory on Base. Each tag (e.g., `#bitcoin`) gets a deterministic token address computed via CREATE2, allowing address prediction before deployment.

## Key Features

- **Deterministic Addressing**: TAG coin addresses can be predicted before deployment using CREATE2
- **On-chain Init Code Hash**: Dynamic computation eliminates hardcoded bytecode dependencies
- **Uniswap V4 Integration**: Automatic pool creation with LP locking via Clanker's hooks
- **MEV Protection**: Built-in block delay prevents front-running during launch

## Architecture

```
ClankerAddressHelper.sol
├── Address Prediction
│   ├── computeTagCoinSalt(tag) → bytes32
│   └── computeClankerAddress(tag) → address
│
├── Deployment
│   ├── deployClankerToken(tag) → address
│   ├── _buildPoolConfig() → PoolConfig
│   └── _buildLockerConfig() → LockerConfig
│
└── Configuration
    ├── setClankerTokenBytecode(bytes)
    └── SimpleConfig struct (hook, locker, fees, etc.)
```

## Relevant Files

| File | Description |
|------|-------------|
| `contracts/helpers/ClankerAddressHelper.sol` | Core helper contract for address prediction and deployment |
| `contracts/interfaces/IClanker.sol` | Clanker factory interface definitions |
| `ignition/modules/ClankerAddressHelper.ts` | Hardhat Ignition deployment module |
| `research/v4-contracts/` | Clanker v4 contract ABIs and bytecode |

## Clanker v4 Addresses (Base Mainnet)

| Contract | Address |
|----------|---------|
| Clanker Factory | `0xE85A59c628F7d27878ACeB4bf3b35733630083a9` |
| ClankerHookDynamicFee | `0x34a45c6B61876d739400Bd71228CbcbD4F53E8cC` |
| ClankerLpLocker | `0x63D2DfEA64b3433F4071A98665bcD7Ca14d93496` |
| ClankerMevBlockDelay | `0xE143f9872A33c955F23cF442BB4B1EFB3A7402A2` |
| WETH | `0x4200000000000000000000000000000000000006` |

## How It Works

### CREATE2 Address Prediction

The Clanker factory uses CREATE2 for deterministic token deployment:

```
address = keccak256(0xff ++ factory ++ salt ++ initCodeHash)[12:]
```

Where:
- `factory` = Clanker factory address
- `salt` = `keccak256(abi.encode(tokenAdmin, userSalt))`
- `initCodeHash` = `keccak256(creationBytecode + encodedConstructorArgs)`

### Tag Normalization

Tags are normalized to lowercase "machine names" for consistent salt generation:
- Input: `#BiTCOin` → Machine name: `#bitcoin`
- Salt: `keccak256("#bitcoin")`

This ensures `#Bitcoin`, `#BITCOIN`, and `#bitcoin` all resolve to the same TAG coin address.

## SimpleConfig Parameters

The helper uses a `SimpleConfig` struct for pool/locker configuration:

```solidity
struct SimpleConfig {
    address hook;                      // ClankerHookDynamicFee
    address pairedToken;               // WETH
    int24 tickIfToken0IsClanker;       // Initial tick (0)
    int24 tickSpacing;                 // Pool tick spacing (200)
    address locker;                    // ClankerLpLocker
    address mevModule;                 // ClankerMevBlockDelay
    uint24 baseFee;                    // 1% (10000)
    uint24 maxLpFee;                   // 5% (50000)
    uint256 referenceTickFilterPeriod; // 30
    uint256 resetPeriod;               // 120
    int24 resetTickFilter;             // 200
    uint256 feeControlNumerator;       // 500000000
    uint24 decayFilterBps;             // 7500 (75%)
}
```

## Production Deployment

To deploy ClankerAddressHelper to Base mainnet:

```bash
cd packages/contracts
pnpm hardhat ignition deploy ignition/modules/ClankerAddressHelper.ts --network base
```

Post-deployment, call `setClankerTokenBytecode()` with the ClankerToken bytecode to enable address prediction.

## Development History

- **Phase 1-2**: Initial CREATE2 research and validation
- **Phase 3**: Pool initialization fixes (poolData encoding)
- **Phase 4**: MEV module integration (ClankerMevBlockDelay)
- **Phase 5**: Aggressive cleanup - removed deprecated functions, fixed `_toMachineName()`

## Related Issues

- TAG Coins Epic: #528
- Clanker Integration: Feature branch `feature/clanker-evaluation`
