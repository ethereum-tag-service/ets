# Base Account SDK — ETS CLI Integration Plan

> **Status**: Revised after doc validation
> **Date**: 2026-03-27
> **Priority**: v2 feature, not launch-critical

## Problem

Users currently need `PRIVATE_KEY` for all ETS CLI write commands. That is acceptable for operators, but it is a poor default for normal users:

- Most users do not have a dedicated private key ready
- Many users do not know how to fund or secure one
- The current flow pushes key management risk onto the user

## Summary

We should still pursue Base Account support, but the original plan assumed a simpler model than the docs support.

The main correction is this:

- **Base Account is documented as a browser/provider-first system**
- **It is not documented as a generic OAuth session that a CLI can reuse headlessly for signing**
- **Paymaster support is explicit configuration, not automatic**
- **Sub Accounts and P256 keys are advanced building blocks, not a turnkey PK-free CLI mode**

Because of that, the recommended rollout is:

1. **Phase 0**: Refactor the CLI so writes no longer assume a raw viem private-key wallet everywhere
2. **Phase 1**: Add a **web-assisted Base Account mode** for PK-free login and write flows
3. **Phase 2 (optional)**: Evaluate a **headless sub-account mode** only if browser-assisted writes are not sufficient

## What The Base Docs Actually Support

### Supported and documented

- Browser-based Sign in with Base / SIWE flows
- An EIP-1193 provider returned by `createBaseAccountSDK()`
- Viem/Wagmi integration through `custom(provider)`
- Sub Account creation and management
- Explicit paymaster configuration via `paymasterUrls`
- Crypto key account inspection with session semantics

### Not documented as a primary flow

- A CLI callback that receives a reusable Base Account session token and later signs transactions without a browser/provider
- A documented headless signing flow where Base Account acts as a drop-in replacement for the CLI's current local `WalletClient`

## Decision

### Recommended v1 architecture

Implement **PK-free CLI auth** with **browser-assisted write confirmation**, not headless signing.

That means:

- `ets login` links the CLI to an ETS backend session using Base Account sign-in in the browser
- The CLI stores an **ETS-issued session token**, not a presumed reusable Base Account session token
- CLI write commands create **pending intents**
- The browser confirms and signs those intents using Base Account
- The CLI polls for result and prints transaction status

This matches the documented Base model and avoids inventing an unsupported session-signing abstraction.

### Deferred architecture

If we later need truly headless PK-free writes, treat that as a separate project:

- app-specific Sub Account strategy
- local encrypted owner key storage
- bundler + paymaster integration
- recovery / revocation / rotation model

That is possible in principle, but it is meaningfully more complex and should not be hidden behind the current `ets login` proposal.

## User Experience

### Current

```bash
./packages/ets-cli/install.sh
# Edit ~/.config/ets/.env
# Set PRIVATE_KEY
# Fund wallet
ets tags create "#test"
```

### Proposed v1

```bash
./packages/ets-cli/install.sh
ets login
# Browser opens ETS auth page
# User signs in with Base Account

ets tags create "#test"
# Browser opens a confirmation page for this command
# User confirms with Base Account
# CLI waits and prints tx hash/result
```

## Phase 0 — CLI Refactor

Before adding Base Account, we need to remove the assumption that every write path is a local private-key wallet.

### Current constraint

Today the CLI is tightly coupled to `PRIVATE_KEY`:

- `getWalletClient()` throws if `PRIVATE_KEY` is missing
- `createWriteContext()` always returns a viem wallet client
- write commands call `ctx.walletClient.writeContract(...)` directly

### Required refactor

Introduce a signer abstraction for writes.

Example shape:

```ts
interface WriteExecutor {
  getAddress(): Promise<`0x${string}`>
  writeContract(request: WriteContractParameters): Promise<`0x${string}`>
}
```

Then implement:

- `PrivateKeyWriteExecutor` for the current flow
- `IntentWriteExecutor` for browser-assisted Base Account writes

### Phase 0 deliverables

1. Replace direct `walletClient` assumptions in command handlers with a write executor abstraction
2. Keep the current `PRIVATE_KEY` flow fully working
3. Add an auth state store under `~/.config/ets/session.json`
4. Update `ets account` to display auth mode and linked identity metadata

## Phase 1 — Web-Assisted Base Account Mode

This is the recommended first implementation.

### Login flow

```text
ets login
  -> starts local callback server or polling session
  -> opens https://ets.xyz/auth/cli/start?... in browser
  -> browser uses Base Account sign-in / SIWE
  -> ETS backend verifies signature and identity
  -> ETS backend issues ETS CLI session token
  -> CLI stores ~/.config/ets/session.json
```

### Write flow

