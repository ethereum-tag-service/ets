import {
  ChannelApiPolicyPluginABI,
  ETSAccessControlsABI,
  ETSChannelABI,
  ETSChannelFactoryABI,
} from "@ethereum-tag-service/contracts/abis";
import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import { type Address, formatEther, isAddress, parseEther, parseEventLogs, parseUnits } from "viem";
import {
  ChannelProfileReadError,
  assertChannelProfileWithinLimits,
  assertChannelSupportsProfile,
  fundingModeCode,
  normalizeForJson,
  parseBooleanArgument,
  parseFundingMode,
  parsePolicyAttributionMode,
  parseUnixTimestamp,
  policyAttributionModeCode,
  readChannelProfile,
  readPolicyRevision,
  resolveChannelAddress,
  resolveChannelPolicyAddress,
} from "../core/channelApi.js";
import { createReadContext, createWriteContext } from "../core/context.js";
import { isJsonMode, renderResult, stripTerminalControls } from "../output/renderer.js";
import { fetchChannelByAddress, fetchChannels as fetchChannelsFromSubgraph } from "../read-model/channels.js";
import { SubgraphClient } from "../read-model/client.js";

type PolicyActorStatus = "active" | "expired" | "emergency-disabled";

interface PolicyActor {
  address: Address;
  validUntil: bigint;
  status: PolicyActorStatus;
}

interface PolicySnapshot {
  channelName: string;
  channelAddress: Address;
  policyAddress: Address;
  apiEnabled: boolean;
  policyRevision: bigint;
  fundingModes: {
    direct: true;
    router: boolean;
    sponsored: boolean;
  };
  attributionModes: {
    asserted: boolean;
    delegated: boolean;
    self: boolean;
    "implicit-self": true;
  };
  signers: PolicyActor[];
  routerSubmitters: PolicyActor[];
  riskCaps: {
    maxFeePerRequestWei: bigint;
    spendCapPerWindowWei: bigint;
    windowSec: bigint;
    spentInCurrentWindow: bigint;
  };
  requestSizeLimits: {
    maxRecordsPerRequest: bigint;
    maxTagsPerRecord: bigint;
    maxTagsPerRequest: bigint;
  };
}

function actorStatus(validUntil: bigint, active: boolean, now: bigint): PolicyActorStatus {
  if (active) return "active";
  if (validUntil >= now) return "emergency-disabled";
  return "expired";
}

function formatValidUntil(validUntil: bigint): string {
  const maxSafeSeconds = BigInt(Math.floor(Number.MAX_SAFE_INTEGER / 1000));
  if (validUntil < 0n || validUntil > maxSafeSeconds) {
    return `${validUntil} (outside JavaScript Date range)`;
  }

  const date = new Date(Number(validUntil) * 1000);
  if (Number.isNaN(date.getTime())) return `${validUntil}`;

  const utc = date.toISOString().replace("T", " ").replace(".000Z", " UTC");
  return `${validUntil} (${utc})`;
}

