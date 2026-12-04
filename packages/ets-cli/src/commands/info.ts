import chalk from "chalk";
import type { Command } from "commander";
import ora from "ora";
import { http, createPublicClient, formatEther } from "viem";
import { mainnet } from "viem/chains";
import { createReadContext, createWriteContext } from "../core/context.js";

/**
 * Resolve ENS name and avatar for an address.
 * Uses Ethereum mainnet — ENS lives there regardless of which network the CLI targets.
 */
const ensRpcUrl = process.env.RPC_URL_MAINNET || "https://eth.llamarpc.com";
let ensClient: ReturnType<typeof createPublicClient> | null = null;

async function resolveEns(address: `0x${string}`): Promise<{ name: string | null; avatar: string | null }> {
  try {
    if (!ensClient) {
      ensClient = createPublicClient({ chain: mainnet, transport: http(ensRpcUrl) });
    }
    const name = await ensClient.getEnsName({ address });
    return { name, avatar: null };
  } catch {
    return { name: null, avatar: null };
  }
}

/**
 * Resolve Farcaster username for an address via Neynar API.
 * Requires NEYNAR_API_KEY in env. Returns null if unavailable.
 */
async function resolveFarcaster(address: string): Promise<{ username: string | null; displayName: string | null }> {
  const apiKey = process.env.NEYNAR_API_KEY || process.env.NEXT_PUBLIC_NEYNAR_API_KEY;
  if (!apiKey) return { username: null, displayName: null };

  try {
    const url = `https://api.neynar.com/v2/farcaster/user/bulk-by-address?addresses=${address.toLowerCase()}`;
    const res = await fetch(url, { headers: { accept: "application/json", "x-api-key": apiKey } });
    if (!res.ok) return { username: null, displayName: null };

    const data = (await res.json()) as Record<string, Array<{ username: string; display_name: string }>>;
    const users = data[address.toLowerCase()];
    if (!users?.length) return { username: null, displayName: null };

    return { username: users[0].username, displayName: users[0].display_name };
  } catch {
    return { username: null, displayName: null };
  }
}