```text
ets tags create "#test"
  -> CLI loads ETS session
  -> CLI sends an intent to ETS backend
  -> CLI opens confirmation URL in browser
  -> browser confirms with Base Account
  -> browser/provider submits transaction using configured paymaster flow
  -> CLI polls intent status
  -> CLI prints tx hash + receipt status
```

### Why this is the right v1

- No raw private key required in the CLI
- Uses documented Base Account browser/provider flow
- ETS controls its own session format and auth lifecycle
- Keeps signing UX in the environment Base Account actually documents well

### CLI changes

1. `ets login`
   - Starts auth handshake
   - Opens browser
   - Stores ETS session
2. `ets logout`
   - Clears local ETS session
   - Revokes or invalidates backend session if supported
3. `ets account`
   - Shows auth mode: `private-key` or `base-account`
   - Shows linked wallet / smart wallet / session expiry where available
4. Write commands
   - Use `IntentWriteExecutor` when auth mode is `base-account`
5. Shared UX
   - Helpful prompts when browser confirmation is needed
   - Clear status when login has expired

### Backend requirements

1. `GET /auth/cli/start`
   - Creates one-time login challenge
2. `POST /auth/cli/verify`
   - Verifies SIWE / Base Account auth result
3. `POST /api/cli/intents`
   - Creates pending write intent
4. `GET /api/cli/intents/:id`
   - Returns status, tx hash, errors
5. Browser confirmation page
   - Uses Base Account SDK provider
   - Displays contract action details before user confirms
6. Session management
   - ETS-issued token format
   - Expiry / refresh / revoke policy

### Paymaster requirements

Gas sponsorship is not implicit. We must configure it explicitly.

Initial recommendation:

- Support sponsorship on **Base Sepolia first**
- Add mainnet sponsorship only after limits, abuse controls, and cost monitoring are in place
- Treat sponsorship failure as a handled error with a clear fallback message

## Phase 2 — Optional Headless Mode

Only do this if we decide browser confirmation is unacceptable.

### Candidate model

- Use Base Account Sub Accounts for ETS-specific transaction context
- Provision a local owner account for the CLI
- Encrypt that owner material locally
- Use Base Account SDK sub-account capabilities and explicit paymaster configuration

### Why this is separate

This is not just "Phase 1 without a browser". It adds real product and security decisions:

- What key material lives on disk?
- How is it encrypted?
- How is it recovered?
- How is it rotated or revoked?
- Is the account a `LocalAccount`, WebAuthn-derived account, or some managed owner path?
- How do we prevent silent abuse of sponsored transactions?

### Additional work required

1. Local secure storage design
2. Owner account provisioning flow
3. Sub Account lifecycle management
4. Bundler + paymaster integration
5. Recovery / migration tooling
6. Threat model review

## Explicit Non-Goals

The revised plan does **not** assume:

- a generic Base OAuth session token usable by the CLI for future signing
- automatic gas sponsorship with zero configuration
- that `generateKeyPair()` alone solves headless CLI signing
- that swapping `createWriteContext()` is enough without wider command-path refactoring

## Security Notes

- ETS session tokens must be scoped, expiring, and revocable
- Do not store raw Base identity artifacts unless required
- Do not claim "gas-free" unless paymaster coverage is actually configured for the active network
- If headless mode is ever added, treat local key custody as a first-class security review item

## Open Questions

1. Is browser confirmation acceptable for v1 write commands?
2. Should `ets login` support multiple profiles or only one active session?
3. Do we want Base Account support on testnet only at first?
4. Which write actions are safe to sponsor on mainnet, and under what quota?
5. Does ETS want an eventual headless mode badly enough to own local key custody complexity?

## Recommendation

Proceed with:

1. **Phase 0 refactor**
2. **Phase 1 web-assisted Base Account integration**

Do **not** start with the original "OAuth callback -> stored session -> transparent headless signing" model. That model is not grounded well enough in the documented Base Account flow.

## Key References

- Base Account overview: https://docs.base.org/base-account/overview/what-is-base-account
- Authenticate Users: https://docs.base.org/base-account/guides/authenticate-users
- SignInWithBaseButton: https://docs.base.org/base-account/reference/ui-elements/sign-in-with-base-button
- Web quickstart: https://docs.base.org/base-account/quickstart/web
- `createBaseAccountSDK`: https://docs.base.org/base-account/reference/core/createBaseAccount
- Sub Accounts: https://docs.base.org/base-account/improve-ux/sub-accounts
- `generateKeyPair`: https://docs.base.org/base-account/reference/core/generateKeyPair
- `getCryptoKeyAccount`: https://docs.base.org/base-account/reference/core/getCryptoKeyAccount

## Timeline

Still not launch-critical. Revisit after the current testnet launch work is complete.
