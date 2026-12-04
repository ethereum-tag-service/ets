<!-- last-reviewed: 2026-11-24 -->
# Key Management Strategy - ETS TAG Coins

## Overview

This document outlines the key management strategy for ETS TAG Coins across different environments, using role-separated private keys for operational accounts.

## Private Key Role Model

**Core Principle**: Use separate private keys per role per environment, with clear separation of concerns.

### Environment Keys

- **Local Development**: `LOCAL_MNEMONIC` (or use default Hardhat mnemonic) for convenience
- **Base Sepolia (Staging)**: `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`
- **Base Mainnet (Production)**: `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`

### Role-Based Key Assignment

| Key | Role | Responsibilities |
|-----|------|-----------------|
| `ETS_DEPLOYER_KEY` | ETSAdmin | Contract deployment + ongoing admin (upgrades, config) |
| `ETS_PLATFORM_KEY` | ETSPlatform | Platform operations, fee collection, channel administration (`DEFAULT_ADMIN_ROLE`, `CHANNEL_ADMIN_ROLE`), channel beacon ownership |
| `ETS_CHANNEL_API_KEY` | Channel API submitter | Broadcasts signed envelopes for the optional Channel API (KMS/HSM reference outside local dev) |
| `ETS_CHANNEL_API_TREASURY_KEY` | Channel API treasury | Tops up submitter gas and other Channel API service balances |

No key exists for an offchain protocol writer. The `EVENT_PROCESSOR_ROLE`
was removed from the contracts in `ets-ount.6`, and `ETS_PROCESSOR_KEY` was
retired with the ETS Core Processor in `ets-ount.12`; target data now enters the protocol only inside the tagging
transaction, attributed according to its attribution mode. Removing the key from operator
environments and defunding its wallets is covered by
[ETS-CORE-PROCESSOR-DECOMMISSION.md](ETS-CORE-PROCESSOR-DECOMMISSION.md).

## Environment-Specific Strategy

### Local Development (Hardhat/Anvil)

- **Purpose**: Local testing and development
- **Keys**: `LOCAL_MNEMONIC` or Hardhat default (HD derivation acceptable for local)
- **Security**: Low - test keys only, no real value
- **Rotation**: Freely changeable, reset with each local network restart
- **Funding**: Automatic from local faucet/genesis

### Base Sepolia (Staging)

- **Purpose**: Integration testing and pre-production validation
- **Keys**: `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`
- **Security**: Medium - contains testnet ETH, linked to staging profiles
- **Funding**: Testnet faucets for all role addresses

### Base Mainnet (Production)

- **Purpose**: Live production environment
- **Keys**: `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY`
- **Security**: **CRITICAL** - contains real ETH, linked to production profiles
- **Funding**: Real ETH required for all operational addresses

## Role Definitions and Responsibilities

### ETSAdmin (`ETS_DEPLOYER_KEY`)

- **Primary Role**: Contract deployment and ongoing administration
- **Responsibilities**:
  - Deploy all ETS contracts during initial setup
  - Contract upgrades and administrative functions
  - Access control management
  - Emergency operations
- **Usage Pattern**: High during deployment, periodic for admin tasks
- **Gas Requirements**: High during deployment, moderate ongoing

### ETSPlatform (`ETS_PLATFORM_KEY`)

- **Primary Role**: Platform operations and fee management
- **Responsibilities**:
  - Platform fee collection and management
  - Revenue distribution operations
  - Platform-wide configuration changes
- **Usage Pattern**: Periodic platform operations
- **Gas Requirements**: Moderate, transaction-dependent

### Observation trust and the remaining privileged keys

