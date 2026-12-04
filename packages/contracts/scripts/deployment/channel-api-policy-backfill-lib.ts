import fs from "node:fs";
import path from "node:path";
import { type Address, type Hash, getAddress, isAddress, parseAbiItem, zeroAddress } from "viem";

const ZERO_ADDRESS = zeroAddress;
const CHANNEL_ADDED_EVENT = parseAbiItem(
  "event ChannelAdded(address indexed channel, string name, address indexed owner, address indexed creator)",
);

export type BackfillStatus =
  | "blocked-missing-plugin-deployment"
  | "blocked-channel-implementation-outdated"
  | "blocked-not-owner"
  | "ready"
  | "already-installed"
  | "applied"
  | "failed";

export interface BackfillTarget {
  channelAddress: Address;
  channelName?: string;
  roles: string[];
  source: "known" | "audit";
}

export interface BackfillReportEntry extends BackfillTarget {
  actions: string[];
  canApplyWithCurrentSigner: boolean;
  channelOwner?: Address;
  currentPolicy?: Address;
  error?: string;
  installed?: boolean;
  signerAddress?: Address;
  status: BackfillStatus;
  txHashes: Hash[];
}

export interface BackfillDeploymentContext {
  accessControlsAddress: Address;
  deploymentNetwork: string;
  deploymentPath: string;
  parameterPath: string | null;
  policyAddress: Address | null;
  referenceChannelName: string;
}

function formatError(error: unknown): string {
  if (error && typeof error === "object") {
    const maybeError = error as { shortMessage?: string; message?: string };
    return maybeError.shortMessage ?? maybeError.message ?? String(error);
  }
  return String(error);
}

function addUnique(values: string[], value: string) {
  if (!values.includes(value)) values.push(value);
}

function normalizeOptionalAddress(address: string | undefined): Address | undefined {
  if (!address) return undefined;
  if (!isAddress(address)) throw new Error(`Invalid address: ${address}`);
  return getAddress(address);
}

export function loadBackfillDeploymentContext({
  deploymentId,
  deploymentNetwork,
  rootDir,
}: {
  deploymentId?: string;
  deploymentNetwork: string;
  rootDir: string;
}): BackfillDeploymentContext {
  const chainIdMap: Record<string, number> = {
    localhost: 31337,
    hardhat: 31337,
    base: 8453,
    baseSepolia: 84532,
    forkBaseSepolia: 84532,
    forkBase: 8453,
  };
  const forkFolderMap: Record<string, string> = {
    forkBaseSepolia: "fork-baseSepolia",
    forkBase: "fork-base",
  };
  const chainId = chainIdMap[deploymentNetwork] ?? 31337;
  const folderName = deploymentId ? `chain-${chainId}-${deploymentId}` : `chain-${chainId}`;
  const possibleDeploymentPaths = [
    forkFolderMap[deploymentNetwork]
      ? path.join(rootDir, "ignition", "deployments", forkFolderMap[deploymentNetwork], "deployed_addresses.json")
      : null,
    path.join(rootDir, "ignition", "deployments", folderName, "deployed_addresses.json"),
    deploymentId ? path.join(rootDir, "ignition", "deployments", deploymentId, "deployed_addresses.json") : null,
  ].filter(Boolean) as string[];

  const deploymentPath = possibleDeploymentPaths.find((candidate) => fs.existsSync(candidate));
  if (!deploymentPath) {
    throw new Error(`No Ignition deployment found. Checked: ${possibleDeploymentPaths.join(", ")}`);
  }

  const parameterCandidates = [
    path.join(rootDir, "ignition", "parameters", `${deploymentNetwork}.json`),
    deploymentNetwork === "forkBaseSepolia" ? path.join(rootDir, "ignition", "parameters", "baseSepolia.json") : null,
    deploymentNetwork === "forkBase" ? path.join(rootDir, "ignition", "parameters", "base.json") : null,
  ].filter(Boolean) as string[];
  const parameterPath = parameterCandidates.find((candidate) => fs.existsSync(candidate)) ?? null;

  const deployed = JSON.parse(fs.readFileSync(deploymentPath, "utf8")) as Record<string, string>;
  const parameters = parameterPath ? JSON.parse(fs.readFileSync(parameterPath, "utf8")) : {};
  const accessControlsAddress = normalizeOptionalAddress(deployed["ETSAccessControls#ETSAccessControlsProxy"]);
  if (!accessControlsAddress) {
    throw new Error(`Missing ETSAccessControls proxy in ${deploymentPath}`);
  }

  return {
    accessControlsAddress,
    deploymentNetwork,
    deploymentPath,
    parameterPath,
    policyAddress:
      normalizeOptionalAddress(
        deployed["ETSChannelFactory#ChannelApiPolicyPlugin"] ??
          deployed["ChannelApiPolicyPlugin#ChannelApiPolicyPlugin"],
      ) ?? null,
    referenceChannelName: parameters?.ChannelApiPolicySetup?.referenceChannelName ?? "ETSChannel",
  };
}

