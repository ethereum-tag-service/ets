<!-- last-reviewed: 2026-11-24 -->
# Deployment Documentation

Guides for deploying, upgrading, and operating the ETS protocol across all environments.

## Files

| Document | Purpose |
|----------|---------|
| [DEPLOYMENT-GUIDE.md](DEPLOYMENT-GUIDE.md) | Fresh deployments, environment setup, mainnet checklist, promotion lifecycle, subgraph schema changes |
| [BASE-SEPOLIA-DEPLOYMENT.md](BASE-SEPOLIA-DEPLOYMENT.md) | Current Base Sepolia addresses, deploy blocks, read-back configuration, and smoke evidence |
| [ETS-XYZ-RELEASE.md](ETS-XYZ-RELEASE.md) | ets.xyz staging (`staging.ets.xyz`, tracks `main`) and promotion to `ets.xyz` |
| [UPGRADE-GUIDE.md](UPGRADE-GUIDE.md) | Contract upgrade procedure (fork test, testnet, mainnet) and UUPS concepts |
| [CLOUD-OPERATIONS.md](CLOUD-OPERATIONS.md) | Superseded notice for the removed ETS Core Processor's Fly.io + Temporal runbook, with pointers to current docs |
| [ETS-CORE-PROCESSOR-DECOMMISSION.md](ETS-CORE-PROCESSOR-DECOMMISSION.md) | External cleanup of the removed ETS Core Processor: Fly apps/secrets/volumes, DynamoDB checkpoints, wallets, shared-DB object drops |
| [KEY-MANAGEMENT.md](KEY-MANAGEMENT.md) | Role-separated key strategy, rotation, security |
| [X402-MAINNET-LAUNCH.md](X402-MAINNET-LAUNCH.md) | Channel API x402scan Base mainnet registration prep, env inventory, ownership proof, and launch-day validation |
| [CHANNEL-API-POLICY-BACKFILL-RUNBOOK.md](CHANNEL-API-POLICY-BACKFILL-RUNBOOK.md) | Existing-channel backfill flow for `ChannelApiPolicyPlugin`, including preflight, apply, verification, and rerun guidance |
| [CHANNEL-API-LEGACY-CUTOVER.md](CHANNEL-API-LEGACY-CUTOVER.md) | Channel API v1 legacy `ETSChannel` write ABI removal outcome and operator checks |

## Start Here

- **Deploying contracts to a new network?** Start with [DEPLOYMENT-GUIDE.md](DEPLOYMENT-GUIDE.md)
- **Upgrading existing contracts?** Start with [UPGRADE-GUIDE.md](UPGRADE-GUIDE.md)
- **Changing the subgraph schema?** Start with [DEPLOYMENT-GUIDE.md, "Subgraph Schema Changes"](DEPLOYMENT-GUIDE.md#subgraph-schema-changes)
- **Removing the retired ETS Core Processor's cloud footprint?** Start with [ETS-CORE-PROCESSOR-DECOMMISSION.md](ETS-CORE-PROCESSOR-DECOMMISSION.md)
- **Understanding key roles and security?** Start with [KEY-MANAGEMENT.md](KEY-MANAGEMENT.md)
- **Preparing x402scan registration?** Start with [X402-MAINNET-LAUNCH.md](X402-MAINNET-LAUNCH.md)
- **Backfilling Channel API policy onto existing channels?** Start with [CHANNEL-API-POLICY-BACKFILL-RUNBOOK.md](CHANNEL-API-POLICY-BACKFILL-RUNBOOK.md)
- **Verifying the Channel API ABI cutover?** Start with [CHANNEL-API-LEGACY-CUTOVER.md](CHANNEL-API-LEGACY-CUTOVER.md)

## Related

- [packages/contracts/config/README.md](../../packages/contracts/config/README.md) -- Hardhat configuration model
- [docs/architecture/](../architecture/) -- System architecture and sequence diagrams
- `docs/archive/deployment/` -- Legacy planning documents (ENV-CONFIG-STRATEGY.md)
