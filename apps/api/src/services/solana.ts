import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AnchorProvider, Wallet } from "@anchor-lang/core";
import { PmAmmClient, decodeName } from "@pm-amm/sdk";
import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { config } from "../config.js";
import { marketState } from "../lib/pm-amm-helpers.js";
import { computeLpDecay } from "./pricing.js";
import { getTrackedMarkets } from "./registry.js";

const CURRENT_MARKET_ACCOUNT_SIZE = 443;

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
      const startTs = Number(account.startTs.toString());
      const endTs = Number(account.endTs.toString());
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
        startTs,
        endTs,
        secondsLeft: state.secondsLeft,
        lpDecay: computeLpDecay(startTs, endTs, now),
        oracle: tracked
          ? {
              epochId: tracked.epochId,
              symbol: tracked.symbol,
              direction: tracked.direction,
              offsetPct: tracked.offsetPct,
              strikeUsd: tracked.strikeUsd,
              initialPriceBps: tracked.initialPriceBps,
              annualVol: tracked.annualVol,
              volSource: tracked.volSource ?? "fallback",
              autoRoll: tracked.autoRoll,
              resolutionProof: tracked.resolutionProof ?? null,
            }
          : null,
      };
    })
    .filter((m) => (!onlyActive ? true : !m.resolved && m.secondsLeft > 0))
    .sort((a, b) => {
      const aTracked = a.oracle ? 0 : 1;
      const bTracked = b.oracle ? 0 : 1;
      if (aTracked !== bTracked) return aTracked - bTracked;
      return a.secondsLeft - b.secondsLeft;
    });
}

export function getTreasurySummary() {
  const tracked = getTrackedMarkets();
  const now = Math.floor(Date.now() / 1000);
  const active = tracked.filter((m) => m.status === "active" && m.endTs > now);
  const resolved = tracked.filter((m) => m.status === "resolved");
  const totalSeededUsdc = tracked.reduce((sum, m) => sum + m.depositUsdc, 0);
  const activeSeededUsdc = active.reduce((sum, m) => sum + m.depositUsdc, 0);

  const avgLiquidityDecayFactor =
    active.length > 0
      ? active.reduce(
          (sum, m) =>
            sum + computeLpDecay(m.createdAt, m.endTs, now).liquidityDecayFactor,
          0,
        ) / active.length
      : 0;

  return {
    authorityPubkey,
    canSignAuthority,
    network: config.SOLANA_NETWORK,
    activeMarkets: active.length,
    resolvedMarkets: resolved.length,
    totalSeededUsdc,
    activeSeededUsdc,
    avgLiquidityDecayFactor,
  };
}
