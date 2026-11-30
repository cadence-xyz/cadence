import "dotenv/config";
import { z } from "zod";

export const DEVNET_USDC_MINT = "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ";
export const MAINNET_USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const boolFromEnv = z
  .union([z.boolean(), z.string()])
  .optional()
  .transform((v) => v === true || v === "true" || v === "1");

const rawEnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4001),
  SOLANA_NETWORK: z.enum(["devnet", "mainnet-beta"]).default("devnet"),
  SOLANA_RPC_URL: z.string().url().optional(),
  PM_AMM_PROGRAM_ID: z
    .string()
    .default("GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y"),
  USDC_MINT: z.string().optional(),
  RESOLVER_SECRET_KEY: z.string().optional(),
  ADMIN_API_KEY: z.string().optional(),
  AUTO_ROLL_ENABLED: boolFromEnv,
  MAX_ACTIVE_MARKETS: z.coerce.number().int().min(1).max(24).default(6),
});

const parsed = rawEnvSchema.parse(process.env);

const defaultRpc =
  parsed.SOLANA_NETWORK === "mainnet-beta"
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com";

const defaultUsdcMint =
  parsed.SOLANA_NETWORK === "mainnet-beta"
    ? MAINNET_USDC_MINT
    : DEVNET_USDC_MINT;

export const config = {
  ...parsed,
  SOLANA_RPC_URL: parsed.SOLANA_RPC_URL || defaultRpc,
  USDC_MINT: parsed.USDC_MINT || defaultUsdcMint,
  ADMIN_API_KEY: parsed.ADMIN_API_KEY?.trim() || undefined,
};
