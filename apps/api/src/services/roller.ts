import { PublicKey } from "@solana/web3.js";
import { fetchOraclePrices } from "./oracle.js";
import {
  type OracleSymbol,
  type ResolutionProof,
  type TrackedMarket,
  getTrackedMarkets,
  recordResolution,
  recordTrackedMarket,
} from "./registry.js";
import { canSignAuthority, pmAmmClient } from "./solana.js";

function formatStrike(symbol: OracleSymbol, price: number): number {
  if (symbol === "BTC") return Math.round(price / 50) * 50;
  if (symbol === "ETH") return Math.round(price / 5) * 5;
  return Number(price.toFixed(2));
}

function formatDurationLabel(durationSecs: number): string {
  if (durationSecs < 3600) return `${Math.round(durationSecs / 60)}m`;
  if (durationSecs < 86400) return `${Math.round(durationSecs / 3600)}h`;
  return `${Math.round(durationSecs / 86400)}d`;
}

export async function createRollingMarket(input: {
  symbol: OracleSymbol;
  durationSecs: number;
  depositUsdc: number;
  autoRoll?: boolean;
}): Promise<TrackedMarket> {
  if (!canSignAuthority) {
    throw new Error(
      "No persistent builder wallet configured. Run `pnpm --filter @cadence/api seed` or set RESOLVER_SECRET_KEY.",
    );
  }

  const prices = await fetchOraclePrices();
  const feed = prices.find((p) => p.symbol === input.symbol);
  if (!feed) {
    throw new Error(`Pyth price feed unavailable for ${input.symbol}`);
  }

  const strikeUsd = formatStrike(input.symbol, feed.priceUsd);
  const label = formatDurationLabel(input.durationSecs);
  const name = `${input.symbol} >= $${strikeUsd} in ${label}?`;
  const now = Math.floor(Date.now() / 1000);

  const created = await pmAmmClient.send.createMarket({
    name,
    durationSecs: input.durationSecs,
    initialPriceBps: 5000,
    depositUsdc: input.depositUsdc,
  });

  const tracked: TrackedMarket = {
    marketPda: created.marketPda,
    marketId: created.marketId,
    name,
    symbol: input.symbol,
    strikeUsd,
    durationSecs: input.durationSecs,
    endTs: now + input.durationSecs,
    autoRoll: input.autoRoll ?? true,
    depositUsdc: input.depositUsdc,
    status: "active",
    createSignature: created.signature,
    createdAt: now,
  };

  recordTrackedMarket(tracked);
  return tracked;
}

export async function resolveDueMarkets(): Promise<{
  resolved: ResolutionProof[];
  rolled: TrackedMarket[];
}> {
  if (!canSignAuthority) {
    return { resolved: [], rolled: [] };
  }

  const now = Math.floor(Date.now() / 1000);
  const due = getTrackedMarkets().filter(
    (m) => m.status === "active" && now >= m.endTs,
  );
  if (due.length === 0) {
    return { resolved: [], rolled: [] };
  }

  const prices = await fetchOraclePrices();
  const resolved: ResolutionProof[] = [];
  const rolled: TrackedMarket[] = [];

  for (const item of due) {
    const feed = prices.find((p) => p.symbol === item.symbol);
    if (!feed) continue;

    const winner: "yes" | "no" =
      feed.priceUsd >= item.strikeUsd ? "yes" : "no";

    const signature = await pmAmmClient.send.resolveMarket(
      new PublicKey(item.marketPda),
      winner,
    );

    const proof: ResolutionProof = {
      marketPda: item.marketPda,
      name: item.name,
      symbol: item.symbol,
      strikeUsd: item.strikeUsd,
      settledPriceUsd: feed.priceUsd,
      confidenceUsd: feed.confidenceUsd,
      publishTime: feed.publishTime,
      winner,
      signature,
      resolvedAt: Math.floor(Date.now() / 1000),
    };

    recordResolution(proof);
    resolved.push(proof);

    if (item.autoRoll) {
      const next = await createRollingMarket({
        symbol: item.symbol,
        durationSecs: item.durationSecs,
        depositUsdc: item.depositUsdc,
        autoRoll: true,
      });
      rolled.push(next);
    }
  }

  return { resolved, rolled };
}

export async function createCrowdVault(input: {
  name: string;
  commitDurationSecs: number;
  marketDurationSecs: number;
  minTotalUsdc: number;
}) {
  if (!canSignAuthority) {
    throw new Error(
      "No persistent builder wallet configured. Run `pnpm --filter @cadence/api seed` or set RESOLVER_SECRET_KEY.",
    );
  }
  return pmAmmClient.send.createVault(input);
}
