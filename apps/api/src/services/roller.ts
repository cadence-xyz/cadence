import { PublicKey } from "@solana/web3.js";
import { config } from "../config.js";
import { fetchOraclePrices } from "./oracle.js";
import {
  type StrikeDirection,
  type VolSource,
  estimateStrikePriceBps,
  fetchRealizedAnnualVol,
} from "./pricing.js";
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

function assertActiveMarketCapacity(addingCount: number) {
  const now = Math.floor(Date.now() / 1000);
  const activeCount = getTrackedMarkets().filter(
    (m) => m.status === "active" && m.endTs > now,
  ).length;
  if (activeCount + addingCount > config.MAX_ACTIVE_MARKETS) {
    throw new Error(
      `Active market cap exceeded: ${activeCount} active + ${addingCount} requested > MAX_ACTIVE_MARKETS (${config.MAX_ACTIVE_MARKETS})`,
    );
  }
}

export async function createRollingMarket(input: {
  symbol: OracleSymbol;
  direction?: StrikeDirection;
  offsetPct?: number;
  durationSecs: number;
  depositUsdc: number;
  annualVol?: number;
  epochId?: string;
  autoRoll?: boolean;
}): Promise<TrackedMarket> {
  if (!canSignAuthority) {
    throw new Error(
      "No persistent builder wallet configured. Run `pnpm --filter @cadence/api seed` or set RESOLVER_SECRET_KEY.",
    );
  }

  assertActiveMarketCapacity(1);

  const [prices, volInfo] = await Promise.all([
    fetchOraclePrices(),
    input.annualVol !== undefined
      ? Promise.resolve<{ annualVol: number; volSource: VolSource }>({
          annualVol: input.annualVol,
          volSource: "override",
        })
      : fetchRealizedAnnualVol(input.symbol),
  ]);

  const feed = prices.find((p) => p.symbol === input.symbol);
  if (!feed) {
    throw new Error(`Oracle price feed unavailable for ${input.symbol}`);
  }

  const offsetPct = input.offsetPct ?? 0;
  const direction: StrikeDirection =
    input.direction ?? (offsetPct < 0 ? "below" : "above");
  const rawStrike = feed.priceUsd * (1 + offsetPct / 100);
  const strikeUsd = formatStrike(input.symbol, rawStrike);
  const initialPriceBps = estimateStrikePriceBps({
    spotUsd: feed.priceUsd,
    strikeUsd,
    direction,
    durationSecs: input.durationSecs,
    annualVol: volInfo.annualVol,
  });

  const label = formatDurationLabel(input.durationSecs);
  const cmp = direction === "below" ? "<=" : ">=";
  const name = `${input.symbol} ${cmp} $${strikeUsd} in ${label}?`;
  const now = Math.floor(Date.now() / 1000);
  const epochId = input.epochId ?? `${input.symbol}-${label}-${now}`;

  const created = await pmAmmClient.send.createMarket({
    name,
    durationSecs: input.durationSecs,
    initialPriceBps,
    depositUsdc: input.depositUsdc,
  });

  const tracked: TrackedMarket = {
    marketPda: created.marketPda,
    marketId: created.marketId,
    epochId,
    name,
    symbol: input.symbol,
    direction,
    offsetPct,
    strikeUsd,
    initialPriceBps,
    annualVol: volInfo.annualVol,
    volSource: volInfo.volSource,
    durationSecs: input.durationSecs,
    endTs: now + input.durationSecs,
    autoRoll: input.autoRoll ?? false,
    depositUsdc: input.depositUsdc,
    status: "active",
    createSignature: created.signature,
    createdAt: now,
  };

  recordTrackedMarket(tracked);
  return tracked;
}

export async function createStrikeLadder(input: {
  symbol: OracleSymbol;
  durationSecs: number;
  depositUsdc: number;
  offsets?: number[];
  annualVol?: number;
  autoRoll?: boolean;
}): Promise<{ epochId: string; markets: TrackedMarket[] }> {
  const offsets = input.offsets ?? [-1, 0, 1];
  assertActiveMarketCapacity(offsets.length);

  const now = Math.floor(Date.now() / 1000);
  const label = formatDurationLabel(input.durationSecs);
  const epochId = `${input.symbol}-${label}-${now}`;
  const markets: TrackedMarket[] = [];

  for (const offsetPct of offsets) {
    const direction: StrikeDirection = offsetPct < 0 ? "below" : "above";
    const created = await createRollingMarket({
      symbol: input.symbol,
      direction,
      offsetPct,
      durationSecs: input.durationSecs,
      depositUsdc: input.depositUsdc,
      annualVol: input.annualVol,
      epochId,
      autoRoll: input.autoRoll ?? false,
    });
    markets.push(created);
  }

  return { epochId, markets };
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

    const conditionMet =
      item.direction === "below"
        ? feed.priceUsd <= item.strikeUsd
        : feed.priceUsd >= item.strikeUsd;
    const winner: "yes" | "no" = conditionMet ? "yes" : "no";
    const marketPda = new PublicKey(item.marketPda);

    const signature = await pmAmmClient.send.resolveMarket(marketPda, winner);

    // Reclaim any LP residuals back into the Rolling House Treasury
    try {
      await pmAmmClient.send.claimLpResiduals(marketPda);
    } catch {
      // Residuals may already be zero or claimed
    }

    const proof: ResolutionProof = {
      marketPda: item.marketPda,
      name: item.name,
      symbol: item.symbol,
      direction: item.direction,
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

    if (item.autoRoll && config.AUTO_ROLL_ENABLED) {
      const next = await createRollingMarket({
        symbol: item.symbol,
        direction: item.direction,
        offsetPct: item.offsetPct,
        durationSecs: item.durationSecs,
        depositUsdc: item.depositUsdc,
        autoRoll: true,
      });
      rolled.push(next);
    }
  }

  return { resolved, rolled };
}
