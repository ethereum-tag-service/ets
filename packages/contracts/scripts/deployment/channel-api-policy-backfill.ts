#!/usr/bin/env tsx
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import hardhat from "hardhat";
import {
  applyBackfillTarget,
  discoverBackfillTargets,
  formatTargetLabel,
  inspectBackfillTarget,
  loadBackfillDeploymentContext,
} from "./channel-api-policy-backfill-lib.js";

async function main() {
  const { values } = parseArgs({
    allowPositionals: false,
    options: {
      apply: { type: "boolean", default: false },
      output: { type: "string" },
    },
  });
  const apply = values.apply;
  const contractsRoot = process.cwd();
  const deploymentNetwork = process.env.HARDHAT_NETWORK ?? hardhat.network.name;
  const deploymentId = process.env.DEPLOYMENT_ID;

  const deployment = loadBackfillDeploymentContext({
    deploymentId,
    deploymentNetwork,
    rootDir: contractsRoot,
  });

  const { viem } = await hardhat.network.connect();
  const publicClient = await viem.getPublicClient();
  const walletClients = await viem.getWalletClients();
  const walletClient = walletClients[0];
  const signerAddress = walletClient?.account?.address;
  const accessControls = await viem.getContractAt("ETSAccessControls", deployment.accessControlsAddress);
  const targets = await discoverBackfillTargets({
    accessControls,
    publicClient,
    referenceChannelName: deployment.referenceChannelName,
  });

  const entries = [];
  for (const target of targets) {
    const result = apply
      ? await applyBackfillTarget({ policyAddress: deployment.policyAddress, target, viem, walletClient })
      : await inspectBackfillTarget({
          policyAddress: deployment.policyAddress,
          signerAddress,
          target,
          viem,
        });
    entries.push(result);
  }

  const report = {
    generatedAt: new Date().toISOString(),
    apply,
    deploymentId: deploymentId ?? null,
    deploymentNetwork,
    deploymentPath: deployment.deploymentPath,
    output: values.output ?? null,
    parameterPath: deployment.parameterPath,
    policyAddress: deployment.policyAddress,
    referenceChannelName: deployment.referenceChannelName,
    runtimeNetwork: hardhat.network.name,
    signerAddress: signerAddress ?? null,
    targets: entries,
  };

  console.log(`\nChannel API policy backfill (${apply ? "apply" : "dry-run"})`);
  console.log(`Deployment: ${deploymentNetwork}${deploymentId ? ` (${deploymentId})` : ""}`);
  console.log(`Reference channel name: ${deployment.referenceChannelName}`);
  console.log(`Policy address: ${deployment.policyAddress ?? "missing from deployment outputs"}`);
  console.log(`Signer: ${signerAddress ?? "none"}`);

  for (const entry of entries) {
    console.log(`- ${formatTargetLabel(entry)} @ ${entry.channelAddress}`);
    console.log(`  status=${entry.status}`);
    if (entry.channelName) console.log(`  name=${entry.channelName}`);
    if (entry.channelOwner) console.log(`  owner=${entry.channelOwner}`);
    if (entry.currentPolicy) console.log(`  currentPolicy=${entry.currentPolicy}`);
    if (entry.installed !== undefined) console.log(`  installed=${entry.installed}`);
    if (entry.actions.length > 0) console.log(`  actions=${entry.actions.join(",")}`);
    if (entry.txHashes.length > 0) console.log(`  txHashes=${entry.txHashes.join(",")}`);
    if (entry.error) console.log(`  error=${entry.error}`);
  }

  if (values.output) {
    const outputPath = path.resolve(contractsRoot, values.output);
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`);
    console.log(`\nWrote machine-readable report to ${outputPath}`);
  }

  console.log(`\n${JSON.stringify(report, null, 2)}`);

  // Per-target failure summary. Status `failed` marks an actual error; `blocked-*`
  // mark targets that couldn't be processed. In `apply` mode any of these mean the
  // script did not fully succeed — propagate that via a non-zero exit code so
  // operators don't silently miss it.
  const failedStatuses = new Set<string>(["failed"]);
  if (apply) {
    for (const status of [
      "blocked-missing-plugin-deployment",
      "blocked-channel-implementation-outdated",
      "blocked-not-owner",
    ]) {
      failedStatuses.add(status);
    }
  }

  const failedTargets = entries.filter((entry) => failedStatuses.has(entry.status));
  if (failedTargets.length > 0) {
    console.error(`\n❌ ${failedTargets.length} backfill target(s) did not complete:`);
    for (const failed of failedTargets) {
      const label = formatTargetLabel(failed);
      console.error(
        `  - ${label} @ ${failed.channelAddress} status=${failed.status}${failed.error ? ` error=${failed.error}` : ""}`,
      );
    }
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
