# ETS CLI - Claude Context

This file provides context for Claude Code when working with the ETS CLI package.

## Overview

Command-line interface for interacting with ETS smart contracts. Built with Commander.js for portability (chosen over Hardhat plugins).

## Quick Reference

| Command | Purpose |
|---------|---------|
| `pnpm build` | Build CLI |
| `pnpm dev` | Development mode (watch) |
| `pnpm ets <command>` | Run CLI commands |
| `pnpm typecheck` | Type checking |

## Development Workflow

```bash
# Standard testing sequence
cd packages/ets-cli
pnpm build
pnpm ets info --network localhost
# Then test other commands progressively
```

## CLI Commands

### System
```bash
ets info [--detailed]     # Deployment info
ets account               # Current account
ets roles check [address] # Check roles
ets roles list            # List role assignments
```

### Channels
```bash
ets channel add <name>    # Add channel
ets channel info <name>   # Get info
ets channel set-profile <name> --url <url> --description <text>  # Set URL and description (owner)
ets channel list          # List all
ets channel pause <name>  # Pause channel
```

### Tags
```bash
ets tags create "#tag1" "#tag2" [--channel ETSChannel]  # Create tags
ets tags apply "url" "#tag1" "#tag2"                    # Apply to target
ets tags info <tag>                                     # Get tag info
```

## Global Options

All commands support:
- `-n, --network <network>` - localhost, baseSepolia, base
- `-d, --debug` - Enable debug output
- `-h, --help` - Display help

## Configuration

Environment variables (`$XDG_CONFIG_HOME/ets/.env`, or `~/.config/ets/.env` when unset):
```bash
PRIVATE_KEY=...          # Required for write commands (channels, tags, targets, testdata)
NETWORK=localhost        # Default network
DEBUG=false              # Enable debug output
```

The CLI does not read a package-local `packages/ets-cli/.env` file.

Read-only commands (`info`, `tags info`, `channel info`, `channel list`, `roles list`, `targets info`, `targets list`) work without `PRIVATE_KEY`.

## Network Support

| Network | Chain ID | Description |
|---------|----------|-------------|
| localhost | 31337 | Local Hardhat node |
| anvilFork | 84532 | Anvil fork of Base Sepolia |
| baseSepolia | 84532 | Base Sepolia testnet |
| staging | 84532 | Staging (Base Sepolia addresses) |
| base | 8453 | Base mainnet |

Contract addresses auto-loaded from deployment artifacts.

## Architecture Notes

- **Commander.js** chosen over Hardhat plugins for portability — see [ADR-001](../../docs/architecture/ADR-001-CLI-PLATFORM-POSTURE.md)
- Uses viem for blockchain interaction (following project migration)
- Loads contract addresses from `@ethereum-tag-service/contracts/deployments`

## Related Documentation

- [Public Interface Spec](./SPEC.md) - Stable CLI commands, flags, and exit codes
- [README.md](./README.md) - Full CLI documentation
- [ADR-001: CLI Platform Posture](../../docs/architecture/ADR-001-CLI-PLATFORM-POSTURE.md) - Framework decision record
- [Contracts CLAUDE.md](../contracts/CLAUDE.md) - Contract context
- [Root CLAUDE.md](../../CLAUDE.md) - Project-wide context