export function setupInfoCommands(program: Command) {
  program
    .command("info")
    .description("Display ETS deployment information")
    .option("-d, --detailed", "Show detailed information", false)
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      const spinner = ora("Loading deployment info...").start();

      try {
        const ctx = await createReadContext(options.network, options.debug);

        spinner.succeed("Deployment info loaded");

        console.log(chalk.cyan("\n📋 ETS Deployment Information"));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`Network: ${ctx.chainName} (Chain ID: ${ctx.chainId})`));
        console.log(chalk.white(`RPC URL: ${ctx.rpcUrl}`));

        // Show account info if PRIVATE_KEY is available (not required for read-only info)
        if (process.env.PRIVATE_KEY) {
          try {
            const writeCtx = await createWriteContext(options.network, options.debug);
            console.log(chalk.white(`Current Account: ${writeCtx.account}`));
            const balance = await ctx.publicClient.getBalance({ address: writeCtx.account });
            console.log(chalk.white(`Account Balance: ${formatEther(balance)} ETH`));
          } catch {
            console.log(chalk.gray("Account: Could not load wallet"));
          }
        } else {
          console.log(chalk.gray("Account: Not configured (set PRIVATE_KEY for account info)"));
        }

        console.log(chalk.cyan("\n📦 Deployed Contracts:"));
        console.log(chalk.gray("─".repeat(60)));

        const contractEntries = [
          { name: "AccessControls", address: ctx.contracts.accessControls },
          { name: "Token", address: ctx.contracts.token },
          { name: "Target", address: ctx.contracts.target },
          { name: "Core", address: ctx.contracts.core },
          { name: "ChannelFactory", address: ctx.contracts.channelFactory },
        ];

        for (const { name, address } of contractEntries) {
          console.log(
            chalk.white(`  ${name}: ${options.detailed ? address : `${address.slice(0, 10)}...${address.slice(-8)}`}`),
          );

          if (options.detailed) {
            const code = await ctx.publicClient.getBytecode({ address });
            if (code && code !== "0x") {
              console.log(chalk.green(`    ✅ Deployed (${code.length / 2} bytes)`));
            } else {
              console.log(chalk.red("    ❌ Not deployed"));
            }
          }
        }

        if (options.detailed) {
          try {
            const { ETSAccessControlsABI: abi } = await import("@ethereum-tag-service/contracts/abis");

            const platformAddress = await ctx.publicClient.readContract({
              address: ctx.contracts.accessControls,
              abi,
              functionName: "getPlatformAddress",
              args: [],
            });

            console.log(chalk.cyan("\n⚙️  System Configuration:"));
            console.log(chalk.gray("─".repeat(60)));
            console.log(chalk.white(`  Platform Address: ${platformAddress}`));

            const { ETSCoreABI: coreAbi } = await import("@ethereum-tag-service/contracts/abis");

            const taggingFee = await ctx.publicClient.readContract({
              address: ctx.contracts.core,
              abi: coreAbi,
              functionName: "taggingFee",
              args: [],
            });

            const targetDataFee = await ctx.publicClient.readContract({
              address: ctx.contracts.core,
              abi: coreAbi,
              functionName: "targetDataFee",
              args: [],
            });

            console.log(chalk.white(`  Tagging Fee: ${formatEther(taggingFee as bigint)} ETH`));
            console.log(chalk.white(`  Target-Data Fee: ${formatEther(targetDataFee as bigint)} ETH per input`));
            console.log(chalk.white("  Fee Distribution: 100% to Platform Treasury (MVP)"));
          } catch (error) {
            if (ctx.debug) {
              console.error(chalk.gray(`  Could not load system configuration: ${error}`));
            }
          }
        }

        console.log(chalk.cyan("\n💡 Tips:"));
        console.log(chalk.gray("  • Use --detailed flag for more information"));
        console.log(chalk.gray("  • Use 'ets roles check' to see your roles"));
        console.log(chalk.gray("  • Use 'ets channel list' to see channels"));
      } catch (error: any) {
        spinner.fail("Failed to load deployment info");
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });

  program
    .command("account")
    .description("Display current account information")
    .action(async (_options, command) => {
      const options = command.optsWithGlobals();
      try {
        const ctx = await createWriteContext(options.network, options.debug);
        const balance = await ctx.publicClient.getBalance({ address: ctx.account });

        // Resolve identity (ENS + Farcaster) in parallel
        const [ens, fc] = await Promise.all([resolveEns(ctx.account), resolveFarcaster(ctx.account)]);

        console.log(chalk.cyan("\n👤 Account Information"));
        console.log(chalk.gray("─".repeat(60)));
        console.log(chalk.white(`Address:    ${ctx.account}`));
        if (ens.name) console.log(chalk.white(`ENS:        ${ens.name}`));
        if (fc.username)
          console.log(
            chalk.white(`Farcaster:  @${fc.username}`) + (fc.displayName ? chalk.gray(` (${fc.displayName})`) : ""),
          );
        console.log(chalk.white(`Balance:    ${formatEther(balance)} ETH`));
        console.log(chalk.white(`Network:    ${ctx.network}`));

        // Check roles
        try {
          const { ETSAccessControlsABI } = await import("@ethereum-tag-service/contracts/abis");
          const ac = ctx.contracts.accessControls;
          const abi = ETSAccessControlsABI;

          const roles: string[] = [];
          const DEFAULT_ADMIN_ROLE =
            "0x0000000000000000000000000000000000000000000000000000000000000000" as `0x${string}`;

          const isAdmin = await ctx.publicClient.readContract({
            address: ac,
            abi,
            functionName: "hasRole",
            args: [DEFAULT_ADMIN_ROLE, ctx.account],
          });
          if (isAdmin) roles.push("Admin");

          // Check channel ownership
          const isChannelOwner = await ctx.publicClient.readContract({
            address: ac,
            abi,
            functionName: "isChannelByOwner",
            args: [ctx.account],
          });
          if (isChannelOwner) roles.push("Channel Owner");

          if (roles.length > 0) {
            console.log(chalk.cyan("\n🔑 Roles:"));
            for (const role of roles) {
              console.log(chalk.white(`  ${role}`));
            }
          }

          // Show channel section
          console.log(chalk.cyan("\n📦 Channel:"));
          if (isChannelOwner) {
            const channelAddress = await ctx.publicClient.readContract({
              address: ac,
              abi,
              functionName: "getChannelAddressFromOwner",
              args: [ctx.account],
            });
            const channelName = await ctx.publicClient.readContract({
              address: ac,
              abi,
              functionName: "getChannelNameFromAddress",
              args: [channelAddress],
            });

            console.log(chalk.white(`  Name: ${channelName}`));
            console.log(chalk.white(`  Address: ${channelAddress}`));
          } else {
            console.log(chalk.gray("  None — run 'ets channel add <name>' to create one"));
          }
        } catch (roleError: any) {
          console.log(chalk.gray("\n  Could not load roles and channel info"));
          if (options.debug) {
            console.error(chalk.gray(`  Detail: ${roleError.message}`));
          }
        }

        // Subgraph activity summary
        if (ctx.subgraphUrl) {
          try {
            const { SubgraphClient } = await import("../read-model/client.js");
            const client = new SubgraphClient(ctx.subgraphUrl);
            const addr = ctx.account.toLowerCase();

            const data = await client.query<{
              user: { id: string; tagsCreated: number; taggingRecordsCreated: number } | null;
            }>("query Account($id: ID!) { user(id: $id) { id tagsCreated taggingRecordsCreated } }", { id: addr });

            if (data.user) {
              console.log(chalk.cyan("\n📊 Activity:"));
              console.log(chalk.white(`  Tags created: ${data.user.tagsCreated}`));
              console.log(chalk.white(`  Tagging records: ${data.user.taggingRecordsCreated}`));
            }
          } catch {
            console.log(chalk.gray("\n📊 Activity: could not load (subgraph unavailable)"));
          }
        }
      } catch (error: any) {
        console.error(chalk.red(`❌ Error: ${error.message}`));
        process.exit(1);
      }
    });
}
