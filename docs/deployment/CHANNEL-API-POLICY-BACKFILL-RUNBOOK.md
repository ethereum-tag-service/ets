<!-- last-reviewed: 2026-04-29 -->
# Channel API Policy Backfill Runbook

Backfill `ChannelApiPolicyPlugin` onto existing channels before any caller migration or Channel API mode enablement depends on the unified `ETSChannel` entry points.

## Scope

This runbook covers existing channels only.

- `ETS Reference Channel` (`ETSChannel`)
- `t4.ag`
- `t4ag`
- Every other deployed channel discovered from `ChannelAdded` history during preflight

Fresh factory-created channels are already covered by the factory auto-install path from `ets-1csp.38`.

## Prerequisites

1. The target network must already have the upgraded `ETSChannel` implementation deployed.
2. The target network must already have a singleton `ChannelApiPolicyPlugin` entry in Ignition `deployed_addresses.json`.
3. You need RPC access for the target network.
4. For `apply` mode, the signer must be able to perform the required mutation.
   `setChannelApiPolicy(...)` is owner-only.
   `policy.install(channel)` is permissionless, but it only helps after the channel already points at the singleton policy.

## Commands

Dry-run / preflight:

```bash
cd packages/contracts
HARDHAT_NETWORK=baseSepolia \
pnpm backfill:channel-api-policy \
  --output ../../tmp/channel-api-policy-backfill.baseSepolia.preflight.json
```

Apply with the current signer:

```bash
cd packages/contracts
HARDHAT_NETWORK=baseSepolia \
pnpm backfill:channel-api-policy \
  --apply \
  --output ../../tmp/channel-api-policy-backfill.baseSepolia.apply.json
```

The script:

- reads the plugin address from Ignition `deployed_addresses.json`
- scans `ChannelAdded` history from `ETSAccessControls`
- classifies known targets plus audit-surfaced extras
- writes a machine-readable readiness report

## Status meanings

- `already-installed`: channel already points at the singleton policy and `policy.isInstalled(channel) == true`
- `ready`: current signer can complete the remaining action set now
- `applied`: this run made the required mutation and post-checks passed
- `blocked-missing-plugin-deployment`: the singleton policy is not present in Ignition deployment outputs yet
- `blocked-channel-implementation-outdated`: the channel does not expose `channelApiPolicy()` yet; upgrade the channel implementation first
- `blocked-not-owner`: the current signer is not the channel owner required for `setChannelApiPolicy(...)`
- `failed`: a transaction reverted or a post-check failed

## Execution order

1. Run dry-run first and save the JSON report.
2. Resolve any `blocked-missing-plugin-deployment` or `blocked-channel-implementation-outdated` items before retrying.
3. Group channels by owner.
4. Re-run `--apply` once per owner cohort until all intended targets are `applied` or `already-installed`.
5. Save each JSON output so downstream migration work has a concrete readiness artifact.

## Verification

For each successfully backfilled channel, confirm:

1. `channel.channelApiPolicy()` equals the singleton `ChannelApiPolicyPlugin` address.
2. `policy.isInstalled(channel)` returns `true`.
3. `policy.apiEnabled(channel)` remains `false`.
4. `policy.isFundingModeEnabled(channel, ROUTER)` and `policy.isFundingModeEnabled(channel, SPONSORED)` remain `false`.
5. `policy.isAttributionModeAccepted(channel, ASSERTED|DELEGATED|SELF)` remain `false`.

The backfill does not enable API traffic. It only wires the policy singleton and preserves the locked-down default state.

## Rerun and resume behavior

- Re-running the script is safe.
- If a channel is already wired and installed, the report returns `already-installed`.
- If only `install(channel)` is still missing, the script surfaces `install-policy-state` as the only pending action.
- Use the previous JSON report to rerun only the owner cohorts that still need work.

## Failure handling

- `blocked-not-owner`: switch to the correct owner key and rerun `--apply`.
- `blocked-channel-implementation-outdated`: stop. Upgrade the channel implementation first.
- `blocked-missing-plugin-deployment`: stop. Deploy the singleton policy and regenerate Ignition outputs first.
- `failed`: inspect the transaction hash or error in the JSON artifact, fix the cause, and rerun.

## Rollback posture

There is no destructive rollback step for this backfill.

Least-destructive response:

1. Stop further owner-cohort apply runs.
2. Do not enable `apiEnabled` or any Channel API modes on partially backfilled channels.
3. Keep callers on legacy or sovereignty-only paths until every required channel is `already-installed` or `applied`.

This runbook intentionally favors pausing rollout over contract churn.
