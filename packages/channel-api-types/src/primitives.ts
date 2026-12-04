import type { Address, Hex } from "viem";
import { z } from "zod";

const ADDRESS_REGEX = /^0x[a-fA-F0-9]{40}$/;
const HEX_REGEX = /^0x(?:[a-fA-F0-9]{2})*$/;
const HEX32_REGEX = /^0x[a-fA-F0-9]{64}$/;
const DECIMAL_STRING_REGEX = /^\d+$/;

export type HexAddress = Address;
export type Hex32 = Hex;

export const supportedPublicChannelApiChainIds = [8453, 84532] as const;

export const hexAddressSchema = z
  .string()
  .regex(ADDRESS_REGEX)
  .transform((value) => value as HexAddress);
export const hexSchema = z
  .string()
  .regex(HEX_REGEX)
  .transform((value) => value as Hex);
export const hex32Schema = z
  .string()
  .regex(HEX32_REGEX)
  .transform((value) => value as Hex32);
export const decimalStringSchema = z.string().regex(DECIMAL_STRING_REGEX);
export const chainIdSchema = z.number().int().positive();
export const timestampSchema = z.number().int().nonnegative();
export const isoDateTimeSchema = z.string().min(1);
export const requestIdSchema = z.string().min(1);
export const nonEmptyStringSchema = z.string().min(1);

/**
 * `uint16` wire version of the target-data envelope
 * (AUTONOMOUS-TARGET-DATA-SPEC.md §3.2). Defined here, not in targetData.ts,
 * because request.ts needs it for the wire input shape and targetData.ts
 * already imports request.ts — keeping it in primitives avoids a circular
 * module evaluation. The envelope bytes themselves are plain `hexSchema`;
 * the `targetDataSchema` name for that transport lives in targetData.ts.
 */
export const targetDataVersionSchema = z.number().int().min(0).max(65535);
