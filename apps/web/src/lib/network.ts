import { PublicKey } from "@solana/web3.js";

export type SolanaNetwork = "devnet" | "mainnet-beta";

export const SOLANA_NETWORK: SolanaNetwork =
  import.meta.env.VITE_SOLANA_NETWORK === "mainnet-beta"
    ? "mainnet-beta"
    : "devnet";

export const IS_MAINNET = SOLANA_NETWORK === "mainnet-beta";

export const API_URL =
  import.meta.env.VITE_API_URL || "http://localhost:4001";

export const RPC_URL =
  import.meta.env.VITE_SOLANA_RPC_URL ||
  (IS_MAINNET
    ? "https://api.mainnet-beta.solana.com"
    : "https://api.devnet.solana.com");

export const PROGRAM_ID = new PublicKey(
  "GV1FMGHRYBjQLaghE5fnGuYCuCcpdt3GD5xEX3TwN16y",
);

export const USDC_MINT = new PublicKey(
  IS_MAINNET
    ? "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v"
    : "3WQ8hCqTNwjrh8WzE2XyoZoUrd1miPcwWfMkmFPUMEWZ",
);

export const USDC_SYMBOL = IS_MAINNET ? "USDC" : "mUSDC";

export function solscanTxUrl(signature: string): string {
  return IS_MAINNET
    ? `https://solscan.io/tx/${signature}`
    : `https://solscan.io/tx/${signature}?cluster=devnet`;
}

export function solscanAccountUrl(address: string): string {
  return IS_MAINNET
    ? `https://solscan.io/account/${address}`
    : `https://solscan.io/account/${address}?cluster=devnet`;
}
