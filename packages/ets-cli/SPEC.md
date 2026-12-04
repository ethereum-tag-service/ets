<!-- last-verified: 2026-05-13 -->
# packages/ets-cli — Public Interface Specification

Command-line interface for interacting with ETS smart contracts.

**CLI binary**: `ets` (from `bin` mapping to `dist/index.js`)

## Stability

| Interface | Stability |
|-----------|-----------|
| CLI commands and flags | **Stable** — user-facing |
| Environment variables | **Stable** |
| Exit codes | Internal |

## Global Options

| Option | Description | Default |
|--------|-------------|---------|
| `-n, --network <network>` | Network to use | `localhost` |
| `-d, --debug` | Enable debug output | `false` |

## Config Path

The CLI reads its dotenv config from the XDG user config path: `$XDG_CONFIG_HOME/ets/.env`, or `~/.config/ets/.env` when `XDG_CONFIG_HOME` is unset. The installer creates this file if it does not already exist.

The CLI does not load `packages/ets-cli/.env` or a `.env` file from the current working directory. Shell environment variables still take precedence over values from the config file.

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `PRIVATE_KEY` | Write commands only | Wallet private key for signing transactions |
| `NETWORK` | No | Default network |
| `DEBUG` | No | Enable debug output |

**Pre-execution contract**: Validates network before command execution. `PRIVATE_KEY` is required only for commands that sign transactions (write commands). Read-only commands (`info`, `tags info`, `channel info`, `channel list`, `roles list`, `targets info`, `targets list`) work without it.

## Commands

### System Commands

```bash
ets info [--detailed]    # Deployment information, contract addresses
ets account              # Current account address, balance, owned channel
```

### Role Commands

```bash
ets roles check [address]   # Check roles for address (defaults to wallet)
ets roles list              # List system role assignments
```

### Channel Commands

```bash
ets channel add <name>      # Create new channel via factory
ets channel list [--no-fallback]  # List all channels (subgraph → RPC fallback by default)
ets channel info <name>     # Get channel details
ets channel set-profile <name> --url <url> --description <text>  # Set channel URL and description (owner only)
ets channel fund <name|address> <amount>  # Send ETH to a channel for sponsored-mode writes
ets channel pause <name>    # Pause channel (owner only)
ets channel unpause <name>  # Unpause channel (owner only)
ets channel policy info <name>
ets channel policy set-api-enabled <name> <true|false>
ets channel policy set-funding-mode <name> <router|sponsored> <true|false>
ets channel policy set-attribution-mode <name> <asserted|delegated|self> <true|false>
ets channel policy add-signer <name> <signer> --valid-until <unix>
ets channel policy remove-signer <name> <signer>
ets channel policy add-router-submitter <name> <submitter> --valid-until <unix>
ets channel policy remove-router-submitter <name> <submitter>
ets channel policy disable-router-submitter <name> <submitter>
```