Target-data observations carry provenance that is cryptographic against third
parties: `SELF` requires the tagger's EIP-712 signature over the exact bytes,
`IMPLICIT_SELF` requires the tagger as `msg.sender`, the observation event can
be emitted only through ETS Core, and every ETS Core entry point that accepts a
caller-supplied tagger or attribution mode admits only registered, unpaused
channel contracts. That
guarantee is conditional on two onchain keys staying honest
([spec §14.2](../architecture/AUTONOMOUS-TARGET-DATA-SPEC.md#142-provenance-forgery)):

- `ETS_PLATFORM_KEY` holds `DEFAULT_ADMIN_ROLE` and `CHANNEL_ADMIN_ROLE` and
  owns the channel beacon (`scripts/deployment/rotate-keys.ts`). A compromised
  platform key can register a hostile channel or swap the shared channel
  implementation for one that skips signature resolution.
- `ETS_DEPLOYER_KEY` holds `DEFAULT_ADMIN_ROLE` and can upgrade the core
  contracts. `configure-ets.ts` also grants it `CHANNEL_ADMIN_ROLE` and
  `SMART_CONTRACT_ROLE`, and `rotate-keys.ts` moves `CHANNEL_ADMIN_ROLE` along
  with `DEFAULT_ADMIN_ROLE` when the deployer rotates, so it can register a
  hostile channel just as the platform key can.

Abuse of either key is detectable after the fact, because every observation
names its channel and transaction, but the protocol cannot prevent it. Treat
both as the highest-value keys in the system.

### ETSClanker (Position 3)

- **Primary Role**: Clanker coin deployment for TAG coins
- **Responsibilities**:
  - Deploy TAG coins via Clanker factory
  - Pay gas for coin creation transactions
  - Handle Clanker-specific operations
- **Critical Dependencies**:
  - **Clanker Factory**: Address configured in contracts
  - **Gas Funding**: Sufficient ETH for deployment transactions
- **Usage Pattern**: High during coin creation periods
- **Gas Requirements**: High for coin deployment, low for management

## Technical Implementation

### Viem Private Key Integration

```typescript
import { privateKeyToAccount } from 'viem/accounts'
import { createWalletClient, createPublicClient, http } from 'viem'
import { base, baseSepolia } from 'viem/chains'

// Role-based account selection
const getAccount = (role: 'admin' | 'platform') => {
  const keys = {
    admin: process.env.ETS_DEPLOYER_KEY!,
    platform: process.env.ETS_PLATFORM_KEY!,
  }

  return privateKeyToAccount(keys[role] as `0x${string}`)
}

// Usage example in services
class ContractsService {
  constructor(chainId = 8453) {
    // Use the appropriate role key
    this.account = getAccount('platform')

    this.walletClient = createWalletClient({
      account: this.account,
      chain: chainId === 84532 ? baseSepolia : base,
      transport: http(rpcUrl)
    })
  }
}
```

### Multi-Owner Coin Configuration

For TAG coins created on Zora, three owners are configured:

```typescript
// In ContractsService
const buildCoinOwners = (): Address[] => {
  return [
    privateKeyToAccount(process.env.ETS_PLATFORM_KEY! as `0x${string}`).address,  // ETSPlatform
    process.env.ETS_CLANKER_ADDRESS as Address,  // ETSClanker
    process.env.EXTERNAL_OWNER_ADDRESS as Address, // External owner (Privy/etc)
  ].filter(Boolean)
}
```

## Security Recommendations

### Critical Security Measures

1. **Private Key Protection**:
   - Store private keys in secure environment variables (never in code)
   - Use `.env.local` (gitignored) or a secret manager, never `.env`
   - Use hardware security modules (HSM) in production
   - Never log or expose private keys in application logs

2. **Environment Separation**:
   - Completely separate keys per environment
   - Never use production keys in staging/development
   - Separate infrastructure and access controls

3. **Access Control**:
   - Limit production key access to essential personnel only
   - Implement multi-person authorization for key operations
   - Regular security audits of key access and usage
   - Use principle of least privilege for service accounts

### Operational Security

4. **Runtime Usage**:
   - Load keys at runtime from environment variables
   - Clear keys from memory after account derivation where possible
   - Use secure memory allocation for sensitive operations

5. **Monitoring and Alerts**:
   - Monitor all transactions from role addresses
   - Alert on unexpected transaction patterns or large transfers
   - Track ETH balances across all role addresses
   - Implement gas price limits and spending controls

## Key Rotation Strategy

### When to Rotate

- **Scheduled**: Annual rotation for production keys
- **Compromise**: Immediate rotation if any key is compromised
- **Personnel Changes**: Rotation when key personnel leave
- **Security Incidents**: Rotation as part of incident response

### Rotation Complexity

**Low Impact Rotation**:
- `ETS_DEPLOYER_KEY`, `ETS_PLATFORM_KEY` can be rotated with standard procedures
- Update contract permissions and service configurations

**High Impact Rotation**:
- **ETSClanker**: Requires Clanker configuration update to new address
- **Historical Data**: Previous coins remain owned by old addresses
- **Service Coordination**: All dependent services must update simultaneously

### Rotation Process

1. **Pre-Rotation Planning**:
   - Generate new private keys
   - Derive all new addresses and document changes
   - Plan Clanker configuration migration (for ETSClanker address change)
   - Coordinate service downtime window
   - Prepare rollback procedures

2. **Rotation Execution**:
   - Update environment variables with new keys
   - Restart all services to pick up new keys
   - Update contract permissions for new addresses
   - Update Clanker configuration for new ETSClanker address
   - Update monitoring systems with new addresses
   - Transfer any transferable ownerships

3. **Post-Rotation Validation**:
   - Test all critical functionality with new keys
   - Verify Clanker integration and coin creation works
   - Confirm all services operational
   - Monitor for any integration issues
   - Securely dispose of old keys

## Environment Configuration

### Development (.env.local)
```bash
# Local development - use default Hardhat mnemonic or custom
LOCAL_MNEMONIC="test test test test test test test test test test test junk"
CHAIN_ID=31337

# External integrations (optional for local)
PRIVY_WALLET_ADDRESS=0x... # Optional external owner
```

### Staging (.env.local)
```bash
# Base Sepolia - role-separated private keys
ETS_DEPLOYER_KEY="0x[deployer-private-key]"
ETS_PLATFORM_KEY="0x[platform-private-key]"
CHAIN_ID=84532

# External integrations
PRIVY_WALLET_ADDRESS=0x... # Staging Privy profile wallet
```

### Production (.env.local)
```bash
# Base Mainnet - role-separated private keys (CRITICAL)
ETS_DEPLOYER_KEY="0x[deployer-private-key]"
ETS_PLATFORM_KEY="0x[platform-private-key]"
CHAIN_ID=8453

# External integrations  
PRIVY_WALLET_ADDRESS=0x... # Production Privy profile wallet
```

### Role Address Reference

**Staging Example** (addresses derived from role keys):
```bash
# These addresses are derived at runtime, not stored
# ETS_DEPLOYER_KEY -> ETSAdmin = 0x...
# ETS_PLATFORM_KEY -> ETSPlatform = 0x...
```

## Legacy: HD Wallet Model

> **Note**: The HD wallet mnemonic model was used prior to the PK migration (completed 2026-03). It is documented here for historical reference. New deployments should use the private key role model described above.

The legacy model used a single mnemonic per environment (`STAGING_MNEMONIC`, `PRODUCTION_MNEMONIC`) with deterministic HD derivation:

- Position 0: ETSAdmin (deployer/admin)
- Position 1: ETSPlatform (platform operations/fees)
- Position 2: ETSEventProcessor (retired with the ETS Core Processor in `ets-ount.12`)
- Position 3: ETSClanker (coin deployment)

`STAGING_MNEMONIC` is retained only for pool/test wallets (positions 3+). All operational roles now use dedicated private keys.

## API Keys and External Integrations

### Blockchain Infrastructure

```bash
ALCHEMY_API_KEY_MAINNET=... # Base Mainnet RPC access
ALCHEMY_API_KEY_SEPOLIA=... # Base Sepolia RPC access
```

### Zora Protocol Integration

```bash
ZORA_API_KEY=... # Zora SDK authentication
```

### External Platform Integration

```bash
PRIVY_APP_ID=...
PRIVY_APP_SECRET=...
```

### API Key Management Best Practices

1. **Environment Separation**: Separate API keys per environment
2. **Least Privilege**: Use most restrictive scopes possible
3. **Monitoring**: Track API usage and rate limits
4. **Rotation Schedule**: Regular rotation based on security level
5. **Secure Storage**: Environment variables only, never in code
6. **Access Logging**: Monitor and audit API key usage

## Backup and Recovery

### Key Backup Strategy

1. **Multiple Secure Locations**: Store key backups in geographically distributed secure locations
2. **Shamir's Secret Sharing**: Split production keys using threshold schemes
3. **Offline Storage**: Hardware security devices
4. **Recovery Documentation**: Detailed procedures for key recovery
5. **Regular Testing**: Test recovery procedures with staging keys

### Recovery Scenarios

1. **Lost Key Access**: Process to recover from secured backups
2. **Compromised Key**: Emergency rotation and service migration
3. **Service Account Issues**: Alternative access through backup procedures
4. **Infrastructure Failures**: Cross-region recovery capabilities
5. **Platform Integration Changes**: Adaptation procedures for external service changes

## Future Governance Considerations

### Multi-Signature Evolution

Current implementation uses single-signature role-based accounts for operational efficiency. Future governance requirements may introduce multi-signature controls:

**Potential Multi-Sig Roles**:
- **ETSAdmin**: Governance-controlled administrative functions
- **ETSPlatform**: Treasury and fee management through DAO
- **Emergency Functions**: Multi-sig controlled emergency operations

**Implementation Constraints**:
- **Zora Profile Limitation**: Zora profiles require single-signature addresses
- **Operational Efficiency**: High-frequency operations (Channel API submitter) need single-sig
- **Hybrid Architecture**: Multi-sig governance with single-sig execution

### Governance Transition Strategy

1. **Phase 1** (Current): Single-sig role-based keys for all operations
2. **Phase 2**: Multi-sig for admin functions, single-sig for operations  
3. **Phase 3**: Full DAO governance with operational delegation

## Compliance and Auditing

### Key Management Auditing

- **Key Access**: Track all access to production keys
- **Transaction Monitoring**: Monitor all transactions from role addresses
- **Configuration Audits**: Track environment configuration changes
- **Security Reviews**: Quarterly audits of key management practices

### Address Monitoring

```bash
# Monitor all role addresses per environment
STAGING_ADDRESSES={
  "ETSAdmin (ETS_DEPLOYER_KEY)": "0x...",
  "ETSPlatform (ETS_PLATFORM_KEY)": "0x..."
}

PRODUCTION_ADDRESSES={
  "ETSAdmin (ETS_DEPLOYER_KEY)": "0x...",
  "ETSPlatform (ETS_PLATFORM_KEY)": "0x..."
}
```

### Compliance Requirements

- **Data Protection**: Secure handling of private keys per data protection regulations
- **Financial Compliance**: Monitor transactions for regulatory compliance
- **Platform Terms**: Comply with Zora, Privy, and Alchemy terms of service
- **Key Retention**: Secure disposal of rotated keys
- **Audit Trail**: Maintain comprehensive logs for security audits

## Implementation Checklist

### Immediate Actions

- [x] Generate role-separated private keys for each environment
- [ ] Set up secure key storage (HSM for production)
- [x] Implement private key account creation in all services
- [ ] Configure monitoring for all role addresses
- [ ] Document role address mappings per environment
- [ ] Set up API key management across all external services
- [x] Test key-to-account derivation in staging environment

### Service Integration Tasks

- [x] Update ContractsService to use private key accounts
- [ ] Retire `ETS_PROCESSOR_KEY` from operator environments and defund its wallets ([decommission runbook](ETS-CORE-PROCESSOR-DECOMMISSION.md) §3; the repo no longer references the key)
- [x] Update contract deployment scripts for PK model
- [ ] Configure multi-owner coin creation with role addresses
- [x] Test end-to-end integration with new key architecture

### Ongoing Maintenance

- [ ] Quarterly key security reviews
- [ ] Monthly API key rotation for critical services
- [ ] Monitor blockchain transactions from all role addresses
- [ ] Update address monitoring as new services are added
- [ ] Test recovery procedures with staging keys
- [ ] Document any changes to role patterns

## Risk Assessment

### High Risk Scenarios

1. **Production Key Compromise**: Impact limited to single role (not all roles)
   - **Mitigation**: Hardware security modules, limited access, monitoring

2. **ETSClanker Configuration Failure**: Breaks coin creation functionality
   - **Mitigation**: Staging environment testing, Clanker configuration validation

3. **Environment Key Confusion**: Using wrong key in wrong environment
   - **Mitigation**: Clear environment naming, automated environment detection

4. **Channel API Submitter or Channel ETH Depletion**: Sponsored Channel API writes fail; direct wallet tagging is unaffected
   - **Mitigation**: Balance monitoring, automatic funding alerts, backup funding

5. **API Key Compromise**: External service access compromised
   - **Mitigation**: Regular rotation, usage monitoring, least privilege access

### Mitigation Strategies

1. **Environmental Controls**: Automated environment detection, clear key naming, separate infrastructure
2. **Security Controls**: Production key access limited, MFA for key access, regular audits
3. **Operational Controls**: Staging testing before production, automated monitoring, incident response
4. **Recovery Controls**: Tested backup procedures, emergency contacts, rollback capabilities

---

**Last Updated**: November 24, 2026
**Document Owner**: ETS Development Team
**Review Cycle**: Quarterly or after major platform changes
