import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient, decodeName } from "@pm-amm/sdk";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "../config.js";
import { marketState } from "../lib/pm-amm-helpers.js";
import { getTrackedMarkets } from "./registry.js";

const CURRENT_MARKET_ACCOUNT_SIZE = 443;
const USDC_DECIMALS = 1_000_000;

export const connection = new Connection(config.SOLANA_RPC_URL, "confirmed");
export const programId = new PublicKey(config.PM_AMM_PROGRAM_ID);
export const usdcMint = new PublicKey(config.USDC_MINT);

function loadBuilderKeypair(): { keypair: Keypair; persistent: boolean } {
  if (config.RESOLVER_SECRET_KEY) {
    return {
      keypair: Keypair.fromSecretKey(bs58.decode(config.RESOLVER_SECRET_KEY)),
      persistent: true,
    };
  }
  const localWalletPath = resolve(process.cwd(), "devnet-wallet.json");
  if (existsSync(localWalletPath)) {
    const raw = JSON.parse(readFileSync(localWalletPath, "utf8")) as number[];
    return { keypair: Keypair.fromSecretKey(Uint8Array.from(raw)), persistent: true };
  }
  return { keypair: Keypair.generate(), persistent: false };
}

const builder = loadBuilderKeypair();
export const canSignAuthority = builder.persistent;
export const authorityPubkey = builder.keypair.publicKey.toBase58();

export const pmAmmClient = PmAmmClient.fromProvider(
  new AnchorProvider(connection, new Wallet(builder.keypair), {
    commitment: "confirmed",
  }),
  programId,
  usdcMint,
);

export async function listMarkets(onlyActive = true) {
  const accounts = await pmAmmClient.fetchAllMarkets(CURRENT_MARKET_ACCOUNT_SIZE);
  const trackedByPda = new Map(
    getTrackedMarkets().map((item) => [item.marketPda, item]),
  );
  const now = Math.floor(Date.now() / 1000);

  return accounts
    .map(({ publicKey, account }) => {
      const address = publicKey.toBase58();
      const state = marketState(account, now);
      const tracked = trackedByPda.get(address);
      return {
        address,
        name: decodeName(account.name),
        yesPrice: state.price,
        noPrice: 1 - state.price,
        lEff: state.lEff,
        resolved: state.resolved,
        winner: state.winner,
        winningSide: account.winningSide,
        endTs: Number(account.endTs.toString()),
        secondsLeft: state.secondsLeft,
        oracle: tracked
          ? {
              symbol: tracked.symbol,
              strikeUsd: tracked.strikeUsd,
              autoRoll: tracked.autoRoll,
              resolutionProof: tracked.resolutionProof ?? null,
            }
          : null,
      };
    })
    .filter((m) => (!onlyActive ? true : !m.resolved && m.secondsLeft > 0))
    .sort((a, b) => {
      // Prioritize Cadence oracle-tracked markets first, then soonest expiry
      const aTracked = a.oracle ? 0 : 1;
      const bTracked = b.oracle ? 0 : 1;
      if (aTracked !== bTracked) return aTracked - bTracked;
      return a.secondsLeft - b.secondsLeft;
    });
}

export async function listVaults() {
  const vaults = await pmAmmClient.fetchAllVaults();
  const now = Math.floor(Date.now() / 1000);

  return vaults
    .map(({ publicKey, account }) => {
      const yesUsdc = Number(account.yesTotal.toString()) / USDC_DECIMALS;
      const noUsdc = Number(account.noTotal.toString()) / USDC_DECIMALS;
      const totalUsdc = yesUsdc + noUsdc;
      const minTotalUsdc = Number(account.minTotal.toString()) / USDC_DECIMALS;
      const commitEndTs = Number(account.commitEndTs.toString());
      const marketEndTs = Number(account.marketEndTs.toString());
      return {
        address: publicKey.toBase58(),
        vaultId: Number(account.vaultId.toString()),
        name: decodeName(account.name),
        yesUsdc,
        noUsdc,
        totalUsdc,
        minTotalUsdc,
        progressPct: minTotalUsdc > 0 ? Math.min(100, (totalUsdc / minTotalUsdc) * 100) : 0,
        commitCount: account.commitCount,
        launched: account.launched,
        commitSecondsLeft: Math.max(0, commitEndTs - now),
        commitEndTs,
        marketEndTs,
        marketAddress: account.launched ? account.market.toBase58() : null,
      };
    })
    .sort((a, b) => b.commitEndTs - a.commitEndTs);
}
