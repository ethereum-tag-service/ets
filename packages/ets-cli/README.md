# ETS CLI

Command-line interface for interacting with ETS (Ethereum Tag Service) smart contracts.

## Installation

```bash
./packages/ets-cli/install.sh
```

This builds the CLI and links `ets` globally. Run `ets --help` to verify.

## Configuration

The install script creates `~/.config/ets/.env`. Edit it to set your network and key:

```bash
NETWORK=baseSepolia
PRIVATE_KEY=0x...                  # for write commands

# Optional — public RPCs are used by default
RPC_URL_BASE_SEPOLIA=https://...   # default: https://sepolia.base.org
RPC_URL_BASE=https://...           # default: https://mainnet.base.org
```

Run `ets config` to verify settings. Read-only commands work without `PRIVATE_KEY`.

## Usage

### Global Options

All commands support these options:
- `-n, --network <network>` - Network to use (localhost, baseSepolia, base)
- `-d, --debug` - Enable debug output
- `-h, --help` - Display help

### Commands

#### System Information

```bash
# Display deployment information
ets info [--detailed]

# Show current account info
ets account
```

#### Channel Management

```bash
# Add a new channel
ets channel add <name>

# Get channel information
ets channel info <name>

# List all channels
ets channel list

# Set the channel URL and description (channel owner only; "" clears a value)
ets channel set-profile <name> --url <url> --description <text>

# Fund a channel for sponsored-mode writes
ets channel fund <name|address> <amount>

# Pause a channel
ets channel pause <name>

# Inspect or manage Channel API policy
ets channel policy info <name>
ets channel policy set-api-enabled <name> true
ets channel policy set-funding-mode <name> router true
ets channel policy add-signer <name> <signer> --valid-until <unix>
ets channel policy add-router-submitter <name> <submitter> --valid-until <unix>
```

#### Role Management

```bash
# Check roles for an address (defaults to current wallet)
ets roles check [address]

# List system role assignments
ets roles list
```

#### Tag Operations

```bash
# List tags (subgraph-backed)
ets tags list [--limit 20]

# Create new tags (must start with #)
ets tags create "#tag1" "#tag2" "#tag3" [--channel ETSChannel]

# Mint a TAG coin for an existing tag
ets tags mint-coin "#tag" [--channel ETSChannel]

# Unified channel write: direct caller, channel-funded or self-funded envelope
ets tags apply "https://example.com" "#tag1" "#tag2" [--channel ETSChannel] [--attribution implicit-self|self|delegated] [--target-data '<json>'] [--self-fund]
ets tags remove "https://example.com" "#tag1" [--channel ETSChannel] [--attribution implicit-self|self|delegated] [--target-data '<json>'] [--self-fund]
ets tags replace "https://example.com" "#tag1" "#tag2" [--channel ETSChannel] [--attribution implicit-self|self|delegated] [--target-data '<json>'] [--self-fund]

# Explicit sovereignty path: direct ETS Core self-modification
ets tags self-modify "https://example.com" "#tag1" --mode append|replace|remove

# Get tag information
ets tags info "#tag"
```

#### Delegation

```bash
# Prepare or sign a delegation bearer token for the current tagger wallet
ets delegation typed-data ETSChannel --valid-until <unix>
ets delegation sign ETSChannel --valid-until <unix> [--signer <address>]

# Revoke all prior delegations for the current tagger wallet
ets delegation bump-epoch --channel ETSChannel
```

## Examples

### Basic Setup

```bash
# Check deployment status
ets info --network localhost

# Check your account and roles
ets account
ets roles check
```

### Managing Channels

```bash
# Add a new channel
ets channel add MyChannel --network localhost

# Check channel status
ets channel info MyChannel

# Set the channel URL (at most 200 bytes) and description (at most 160 bytes)
ets channel set-profile MyChannel --url https://example.com --description "Bookmarks from the reading group"

# Fund channel-sponsored writes
ets channel fund MyChannel 0.01ether --network localhost

# Inspect policy state
ets channel policy info MyChannel

# Pause the channel
ets channel pause MyChannel
```

### Working with Tags

```bash
# Create some tags (must start with #)
ets tags create "#defi" "#ethereum" "#blockchain"

# Apply tags through the unified Channel API path
ets tags apply "https://ethereum.org" "#ethereum" "#blockchain" "#web3"

# Force a signed SELF envelope instead of the implicit-self carve-out
ets tags apply "https://ethereum.org" "#ethereum" --attribution self

# Carry a target-data observation with the tagging input (atomic, no enrichment service).
# Bytes are signed exactly as supplied and become public, permanent calldata.
ets tags apply "https://ethereum.org" "#ethereum" --attribution self --target-data '{"title":"Ethereum"}'

# Direct user-funded submission: pay the quoted fee as msg.value, no channel
# funding and no Channel API service required.
ets tags apply "https://ethereum.org" "#ethereum" --attribution self --target-data-file ./metadata.json --self-fund

# Use a delegation bearer signed by wallet A, submitted by wallet B
ets delegation sign ETSChannel --valid-until 1798790400 --signer 0x1234567890abcdef1234567890abcdef12345678
PRIVATE_KEY=<walletB-pk> ets tags apply "https://ethereum.org" "#service" --attribution delegated --delegation-token <bearer>

# Modify your own record directly in ETS Core
ets tags self-modify "https://ethereum.org" "#curated" --mode append

# Check if a tag exists
ets tags info "#ethereum"
```

## Channel API Notes

- `ets tags apply/remove/replace` use the unified `(request, payload, auth)` channel surface. By default they do not pay `msg.value`; the channel must have enough ETH deposited to cover the quoted fee. Pass `--self-fund` to pay the quoted fee from the caller wallet as `msg.value` instead.
- Every tagging input carries the target-data envelope. `--target-data`/`--target-data-file` attach an observation (version 1 = ETS Target Metadata v0, validated before signing); omitting them sends the empty envelope ("no observation"). There is no post-hoc enrichment command, service, or fallback.
- `--attribution implicit-self` uses the direct caller carve-out and skips the request signature. `--attribution self` signs the canonical `AuthorizedTagRequest` locally. `--attribution delegated` requires `--delegation-token` from `ets delegation sign`; the current wallet signs and submits on behalf of the token's tagger.
- `ets tags self-modify` is intentionally separate. It calls `ETS.taggerModifyTags()` and bypasses Channel API policy by design.
- Sponsored mode has no per-channel submitter allowlist in the current v2.5 surface. Operator-managed trust is expressed through authorized signers, while router mode has its own submitter allowlist.

## Development

```bash
# Run in development mode (watch for changes)
pnpm dev

# Run directly with tsx
pnpm ets <command>

# Type checking
pnpm typecheck

# Linting
pnpm lint
```

## Network Support

The CLI supports the following networks:
- `localhost` (default) - Local Hardhat node
- `anvilFork` - Anvil fork of Base Sepolia
- `baseSepolia` - Base Sepolia testnet
- `staging` - Staging (Base Sepolia addresses)
- `base` - Base mainnet

Contract addresses are automatically loaded from the deployment artifacts.

## Security

- Never commit your `.env` file
- Keep your private keys secure
- Use hardware wallets for production operations

## License

MIT
