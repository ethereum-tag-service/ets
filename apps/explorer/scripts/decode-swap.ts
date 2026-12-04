#!/usr/bin/env node

/**
 * Decode Successful Swap Transaction
 * Analyzes calldata from working swap to understand exact encoding
 */

import { type Hex, decodeAbiParameters, decodeFunctionData, parseAbiParameters } from "viem";

// Successful swap transaction calldata
const CALLDATA =
  "0x3593564c000000000000000000000000000000000000000000000000000000000000006000000000000000000000000000000000000000000000000000000000000000a0000000000000000000000000000000000000000000000000000000006840bd8800000000000000000000000000000000000000000000000000000000000000011000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000100000000000000000000000000000000000000000000000000000000000000200000000000000000000000000000000000000000000000000000000000000360000000000000000000000000000000000000000000000000000000000000004000000000000000000000000000000000000000000000000000000000000000800000000000000000000000000000000000000000000000000000000000000003060c0f000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000030000000000000000000000000000000000000000000000000000000000000060000000000000000000000000000000000000000000000000000000000000020000000000000000000000000000000000000000000000000000000000000002600000000000000000000000000000000000000000000000000000000000000180000000000000000000000000000000000000000000000000000000000000002000000000000000000000000040e18f60e9d3cc06c216c37a638dca7b09fca9580000000000000000000000008c6567bf1bb3bce41d515158d2cc2efbea666d780000000000000000000000000000000000000000000000000000000000004e2000000000000000000000000000000000000000000000000000000000000000c8000000000000000000000000d7a343d20e4c8e9725416c5f1cfaaed749d49040000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001bc16d674ec80000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000001200000000000000000000000000000000000000000000000000000000000000020000000000000000000000000c077e4cc02fa01a5b7faca1ace9bbe9f5ac5af9f00000000000000000000000000000000000000000000000000000000000000400000000000000000000000008c6567bf1bb3bce41d515158d2cc2efbea666d780000000000000000000000000000000000000000000000001bc16d674ec80000000000000000000000000000000000000000000000000000000000000000004000000000000000000000000040e18f60e9d3cc06c216c37a638dca7b09fca9580000000000000000000000000000000000000000000000000000000000000000" as Hex;

const UNIVERSAL_ROUTER_ABI = [
  {
    inputs: [
      { name: "commands", type: "bytes" },
      { name: "inputs", type: "bytes[]" },
      { name: "deadline", type: "uint256" },
    ],
    name: "execute",
    outputs: [],
    stateMutability: "payable",
    type: "function",
  },
] as const;

async function main() {
  console.log("🔬 Decoding Successful Swap Transaction\n");

  // Decode the execute() function call
  const decoded = decodeFunctionData({
    abi: UNIVERSAL_ROUTER_ABI,
    data: CALLDATA,
  });

  console.log("Function:", decoded.functionName);
  const [commands, inputs, deadline] = decoded.args;

  console.log("\n📋 Top-level Parameters:");
  console.log(`Commands: ${commands} (length: ${commands.length})`);
  console.log(`Commands hex: ${commands}`);
  console.log(`Number of inputs: ${inputs.length}`);
  console.log(`Deadline: ${deadline} (${new Date(Number(deadline) * 1000).toISOString()})`);

  // Decode command byte
  console.log("\n🎯 Command Breakdown:");
  for (let i = 0; i < commands.length; i++) {
    const commandByte = commands.slice(i * 2, i * 2 + 2);
    console.log(`  Command ${i}: 0x${commandByte} (${Number.parseInt(commandByte, 16)})`);
  }

  // Decode V4_SWAP input (inputs[0])
  console.log("\n🔍 V4_SWAP Input (inputs[0]):");
  const v4Input = inputs[0];
  console.log(`Length: ${v4Input.length} bytes`);
  console.log(`First 200 chars: ${v4Input.slice(0, 200)}...`);

  // Decode the actions and params from V4_SWAP input
  try {
    const [actions, params] = decodeAbiParameters(parseAbiParameters("bytes, bytes[]"), v4Input);

    console.log("\n⚡ Actions Sequence:");
    console.log(`Actions bytes: ${actions}`);
    console.log(`Actions length: ${actions.length}`);

    for (let i = 0; i < actions.length; i += 2) {
      const actionByte = actions.slice(i, i + 2);
      const actionNum = Number.parseInt(actionByte, 16);
      console.log(`  Action ${i / 2}: 0x${actionByte} (${actionNum})`);
    }

    console.log("\n📦 Action Parameters:");
    console.log(`Number of params: ${params.length}`);

    for (let i = 0; i < params.length; i++) {
      console.log(`\nParam ${i} (length: ${params[i].length}):`);
      console.log(`  ${params[i].slice(0, 132)}...`);
    }
  } catch (error) {
    console.error("Failed to decode V4 input:", error);
  }

  console.log("\n✅ Decoding complete!");
}

main().catch(console.error);