function parseChannelFundAmount(amount: string): bigint {
  const match = amount
    .trim()
    .toLowerCase()
    .match(/^([0-9]+(?:\.[0-9]+)?)(wei|gwei|eth|ether)?$/);
  if (!match) {
    throw new Error(`Invalid amount "${amount}". Use wei or a unit suffix, for example 0.01ether or 100000gwei.`);
  }

  const [, value, unit = "wei"] = match;
  let amountWei: bigint;
  try {
    if (unit === "eth" || unit === "ether") {
      amountWei = parseEther(value);
    } else if (unit === "gwei") {
      amountWei = parseUnits(value, 9);
    } else {
      if (value.includes(".")) throw new Error("wei amounts must be whole numbers");
      amountWei = BigInt(value);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Invalid amount "${amount}": ${message}`);
  }

  if (amountWei <= 0n) throw new Error(`Invalid amount "${amount}": amount must be greater than zero`);
  return amountWei;
}

async function resolveChannelNameOrAddress(
  ctx: Awaited<ReturnType<typeof createReadContext>>,
  nameOrAddress: string,
): Promise<Address> {
  if (!isAddress(nameOrAddress)) return resolveChannelAddress(ctx, nameOrAddress);

  const registered = (await ctx.publicClient.readContract({
    address: ctx.contracts.accessControls,
    abi: ETSAccessControlsABI,
    functionName: "isChannelByAddress",
    args: [nameOrAddress],
  })) as boolean;

  if (!registered) throw new Error(`Channel "${nameOrAddress}" not found`);
  return nameOrAddress;
}

function channelProfileErrorCode(
  error: unknown,
):
  | "CHANNEL_NOT_FOUND"
  | "NOT_CHANNEL_OWNER"
  | "PROFILE_TOO_LONG"
  | "PROFILE_NOT_SUPPORTED"
  | "PROFILE_READ_FAILED"
  | "UNKNOWN_ERROR" {
  if (error instanceof ChannelProfileReadError) return "PROFILE_READ_FAILED";
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("not found")) return "CHANNEL_NOT_FOUND";
  if (message.includes("Only the channel owner")) return "NOT_CHANNEL_OWNER";
  if (
    message.includes("The maximum is") ||
    message.includes("ChannelUrlTooLong") ||
    message.includes("ChannelDescriptionTooLong")
  ) {
    return "PROFILE_TOO_LONG";
  }
  if (message.includes("does not support a channel profile")) return "PROFILE_NOT_SUPPORTED";
  return "UNKNOWN_ERROR";
}

function channelFundErrorCode(error: unknown): "CHANNEL_NOT_FOUND" | "INSUFFICIENT_FUNDS" | "UNKNOWN_ERROR" {
  const message = error instanceof Error ? error.message : String(error);
  const lower = message.toLowerCase();
  if (lower.includes("not found")) return "CHANNEL_NOT_FOUND";
  if (lower.includes("insufficient") && lower.includes("fund")) return "INSUFFICIENT_FUNDS";
  return "UNKNOWN_ERROR";
}

async function collectPolicyActors(
  ctx: Awaited<ReturnType<typeof createReadContext>>,
  policyAddress: Address,
  channelAddress: Address,
) {
  const logs = await ctx.publicClient.getLogs({
    address: policyAddress,
    fromBlock: ctx.deploymentBlock,
    toBlock: "latest",
  });
  const parsed = parseEventLogs({
    abi: ChannelApiPolicyPluginABI,
    logs,
    strict: false,
  }) as Array<{ eventName?: string; args?: Record<string, unknown> }>;
  const signerCandidates = new Set<Address>();
  const routerCandidates = new Set<Address>();

  for (const log of parsed) {
    if (!log.eventName || !log.args) continue;
    const loggedChannel = log.args.channel as Address | undefined;
    if (!loggedChannel || loggedChannel.toLowerCase() !== channelAddress.toLowerCase()) continue;

    if (log.eventName === "SignerAdded" || log.eventName === "SignerRemoved") {
      signerCandidates.add(log.args.signer as Address);
    }

    if (
      log.eventName === "RouterSubmitterAdded" ||
      log.eventName === "RouterSubmitterRemoved" ||
      log.eventName === "RouterSubmitterDisabledByEmergency"
    ) {
      routerCandidates.add(log.args.submitter as Address);
    }
  }

  const now = BigInt(Math.floor(Date.now() / 1000));
  const [signers, routerSubmitters] = await Promise.all([
    Promise.all(
      [...signerCandidates].map(async (address) => {
        const validUntil = (await ctx.publicClient.readContract({
          address: policyAddress,
          abi: ChannelApiPolicyPluginABI,
          functionName: "signerValidUntil",
          args: [channelAddress, address],
        })) as bigint;
        if (validUntil === 0n) return null;

        const active = (await ctx.publicClient.readContract({
          address: policyAddress,
          abi: ChannelApiPolicyPluginABI,
          functionName: "isAuthorizedSigner",
          args: [channelAddress, address],
        })) as boolean;

        return {
          address,
          validUntil,
          status: active ? "active" : "expired",
        } as PolicyActor;
      }),
    ),
    Promise.all(
      [...routerCandidates].map(async (address) => {
        const validUntil = (await ctx.publicClient.readContract({
          address: policyAddress,
          abi: ChannelApiPolicyPluginABI,
          functionName: "routerSubmitterValidUntil",
          args: [channelAddress, address],
        })) as bigint;
        if (validUntil === 0n) return null;

        const active = (await ctx.publicClient.readContract({
          address: policyAddress,
          abi: ChannelApiPolicyPluginABI,
          functionName: "isRouterSubmitter",
          args: [channelAddress, address],
        })) as boolean;

        return {
          address,
          validUntil,
          status: actorStatus(validUntil, active, now),
        } as PolicyActor;
      }),
    ),
  ]);

  return {
    signers: signers.filter((entry): entry is PolicyActor => entry !== null),
    routerSubmitters: routerSubmitters.filter((entry): entry is PolicyActor => entry !== null),
  };
}

async function readPolicySnapshot(
  channelName: string,
  options: { network: string; debug: boolean },
): Promise<PolicySnapshot> {
  const ctx = await createReadContext(options.network, options.debug);
  const channelAddress = await resolveChannelAddress(ctx, channelName);
  const policyAddress = await resolveChannelPolicyAddress(ctx, channelAddress);
  const [
    apiEnabled,
    policyRevision,
    routerEnabled,
    sponsoredEnabled,
    assertedEnabled,
    delegatedEnabled,
    selfEnabled,
    maxFeePerRequestWei,
    spendCap,
    spentInCurrentWindow,
    maxRecordsPerRequest,
    maxTagsPerRecord,
    maxTagsPerRequest,
    actors,
  ] = await Promise.all([
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "apiEnabled",
      args: [channelAddress],
    }) as Promise<boolean>,
    readPolicyRevision(ctx, channelAddress, policyAddress),
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "isFundingModeEnabled",
      args: [channelAddress, 1],
    }) as Promise<boolean>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "isFundingModeEnabled",
      args: [channelAddress, 2],
    }) as Promise<boolean>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "isAttributionModeAccepted",
      args: [channelAddress, 0],
    }) as Promise<boolean>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "isAttributionModeAccepted",
      args: [channelAddress, 1],
    }) as Promise<boolean>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "isAttributionModeAccepted",
      args: [channelAddress, 2],
    }) as Promise<boolean>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "maxFeePerRequestWei",
      args: [channelAddress],
    }) as Promise<bigint>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "spendCapPerWindowWei",
      args: [channelAddress],
    }) as Promise<[bigint, bigint]>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "spentInCurrentWindow",
      args: [channelAddress],
    }) as Promise<bigint>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "maxRecordsPerRequest",
      args: [channelAddress],
    }) as Promise<bigint>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "maxTagsPerRecord",
      args: [channelAddress],
    }) as Promise<bigint>,
    ctx.publicClient.readContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName: "maxTagsPerRequest",
      args: [channelAddress],
    }) as Promise<bigint>,
    collectPolicyActors(ctx, policyAddress, channelAddress),
  ]);

  return {
    channelName,
    channelAddress,
    policyAddress,
    apiEnabled,
    policyRevision,
    fundingModes: {
      direct: true,
      router: routerEnabled,
      sponsored: sponsoredEnabled,
    },
    attributionModes: {
      asserted: assertedEnabled,
      delegated: delegatedEnabled,
      self: selfEnabled,
      "implicit-self": true,
    },
    signers: actors.signers,
    routerSubmitters: actors.routerSubmitters,
    riskCaps: {
      maxFeePerRequestWei,
      spendCapPerWindowWei: spendCap[0],
      windowSec: spendCap[1],
      spentInCurrentWindow,
    },
    requestSizeLimits: {
      maxRecordsPerRequest,
      maxTagsPerRecord,
      maxTagsPerRequest,
    },
  };
}

function printActorList(title: string, actors: PolicyActor[]) {
  console.log(chalk.cyan(`\n${title}:`));
  if (actors.length === 0) {
    console.log(chalk.gray("   none"));
    return;
  }

  for (const actor of actors) {
    console.log(chalk.white(`   ${actor.address}`));
    console.log(chalk.gray(`     validUntil: ${formatValidUntil(actor.validUntil)}`));
    console.log(chalk.gray(`     status: ${actor.status}`));
  }
}

async function executePolicyWrite({
  channelName,
  label,
  options,
  functionName,
  extraArgs,
}: {
  channelName: string;
  label: string;
  options: { network: string; debug: boolean };
  functionName:
    | "setApiEnabled"
    | "setFundingMode"
    | "setAttributionMode"
    | "addSigner"
    | "removeSigner"
    | "addRouterSubmitter"
    | "removeRouterSubmitter"
    | "disableRouterSubmitterEmergency";
  extraArgs: unknown[];
}) {
  const command = `channel.policy.${functionName}`;
  const spinner = isJsonMode() ? null : ora(`${label}...`).start();

  try {
    const ctx = await createWriteContext(options.network, options.debug);
    const channelAddress = await resolveChannelAddress(ctx, channelName);
    const policyAddress = await resolveChannelPolicyAddress(ctx, channelAddress);
    const hash = await ctx.walletClient.writeContract({
      address: policyAddress,
      abi: ChannelApiPolicyPluginABI,
      functionName,
      args: [channelAddress, ...extraArgs],
    });

    if (spinner) spinner.text = "Waiting for confirmation...";
    const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

    if (receipt.status !== "success") {
      if (isJsonMode()) {
        renderResult({
          ok: false,
          command,
          error: { code: "TRANSACTION_REVERTED", message: `Transaction reverted (tx: ${hash})` },
        });
      } else {
        spinner?.fail("Transaction failed");
      }
      process.exit(1);
    }

    if (isJsonMode()) {
      renderResult({
        ok: true,
        command,
        data: { channel: channelName, transactionHash: hash, blockNumber: receipt.blockNumber.toString() },
      });
    } else {
      spinner?.succeed(label);
      console.log(chalk.green(`\n✅ ${label}`));
      console.log(chalk.gray(`   Transaction: ${hash}`));
    }
  } catch (error: any) {
    if (isJsonMode()) {
      renderResult({
        ok: false,
        command,
        error: { code: "POLICY_WRITE_FAILED", message: error.message ?? String(error) },
      });
    } else {
      spinner?.fail(`Failed to ${label.toLowerCase()}`);
      console.error(chalk.red(`❌ Error: ${error.message}`));
    }
    process.exit(1);
  }
}

function setupPolicyCommands(channel: Command) {
  const policy = channel.command("policy").description("Inspect or manage Channel API policy");
  policy.action(() => {
    policy.outputHelp();
  });

  policy
    .command("info")
    .description("Inspect the current Channel API policy state")
    .argument("<name>", "Channel name")
    .addHelpText(
      "after",
      `
Examples:
  $ ets channel policy info ETSChannel
  $ ets channel policy info MyChannel --output json`,
    )
    .action(async (channelName: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Loading channel policy...").start();

      try {
        const snapshot = await readPolicySnapshot(channelName, options);

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "channel.policy.info",
            data: normalizeForJson(snapshot) as unknown as Record<string, unknown>,
          });
          return;
        }

        spinner?.succeed("Channel policy loaded");
        console.log(chalk.cyan(`\n🛡️  Channel Policy: ${snapshot.channelName}`));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`   Channel: ${snapshot.channelAddress}`));
        console.log(chalk.white(`   Policy: ${snapshot.policyAddress}`));
        console.log(chalk.white(`   API Enabled: ${snapshot.apiEnabled}`));
        console.log(chalk.white(`   Policy Revision: ${snapshot.policyRevision}`));
        console.log(chalk.cyan("\nFunding Modes:"));
        console.log(chalk.white(`   direct: ${snapshot.fundingModes.direct} (fixed protocol path)`));
        console.log(chalk.white(`   router: ${snapshot.fundingModes.router}`));
        console.log(chalk.white(`   sponsored: ${snapshot.fundingModes.sponsored}`));
        console.log(chalk.cyan("\nAttribution Modes:"));
        console.log(chalk.white(`   asserted: ${snapshot.attributionModes.asserted}`));
        console.log(chalk.white(`   delegated: ${snapshot.attributionModes.delegated}`));
        console.log(chalk.white(`   self: ${snapshot.attributionModes.self}`));
        console.log(
          chalk.white(`   implicit-self: ${snapshot.attributionModes["implicit-self"]} (protocol carve-out)`),
        );
        console.log(chalk.cyan("\nRisk Caps:"));
        console.log(chalk.white(`   maxFeePerRequestWei: ${snapshot.riskCaps.maxFeePerRequestWei}`));
        console.log(chalk.white(`   spendCapPerWindowWei: ${snapshot.riskCaps.spendCapPerWindowWei}`));
        console.log(chalk.white(`   windowSec: ${snapshot.riskCaps.windowSec}`));
        console.log(chalk.white(`   spentInCurrentWindow: ${snapshot.riskCaps.spentInCurrentWindow}`));
        console.log(chalk.cyan("\nRequest Size Limits:"));
        console.log(chalk.white(`   maxRecordsPerRequest: ${snapshot.requestSizeLimits.maxRecordsPerRequest}`));
        console.log(chalk.white(`   maxTagsPerRecord: ${snapshot.requestSizeLimits.maxTagsPerRecord}`));
        console.log(chalk.white(`   maxTagsPerRequest: ${snapshot.requestSizeLimits.maxTagsPerRequest}`));
        printActorList("Authorized Signers", snapshot.signers);
        printActorList("Router Submitters", snapshot.routerSubmitters);
        console.log(chalk.cyan("\nBroadcast restrictions:"));
        console.log(chalk.gray("   Router mode: only Router Submitters listed above may broadcast."));
        console.log(
          chalk.gray(
            "   Sponsored mode: any address may broadcast a request that carries a valid signature from one of the Authorized Signers listed above.",
          ),
        );
      } catch (error: any) {
        spinner?.fail("Failed to load channel policy");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  policy
    .command("set-api-enabled")
    .description("Enable or disable Channel API writes for a channel")
    .argument("<name>", "Channel name")
    .argument("<enabled>", "true or false")
    .action(async (channelName: string, enabled: string, _options, command) => {
      await executePolicyWrite({
        channelName,
        label: `Set API enabled = ${enabled}`,
        options: command.optsWithGlobals(),
        functionName: "setApiEnabled",
        extraArgs: [parseBooleanArgument(enabled)],
      });
    });

  policy
    .command("set-funding-mode")
    .description("Enable or disable router or sponsored funding mode")
    .argument("<name>", "Channel name")
    .argument("<mode>", "router or sponsored")
    .argument("<enabled>", "true or false")
    .action(async (channelName: string, mode: string, enabled: string, _options, command) => {
      await executePolicyWrite({
        channelName,
        label: `Set funding mode ${mode} = ${enabled}`,
        options: command.optsWithGlobals(),
        functionName: "setFundingMode",
        extraArgs: [fundingModeCode(parseFundingMode(mode)), parseBooleanArgument(enabled)],
      });
    });

  policy
    .command("set-attribution-mode")
    .description("Enable or disable asserted, delegated, or self attribution")
    .argument("<name>", "Channel name")
    .argument("<mode>", "asserted, delegated, or self")
    .argument("<enabled>", "true or false")
    .action(async (channelName: string, mode: string, enabled: string, _options, command) => {
      await executePolicyWrite({
        channelName,
        label: `Set attribution mode ${mode} = ${enabled}`,
        options: command.optsWithGlobals(),
        functionName: "setAttributionMode",
        extraArgs: [policyAttributionModeCode(parsePolicyAttributionMode(mode)), parseBooleanArgument(enabled)],
      });
    });

  policy
    .command("add-signer")
    .description("Authorize a signer for asserted or delegated writes")
    .argument("<name>", "Channel name")
    .argument("<signer>", "Signer address")
    .requiredOption("--valid-until <unix>", "Signer expiry as a unix timestamp")
    .action(async (channelName: string, signer: Address, _options, command) => {
      const options = command.optsWithGlobals();
      await executePolicyWrite({
        channelName,
        label: `Added signer ${signer}`,
        options,
        functionName: "addSigner",
        extraArgs: [signer, parseUnixTimestamp(options.validUntil, "validUntil")],
      });
    });

  policy
    .command("remove-signer")
    .description("Remove an authorized signer")
    .argument("<name>", "Channel name")
    .argument("<signer>", "Signer address")
    .action(async (channelName: string, signer: Address, _options, command) => {
      await executePolicyWrite({
        channelName,
        label: `Removed signer ${signer}`,
        options: command.optsWithGlobals(),
        functionName: "removeSigner",
        extraArgs: [signer],
      });
    });

  policy
    .command("add-router-submitter")
    .description("Authorize a router submitter")
    .argument("<name>", "Channel name")
    .argument("<submitter>", "Router submitter address")
    .requiredOption("--valid-until <unix>", "Submitter expiry as a unix timestamp")
    .action(async (channelName: string, submitter: Address, _options, command) => {
      const options = command.optsWithGlobals();
      await executePolicyWrite({
        channelName,
        label: `Added router submitter ${submitter}`,
        options,
        functionName: "addRouterSubmitter",
        extraArgs: [submitter, parseUnixTimestamp(options.validUntil, "validUntil")],
      });
    });

  policy
    .command("remove-router-submitter")
    .description("Remove a router submitter")
    .argument("<name>", "Channel name")
    .argument("<submitter>", "Router submitter address")
    .action(async (channelName: string, submitter: Address, _options, command) => {
      await executePolicyWrite({
        channelName,
        label: `Removed router submitter ${submitter}`,
        options: command.optsWithGlobals(),
        functionName: "removeRouterSubmitter",
        extraArgs: [submitter],
      });
    });

  policy
    .command("disable-router-submitter")
    .description("Emergency-disable a router submitter without deleting its record")
    .argument("<name>", "Channel name")
    .argument("<submitter>", "Router submitter address")
    .action(async (channelName: string, submitter: Address, _options, command) => {
      await executePolicyWrite({
        channelName,
        label: `Emergency-disabled router submitter ${submitter}`,
        options: command.optsWithGlobals(),
        functionName: "disableRouterSubmitterEmergency",
        extraArgs: [submitter],
      });
    });
}

export function setupChannelCommands(program: Command) {
  const channel = program.command("channel").description("Manage ETS channels");
  channel.action(() => {
    channel.outputHelp();
  });

  channel
    .command("add")
    .description("Add a new channel")
    .argument("<name>", "Channel name")
    .action(async (name: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Adding channel...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const hash = await ctx.walletClient.writeContract({
          address: ctx.contracts.channelFactory,
          abi: ETSChannelFactoryABI,
          functionName: "addChannel",
          args: [name],
        });

        if (spinner) {
          spinner.text = "Waiting for confirmation...";
        }
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });

        if (receipt.status !== "success") {
          if (isJsonMode()) {
            renderResult({
              ok: false,
              command: "channel.add",
              error: { code: "TRANSACTION_FAILED", message: "Transaction reverted" },
            });
          } else {
            spinner?.fail("Transaction failed");
          }
          process.exit(1);
        }

        const channelAddress = await resolveChannelAddress(ctx, name);

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "channel.add",
            data: {
              name,
              address: channelAddress,
              transactionHash: hash,
              blockNumber: Number(receipt.blockNumber),
            },
          });
          return;
        }

        spinner?.succeed(`Channel "${name}" added successfully!`);
        console.log(chalk.green(`\n✅ Channel created at: ${channelAddress}`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
        console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
      } catch (error: any) {
        const code = error.message?.includes("ChannelNameExists")
          ? "CHANNEL_EXISTS"
          : error.message?.includes("SenderAlreadyOwnsChannel")
            ? "CHANNEL_ALREADY_OWNED"
            : "UNKNOWN_ERROR";

        if (isJsonMode()) {
          renderResult({ ok: false, command: "channel.add", error: { code, message: error.message } });
        } else {
          spinner?.fail("Failed to add channel");
          console.error(chalk.red(`❌ Error: ${error.message}`));
        }
        process.exit(1);
      }
    });

  channel
    .command("list")
    .description("List all channels")
    .option("--no-fallback", "fail-fast on subgraph error instead of falling back to RPC log scan")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Loading channels...").start();
      // Commander's --no-fallback maps to options.fallback === false (defaults to true).
      const fallbackEnabled = options.fallback !== false;

      try {
        const ctx = await createReadContext(options.network, options.debug);

        if (ctx.subgraphUrl) {
          try {
            const client = new SubgraphClient(ctx.subgraphUrl);
            const channels = await fetchChannelsFromSubgraph(client);

            if (isJsonMode()) {
              renderResult({ ok: true, command: "channel.list", data: channels });
              return;
            }

            spinner?.succeed("Channels loaded (via subgraph)");
            if (channels.length === 0) {
              console.log(chalk.yellow("\nNo channels found"));
              return;
            }

            console.log(chalk.cyan(`\n📦 Channels (${channels.length} total)`));
            console.log(chalk.gray("─".repeat(60)));
            for (const currentChannel of channels) {
              const createdDate = new Date(Number(currentChannel.firstSeen) * 1000).toLocaleDateString();
              const status = currentChannel.pausedByOwner
                ? chalk.yellow("Paused")
                : currentChannel.lockedByProtocol
                  ? chalk.red("Locked")
                  : chalk.green("Active");

              // The name is whatever the channel's creator registered onchain.
              console.log(chalk.white(`\n  ${stripTerminalControls(currentChannel.name)}`));
              console.log(chalk.gray(`    Address: ${currentChannel.address}`));
              console.log(chalk.gray(`    Owner: ${currentChannel.owner}`));
              console.log(chalk.gray(`    Created: ${createdDate}`));
              console.log(
                chalk.gray(
                  `    Tags: ${currentChannel.tagsPublished}  Records: ${currentChannel.taggingRecordsPublished}`,
                ),
              );
              console.log(chalk.gray(`    Status: ${status}`));
            }
            return;
          } catch (error: any) {
            const reason = error?.message ?? String(error);
            if (!fallbackEnabled) {
              spinner?.fail("Subgraph unavailable; --no-fallback set");
              if (isJsonMode()) {
                renderResult({
                  ok: false,
                  command: "channel.list",
                  error: { code: "SUBGRAPH_UNAVAILABLE", message: reason },
                });
              } else {
                console.error(chalk.red(`❌ Subgraph unavailable: ${reason}`));
              }
              process.exit(1);
            }

            if (!isJsonMode()) {
              // Always surface the fallback to operators — otherwise two callers see different
              // output and have no signal explaining why.
              spinner?.warn("Subgraph unavailable; falling back to RPC log scan");
              console.warn(
                chalk.yellow(
                  `⚠️  subgraph unavailable: ${reason}; falling back to RPC log scan — output may differ. Pass --no-fallback to fail-fast.`,
                ),
              );
            }
          }
        }

        const events = await ctx.publicClient.getLogs({
          address: ctx.contracts.channelFactory,
          fromBlock: ctx.deploymentBlock,
          toBlock: "latest",
        });

        spinner?.succeed("Channels loaded (via RPC)");
        console.log(chalk.cyan(`\n📦 Channel-related logs: ${events.length}`));
        console.log(
          chalk.gray("   RPC fallback is available, but subgraph-backed listing is preferred for stable metadata."),
        );
      } catch (error: any) {
        if (isJsonMode()) {
          renderResult({
            ok: false,
            command: "channel.list",
            error: { code: "UNKNOWN_ERROR", message: error.message },
          });
        } else {
          spinner?.fail("Failed to list channels");
          console.error(chalk.red(`❌ Error: ${error.message}`));
        }
        process.exit(1);
      }
    });

  channel
    .command("info")
    .description("Get information about a channel")
    .argument("<name>", "Channel name")
    .action(async (name: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Loading channel info...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, name);
        const [owner, isPaused] = await Promise.all([
          ctx.publicClient.readContract({
            address: channelAddress,
            abi: ETSChannelABI,
            functionName: "owner",
          }) as Promise<Address>,
          ctx.publicClient.readContract({
            address: channelAddress,
            abi: ETSChannelABI,
            functionName: "paused",
          }) as Promise<boolean>,
        ]);
        const profile = await readChannelProfile(ctx, channelAddress);

        let stats: { tagsPublished?: number; taggingRecordsPublished?: number; firstSeen?: string } = {};
        const warnings: Array<{ code: string; message: string }> = [];
        if (!profile) {
          warnings.push({
            code: "PROFILE_UNAVAILABLE",
            message: `Channel ${name} runs logic without a URL or description (before ETSChannel v0.1.0).`,
          });
        }
        if (ctx.subgraphUrl) {
          try {
            const client = new SubgraphClient(ctx.subgraphUrl);
            const match = await fetchChannelByAddress(client, channelAddress);
            if (match) {
              stats = {
                tagsPublished: match.tagsPublished,
                taggingRecordsPublished: match.taggingRecordsPublished,
                firstSeen: match.firstSeen,
              };
            }
          } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            warnings.push({
              code: "SUBGRAPH_UNAVAILABLE",
              message: `Subgraph stats unavailable for channel ${name}: ${message}`,
            });
            if (!isJsonMode()) {
              spinner?.warn(
                `Subgraph stats unavailable for channel ${name}: ${message} — channel info shown without activity counters.`,
              );
            }
          }
        }

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "channel.info",
            data: {
              name,
              address: channelAddress,
              owner,
              paused: !!isPaused,
              ...(profile ? { url: profile.url, description: profile.description } : {}),
              ...stats,
              ...(warnings.length > 0 ? { warnings } : {}),
            },
          });
          return;
        }

        // Human output: the URL and description are whatever the channel owner
        // stored onchain, so control characters are removed before printing.
        // JSON output above carries them unchanged.
        const printableName = stripTerminalControls(name);
        spinner?.succeed("Channel info loaded");
        console.log(chalk.cyan(`\n📋 Channel: ${printableName}`));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`   Address: ${channelAddress}`));
        console.log(chalk.white(`   Owner: ${owner}`));
        console.log(chalk.white(`   Status: ${isPaused ? chalk.yellow("Paused") : chalk.green("Active")}`));
        if (profile) {
          const printableUrl = stripTerminalControls(profile.url);
          const printableDescription = stripTerminalControls(profile.description);
          console.log(chalk.white(`   URL: ${printableUrl || chalk.gray("not set")}`));
          console.log(chalk.white(`   Description: ${printableDescription || chalk.gray("not set")}`));
        } else {
          console.log(chalk.gray("   URL and description: not available (channel logic before ETSChannel v0.1.0)"));
        }
        if (stats.firstSeen) {
          console.log(chalk.white(`   Created: ${new Date(Number(stats.firstSeen) * 1000).toLocaleDateString()}`));
        }
        if (stats.tagsPublished !== undefined) {
          console.log(chalk.cyan("\n📊 Activity:"));
          console.log(chalk.white(`   Tags created: ${stats.tagsPublished}`));
          console.log(chalk.white(`   Tagging records: ${stats.taggingRecordsPublished}`));
        }
        console.log(chalk.cyan("\n💡 Management:"));
        console.log(chalk.gray(`   Policy:  ets channel policy info ${printableName}`));
        console.log(
          chalk.gray(`   Profile: ets channel set-profile ${printableName} --url <url> --description <text>`),
        );
        console.log(chalk.gray(`   Pause:   ets channel pause ${printableName}`));
        console.log(chalk.gray(`   Unpause: ets channel unpause ${printableName}`));
      } catch (error: any) {
        if (isJsonMode()) {
          renderResult({
            ok: false,
            command: "channel.info",
            error: {
              // A failed profile read is an RPC failure, not a missing channel.
              code: error instanceof ChannelProfileReadError ? "PROFILE_READ_FAILED" : "CHANNEL_NOT_FOUND",
              message: error.message,
            },
          });
        } else {
          spinner?.fail("Failed to get channel info");
          console.error(chalk.red(`❌ Error: ${error.message}`));
        }
        process.exit(1);
      }
    });

  channel
    .command("set-profile")
    .description("Set the URL and description of a channel (channel owner only)")
    .argument("<name>", "Channel name")
    .requiredOption("--url <url>", 'Channel URL, at most 200 bytes. "" clears it')
    .requiredOption("--description <text>", 'Channel description, at most 160 bytes. "" clears it')
    .addHelpText(
      "after",
      `
Both values are set together in one transaction.

Examples:
  $ ets channel set-profile MyChannel --url https://example.com --description "Bookmarks from the reading group"
  $ ets channel set-profile MyChannel --url https://example.com --description ""`,
    )
    .action(async (name: string, _options, command) => {
      const options = command.optsWithGlobals();
      const url: string = options.url;
      const description: string = options.description;
      const spinner = isJsonMode() ? null : ora("Setting channel profile...").start();

      try {
        assertChannelProfileWithinLimits(url, description);
        const ctx = await createWriteContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, name);

        // Before sending: a channel on logic older than ETSChannel v0.1.0 would
        // accept the transaction in its payable fallback and store nothing.
        await assertChannelSupportsProfile(ctx, channelAddress, name);

        // The contract reverts without a reason for a caller that is not the owner.
        const owner = (await ctx.publicClient.readContract({
          address: channelAddress,
          abi: ETSChannelABI,
          functionName: "owner",
        })) as Address;
        if (owner.toLowerCase() !== ctx.account.toLowerCase()) {
          throw new Error(`Only the channel owner can set the profile. Channel "${name}" is owned by ${owner}.`);
        }

        const hash = await ctx.walletClient.writeContract({
          address: channelAddress,
          abi: ETSChannelABI,
          functionName: "setChannelProfile",
          args: [url, description],
        });

        if (spinner) spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") {
          if (isJsonMode()) {
            renderResult({
              ok: false,
              command: "channel.set-profile",
              error: { code: "TRANSACTION_FAILED", message: "Transaction reverted" },
            });
          } else {
            spinner?.fail("Transaction failed");
          }
          process.exit(1);
        }

        // Second check, after sending: the event is the proof that the profile
        // was set. It is missing if the beacon moved back to logic without
        // setChannelProfile between the read above and this transaction.
        const profileEvents = parseEventLogs({
          abi: ETSChannelABI,
          eventName: "ChannelProfileSet",
          logs: receipt.logs,
        });
        if (profileEvents.length === 0) {
          throw new Error(`Channel "${name}" does not support a channel profile: its logic predates ETSChannel v0.1.0`);
        }

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "channel.set-profile",
            data: {
              name,
              address: channelAddress,
              url,
              description,
              transactionHash: hash,
              blockNumber: Number(receipt.blockNumber),
            },
          });
          return;
        }

        spinner?.succeed(`Channel "${stripTerminalControls(name)}" profile set`);
        console.log(chalk.white(`   URL: ${stripTerminalControls(url) || chalk.gray("not set")}`));
        console.log(chalk.white(`   Description: ${stripTerminalControls(description) || chalk.gray("not set")}`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
        console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
      } catch (error: any) {
        const code = channelProfileErrorCode(error);
        const message = error.message ?? String(error);
        if (isJsonMode()) {
          renderResult({ ok: false, command: "channel.set-profile", error: { code, message } });
        } else {
          spinner?.fail("Failed to set channel profile");
          console.error(chalk.red(`❌ ${code}: ${message}`));
        }
        process.exit(1);
      }
    });

  channel
    .command("fund")
    .description("Fund a channel with ETH for sponsored-mode writes")
    .argument("<nameOrAddress>", "Channel name or address")
    .argument("<amount>", "Amount to send, for example 0.01ether, 100000gwei, or wei")
    .addHelpText(
      "after",
      `
Examples:
  $ ets channel fund ETSChannel 0.01ether --network anvilFork
  $ ets channel fund 0x1234567890abcdef1234567890abcdef12345678 100000gwei`,
    )
    .action(async (nameOrAddress: string, amount: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = isJsonMode() ? null : ora("Funding channel...").start();

      try {
        const amountWei = parseChannelFundAmount(amount);
        const readCtx = await createReadContext(options.network, options.debug);
        const channelAddress = await resolveChannelNameOrAddress(readCtx, nameOrAddress);
        const ctx = await createWriteContext(options.network, options.debug);
        const hash = await ctx.walletClient.sendTransaction({
          to: channelAddress,
          value: amountWei,
        });

        if (spinner) spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") {
          if (isJsonMode()) {
            renderResult({
              ok: false,
              command: "channel.fund",
              error: { code: "TRANSACTION_FAILED", message: "Transaction reverted" },
            });
          } else {
            spinner?.fail("Transaction failed");
          }
          process.exit(1);
        }

        const newBalanceWei = await ctx.publicClient.getBalance({ address: channelAddress });

        if (isJsonMode()) {
          renderResult({
            ok: true,
            command: "channel.fund",
            data: {
              channel: nameOrAddress,
              address: channelAddress,
              amountWei: amountWei.toString(),
              newBalanceWei: newBalanceWei.toString(),
              transactionHash: hash,
              blockNumber: receipt.blockNumber.toString(),
            },
          });
          return;
        }

        spinner?.succeed(`Channel "${nameOrAddress}" funded`);
        console.log(chalk.green(`\n✅ Channel funded: ${channelAddress}`));
        console.log(chalk.white(`   Amount: ${formatEther(amountWei)} ETH (${amountWei} wei)`));
        console.log(chalk.white(`   New Balance: ${formatEther(newBalanceWei)} ETH (${newBalanceWei} wei)`));
        console.log(chalk.gray(`   Transaction: ${hash}`));
        console.log(chalk.gray(`   Block: ${receipt.blockNumber}`));
      } catch (error: any) {
        const code = channelFundErrorCode(error);
        const message = error.message ?? String(error);
        if (isJsonMode()) {
          renderResult({ ok: false, command: "channel.fund", error: { code, message } });
        } else {
          spinner?.fail("Failed to fund channel");
          console.error(chalk.red(`❌ ${code}: ${message}`));
        }
        process.exit(1);
      }
    });

  channel
    .command("pause")
    .description("Pause a channel")
    .argument("<name>", "Channel name")
    .action(async (name: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Pausing channel...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, name);
        const hash = await ctx.walletClient.writeContract({
          address: channelAddress,
          abi: ETSChannelABI,
          functionName: "pause",
          args: [],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") {
          spinner.fail("Transaction failed");
          process.exit(1);
        }

        spinner.succeed(`Channel "${name}" paused successfully!`);
      } catch (error: any) {
        spinner.fail("Failed to pause channel");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  channel
    .command("unpause")
    .description("Unpause a channel")
    .argument("<name>", "Channel name")
    .action(async (name: string, _options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Unpausing channel...").start();

      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const channelAddress = await resolveChannelAddress(ctx, name);
        const hash = await ctx.walletClient.writeContract({
          address: channelAddress,
          abi: ETSChannelABI,
          functionName: "unpause",
          args: [],
        });

        spinner.text = "Waiting for confirmation...";
        const receipt = await ctx.publicClient.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") {
          spinner.fail("Transaction failed");
          process.exit(1);
        }

        spinner.succeed(`Channel "${name}" unpaused successfully!`);
      } catch (error: any) {
        spinner.fail("Failed to unpause channel");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  setupPolicyCommands(channel);
}
