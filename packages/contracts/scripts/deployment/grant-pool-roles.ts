#!/usr/bin/env tsx

/**
 * Legacy script: pool wallets now require separate key management.
 *
 * This script is intentionally disabled to avoid granting roles with stale
 * mnemonic-derived accounts. Pool wallet management is handled in a later phase.
 */
async function main() {
  console.log("\n⚠️  grant-pool-roles.ts is deprecated and disabled.");
  console.log("Pool wallets need separate key management before role grants.");
  process.exit(1);
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error);
    process.exit(1);
  });