| Command | Preconditions | Side Effects |
|---------|---------------|--------------|
| `add` | Unique name, sender doesn't own channel | Creates channel via factory, registers with access controls |
| `list` | None | Read-only. **Data source**: prefers the subgraph; on subgraph failure, falls back to a direct RPC log scan over `ETSChannelFactory` events and emits a yellow warning with the underlying reason. Pass `--no-fallback` to fail-fast (exit 1) instead of falling back. The two paths produce different metadata (subgraph: indexed status + counts; RPC: raw log presence only). |
| `info` | Channel exists | Read-only. Reads owner, pause state, URL and description from the channel contract; activity counters come from the subgraph. JSON `data` has `url` and `description` exactly as stored onchain (empty string when not set). When the profile read succeeds and returns no data (logic before ETSChannel v0.1.0, whose payable fallback answers the unknown selector with nothing) both are omitted and `warnings` carries `PROFILE_UNAVAILABLE`. When the profile read fails in any other way, a revert or JSON-RPC error reply included (the RPC returns an internal error, is unreachable, rate-limited or times out), the command exits 1 with error code `PROFILE_READ_FAILED`. Text output removes control characters (U+0000 to U+001F, U+007F to U+009F) from the name, URL and description before printing; `channel list` does the same for channel names |
| `set-profile` | Sender is the channel owner; channel logic is ETSChannel v0.1.0 or later. `--url` and `--description` are both required; `""` clears a value. URL at most 200 bytes, description at most 160 bytes (UTF-8 bytes, checked before sending) | Calls `setChannelProfile(url, description)`, which replaces both values in one transaction. Works while the channel is paused. JSON `data`: `name`, `address`, `url`, `description`, `transactionHash`, `blockNumber`. Before sending, it reads `getChannelUrl`: when the read succeeds and returns no data (logic before v0.1.0, where the transaction would land in the payable fallback and store nothing) it stops with `PROFILE_NOT_SUPPORTED` and sends no transaction; when the read fails in any other way it stops with `PROFILE_READ_FAILED`. After sending, a receipt with no `ChannelProfileSet` event is also `PROFILE_NOT_SUPPORTED`. Error codes: `CHANNEL_NOT_FOUND`, `NOT_CHANNEL_OWNER`, `PROFILE_TOO_LONG`, `PROFILE_NOT_SUPPORTED`, `PROFILE_READ_FAILED` (the pre-send read failed at the RPC; no transaction was sent), `TRANSACTION_FAILED`, `UNKNOWN_ERROR` |
| `fund` | Channel exists, `PRIVATE_KEY` wallet has ETH | Sends ETH to the channel contract and prints the new channel balance |
| `pause` | Sender is owner, channel not paused | Pauses channel |
| `unpause` | Sender is owner, channel is paused | Unpauses channel |

### Tag Commands

```bash
ets tags create "#tag1 #tag2" [--channel <name>]
ets tags apply "<url>" "#tag1 #tag2" [--channel <name>] [--record-type <type>] [--attribution <implicit-self|self|delegated>] [--delegation-token <bearer>] [--expires-in <sec>] [--max-total-fee-wei <wei>] [--request-id <id>] [--target-data <value>] [--target-data-file <path>] [--target-data-version <n>] [--self-fund]
ets tags remove "<url>" "#tag1 #tag2" [--channel <name>] [--record-type <type>] [--attribution <implicit-self|self|delegated>] [--delegation-token <bearer>] [--expires-in <sec>] [--max-total-fee-wei <wei>] [--request-id <id>] [--target-data <value>] [--target-data-file <path>] [--target-data-version <n>] [--self-fund]
ets tags replace "<url>" "#tag1 #tag2" [--channel <name>] [--record-type <type>] [--attribution <implicit-self|self|delegated>] [--delegation-token <bearer>] [--expires-in <sec>] [--max-total-fee-wei <wei>] [--request-id <id>] [--target-data <value>] [--target-data-file <path>] [--target-data-version <n>] [--self-fund]
ets tags self-modify "<url>" "#tag1 #tag2" [--channel <name>] [--record-type <type>] [--mode <append|replace|remove>]
ets tags info <tag>
```

| Option | Default | Description |
|--------|---------|-------------|
| `-r, --channel` | `ETSChannel` | Channel to use |
| `-t, --record-type` | `bookmark` | Tagging record type |
| `-a, --attribution` | `implicit-self` | Direct caller attribution mode for unified writes: `implicit-self`, `self`, or `delegated` |
| `--delegation-token` | None | Bearer token from `ets delegation sign`; required when `--attribution delegated` |
| `--expires-in` | `3600` | Request lifetime in seconds |
| `--max-total-fee-wei` | quoted fee | Explicit fee ceiling encoded into the request |
| `--request-id` | random | Optional request-id seed (normalized to bytes32) |
| `--target-data` | empty envelope | Target-data observation bytes carried with the tagging input: `0x...` hex is used verbatim, anything else is UTF-8 encoded exactly as given. Bytes are signed and hashed exactly as supplied — no canonicalization |
| `--target-data-file` | None | Read the exact target-data bytes from a file (mutually exclusive with `--target-data`) |
| `--target-data-version` | `1` with data, `0` without | Target-data envelope version. `0` + empty bytes = no observation; `1` = ETS Target Metadata v0 (bytes are validated before signing and invalid v0 is refused); other nonzero versions carry opaque bytes |
| `--self-fund` | off | Pay the quoted protocol fee from the caller wallet as `msg.value` instead of channel balance — a direct user-funded submission that needs no channel funding and no Channel API service |
| `-m, --mode` | `append` | Self-modify action for `ETS.taggerModifyTags()` |