export async function discoverBackfillTargets({
  accessControls,
  publicClient,
  referenceChannelName,
}: {
  accessControls: any;
  publicClient: any;
  referenceChannelName: string;
}): Promise<BackfillTarget[]> {
  const targets = new Map<string, BackfillTarget>();
  const logs = await publicClient.getLogs({
    address: accessControls.address,
    event: CHANNEL_ADDED_EVENT,
    fromBlock: 0n,
    toBlock: "latest",
  });

  for (const log of logs) {
    const channelAddress = getAddress(log.args.channel as Address);
    const channelName =
      typeof log.args.name === "string"
        ? log.args.name
        : await accessControls.read.getChannelNameFromAddress([channelAddress]);
    const key = channelAddress.toLowerCase();
    const existing = targets.get(key) ?? {
      channelAddress,
      channelName,
      roles: [],
      source: "audit" as const,
    };
    existing.channelAddress = channelAddress;
    existing.channelName = channelName;

    if (channelName === referenceChannelName) {
      addUnique(existing.roles, "ETS Reference Channel");
      existing.source = "known";
    }
    if (channelName === "t4.ag") {
      addUnique(existing.roles, "t4.ag");
      existing.source = "known";
    }
    if (channelName === "t4ag") {
      addUnique(existing.roles, "t4ag");
      existing.source = "known";
    }

    targets.set(key, existing);
  }

  return [...targets.values()].sort((left, right) => {
    const rank = (target: BackfillTarget) => {
      if (target.roles.includes("ETS Reference Channel")) return 0;
      if (target.roles.includes("t4.ag")) return 1;
      if (target.roles.includes("t4ag")) return 2;
      return 3;
    };
    return rank(left) - rank(right) || (left.channelName ?? "").localeCompare(right.channelName ?? "");
  });
}

export async function inspectBackfillTarget({
  policyAddress,
  signerAddress,
  target,
  viem,
}: {
  policyAddress: Address | null;
  signerAddress?: Address;
  target: BackfillTarget;
  viem: any;
}): Promise<BackfillReportEntry> {
  const base: Omit<BackfillReportEntry, "status"> = {
    ...target,
    actions: [],
    canApplyWithCurrentSigner: false,
    signerAddress,
    txHashes: [],
  };

  if (!policyAddress) {
    return {
      ...base,
      status: "blocked-missing-plugin-deployment",
      error: "ChannelApiPolicyPlugin is missing from Ignition deployed_addresses.json.",
    };
  }

  const channel = await viem.getContractAt("ETSChannel", target.channelAddress);
  let currentPolicy: Address;
  try {
    currentPolicy = getAddress(await channel.read.channelApiPolicy());
  } catch (error) {
    return {
      ...base,
      status: "blocked-channel-implementation-outdated",
      error: `channelApiPolicy() is unavailable on ${target.channelAddress}: ${formatError(error)}`,
    };
  }

  const owner = getAddress(await channel.read.getOwner());
  const policy = await viem.getContractAt("ChannelApiPolicyPlugin", policyAddress);
  const installed = await policy.read.isInstalled([target.channelAddress]);
  const actions: string[] = [];
  if (currentPolicy.toLowerCase() !== policyAddress.toLowerCase()) actions.push("set-channel-api-policy");
  if (currentPolicy.toLowerCase() === policyAddress.toLowerCase() && !installed) actions.push("install-policy-state");

  const canApplyWithCurrentSigner =
    actions.length === 0 ||
    actions.every((action) => action === "install-policy-state") ||
    (signerAddress !== undefined && owner.toLowerCase() === signerAddress.toLowerCase());

  if (actions.length === 0) {
    return {
      ...base,
      canApplyWithCurrentSigner: true,
      channelOwner: owner,
      currentPolicy,
      installed,
      status: "already-installed",
    };
  }

  if (!canApplyWithCurrentSigner) {
    return {
      ...base,
      actions,
      canApplyWithCurrentSigner,
      channelOwner: owner,
      currentPolicy,
      error: `Current signer ${signerAddress ?? "N/A"} is not the channel owner required for setChannelApiPolicy().`,
      installed,
      status: "blocked-not-owner",
    };
  }

  return {
    ...base,
    actions,
    canApplyWithCurrentSigner,
    channelOwner: owner,
    currentPolicy,
    installed,
    status: "ready",
  };
}

export async function applyBackfillTarget({
  policyAddress,
  target,
  viem,
  walletClient,
}: {
  policyAddress: Address | null;
  target: BackfillTarget;
  viem: any;
  walletClient?: any;
}): Promise<BackfillReportEntry> {
  const signerAddress = walletClient?.account?.address ? getAddress(walletClient.account.address) : undefined;
  const inspection = await inspectBackfillTarget({ policyAddress, signerAddress, target, viem });
  if (inspection.status !== "ready") return inspection;
  if (!walletClient) {
    return {
      ...inspection,
      error: "No wallet client available for apply mode.",
      status: "failed",
    };
  }

  try {
    const txHashes: Hash[] = [];
    const publicClient = await viem.getPublicClient();
    const channel = await viem.getContractAt("ETSChannel", target.channelAddress);
    if (inspection.actions.includes("set-channel-api-policy")) {
      const txHash = await channel.write.setChannelApiPolicy([policyAddress], { account: walletClient.account });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      txHashes.push(txHash);
    } else if (inspection.actions.includes("install-policy-state")) {
      const policy = await viem.getContractAt("ChannelApiPolicyPlugin", policyAddress);
      const txHash = await policy.write.install([target.channelAddress], { account: walletClient.account });
      await publicClient.waitForTransactionReceipt({ hash: txHash });
      txHashes.push(txHash);
    }

    const postApply = await inspectBackfillTarget({ policyAddress, signerAddress, target, viem });
    return {
      ...postApply,
      status: "applied",
      txHashes,
    };
  } catch (error) {
    return {
      ...inspection,
      error: formatError(error),
      status: "failed",
    };
  }
}

export function formatTargetLabel(target: BackfillTarget): string {
  if (target.roles.length > 0) return target.roles.join(" / ");
  return target.channelName ?? target.channelAddress;
}

export { ZERO_ADDRESS };