Target data is validated against the protocol caps (2,048 bytes per input,
16,384 bytes and 10 inputs per transaction) before signing, and the payload
bytes are public, permanent onchain calldata.

| Command | Preconditions | Side Effects | Fees |
|---------|---------------|--------------|------|
| `create` | Tags start with `#`, channel exists | Creates TAGs via channel, waits for coin deployment (live networks) | None |
| `apply` | Tags start with `#`, channel exists, channel funded; delegated mode requires a valid bearer | Unified `channel.applyTags(request,payload,auth)` path; local wallet signs for `self`/`delegated` or uses `implicit-self` carve-out | Channel ETH quote |
| `remove` | Tags start with `#`, channel exists, channel funded | Unified `channel.removeTags(request,payload,auth)` path | Usually zero, but request still quotes through channel policy |
| `replace` | Tags start with `#`, channel exists, channel funded | Unified `channel.replaceTags(request,payload,auth)` path | Channel ETH quote |
| `self-modify` | Existing tagging record owned by current tagger | Calls `ETS.taggerModifyTags()` directly | None |
| `info` | None | Read-only | None |

### Delegation Commands

```bash
ets delegation typed-data <channel> --valid-until <unix>
ets delegation sign <channel> --valid-until <unix> [--signer <address>]
ets delegation bump-epoch [--channel <name>]
```

`delegation sign` prints a URL-safe base64 bearer token containing:
`{ version, channelAddress, policyAddress, signer?, delegation, delegationSignature }`.
For `--attribution delegated`, the CLI decodes this token, uses `delegation.tagger` as the request tagger, signs the `AuthorizedTagRequest` with the current wallet, and submits `auth = { requestSignature, delegation, delegationSignature }`.

| Command | Preconditions | Side Effects |
|---------|---------------|--------------|
| `typed-data` | `PRIVATE_KEY` set for tagger wallet | Prints delegation typed data for the current tagger |
| `sign` | `PRIVATE_KEY` set for tagger wallet | Signs a delegation bearer token |
| `bump-epoch` | `PRIVATE_KEY` set for tagger wallet | Revokes all prior delegations for the current tagger |

### Target Commands

```bash
ets targets create "<url>"    # Get or create target
ets targets info "<url>"      # Get target info
ets targets list              # List targets
```

Target metadata is supplied atomically with the tagging input (`ets tags
apply|replace|remove --target-data ...`); there is no post-hoc enrichment
command or service.

### Test Data Commands

```bash
ets testdata all       # Seed all test data
ets testdata tags      # Seed test tags
ets testdata records   # Seed test tagging records
```

Side effects: multiple on-chain mutations intended for local/dev testing.

## Networks

| Network | Chain ID | RPC |
|---------|----------|-----|
| `localhost` | 31337 | http://127.0.0.1:8545 |
| `anvilFork` | 84532 | http://127.0.0.1:8545 (Anvil fork) |
| `baseSepolia` | 84532 | Base Sepolia RPC |
| `staging` | 84532 | Staging (Base Sepolia addresses) |
| `base` | 8453 | Base Mainnet RPC |

## Dependencies

- `@ethereum-tag-service/contracts` for ABIs and deployment addresses.
- viem for public/wallet clients and transaction handling.
- RPC networks and deployed ETS contracts.

## Changed By

Update this spec when modifying:
- `src/commands/` — new commands, changed flags, or changed behavior
- `src/config.ts` — environment variable or network changes
- `package.json` `bin` field — binary name changes
