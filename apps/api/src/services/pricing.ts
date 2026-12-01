const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

export type StrikeDirection = "above" | "below";
export type VolSource = "realized-24h" | "fallback" | "override";

export const DEFAULT_ANNUAL_VOL: Record<"SOL" | "BTC" | "ETH", number> = {
  SOL: 0.8,
  BTC: 0.6,
  ETH: 0.7,
};

/**
 * Standard normal CDF Phi(x) via Abramowitz & Stegun 7.1.26 (max error < 1.5e-7).
 */
export function normalCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * absX);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) *
      t +
      0.254829592) *
      t) *
      Math.exp(-absX * absX);
  return 0.5 * (1 + sign * y);
}

/**
 * Computes annualized realized volatility from equally spaced close prices
 * using sample standard deviation of log returns, clamped to [0.15, 2.5].
 */
export function computeRealizedAnnualVol(
  closes: number[],
  intervalSecs = 3600,
): number | null {
  if (closes.length < 3 || intervalSecs <= 0) return null;

  const logReturns: number[] = [];
  for (let i = 1; i < closes.length; i++) {
    const prev = closes[i - 1];
    const curr = closes[i];
    if (prev <= 0 || curr <= 0) return null;
    logReturns.push(Math.log(curr / prev));
  }

  const mean = logReturns.reduce((sum, r) => sum + r, 0) / logReturns.length;
  const variance =
    logReturns.reduce((sum, r) => sum + (r - mean) ** 2, 0) /
    (logReturns.length - 1);
  const periodsPerYear = SECONDS_PER_YEAR / intervalSecs;
  const annualVol = Math.sqrt(variance * periodsPerYear);

  if (!Number.isFinite(annualVol) || annualVol <= 0) return null;
  return Math.max(0.15, Math.min(2.5, Number(annualVol.toFixed(4))));
}

/**
 * Fetches 25 hourly candles from Binance to compute 24h realized annualized vol,
 * falling back cleanly to DEFAULT_ANNUAL_VOL if the request fails.
 */
export async function fetchRealizedAnnualVol(
  symbol: "SOL" | "BTC" | "ETH",
): Promise<{ annualVol: number; volSource: VolSource }> {
  try {
    const res = await fetch(
      `https://api.binance.com/api/v3/klines?symbol=${symbol}USDT&interval=1h&limit=25`,
    );
    if (!res.ok) throw new Error(`Binance klines returned ${res.status}`);
    const rows = (await res.json()) as Array<Array<string | number>>;
    const closes = rows.map((row) => Number(row[4])).filter(Number.isFinite);
    const computed = computeRealizedAnnualVol(closes, 3600);
    if (computed !== null) {
      return { annualVol: computed, volSource: "realized-24h" };
    }
  } catch {
    // Fall back to default vol if klines endpoint is unavailable
  }

  return { annualVol: DEFAULT_ANNUAL_VOL[symbol], volSource: "fallback" };
}

/**
 * Estimates fair YES seed probability in basis points [100, 9900] for a binary
 * expiry strike under zero-drift lognormal dynamics:
 *   P(S_T >= K) = Phi(ln(S_0 / K) / (sigma * sqrt(T)))
 */
export function estimateStrikePriceBps(params: {
  spotUsd: number;
  strikeUsd: number;
  direction: StrikeDirection;
  durationSecs: number;
  annualVol: number;
}): number {
  const { spotUsd, strikeUsd, direction, durationSecs, annualVol } = params;
  if (spotUsd <= 0 || strikeUsd <= 0 || durationSecs <= 0 || annualVol <= 0) {
    return 5000;
  }

  const timeYears = durationSecs / SECONDS_PER_YEAR;
  const sigmaT = annualVol * Math.sqrt(timeYears);
  if (sigmaT <= 1e-9) {
    return 5000;
  }

  const z = Math.log(spotUsd / strikeUsd) / sigmaT;
  const probAbove = normalCdf(z);
  const prob = direction === "above" ? probAbove : 1 - probAbove;
  const bps = Math.round(prob * 10_000);

  return Math.max(100, Math.min(9900, bps));
}

export interface LpDecayMetrics {
  timeRemainingRatio: number;
  liquidityDecayFactor: number;
  expectedPoolValueFraction: number;
}

/**
 * Dynamic pm-AMM LP decay schedule:
 * - Liquidity scales by sqrt(1 - t/T)
 * - Expected pool value net of withdrawals decays linearly as (1 - t/T)
 */
export function computeLpDecay(
  startTs: number,
  endTs: number,
  nowTs = Math.floor(Date.now() / 1000),
): LpDecayMetrics {
  const total = Math.max(1, endTs - startTs);
  const remaining = Math.max(0, endTs - nowTs);
  const timeRemainingRatio = Math.min(1, remaining / total);
  return {
    timeRemainingRatio,
    liquidityDecayFactor: Math.sqrt(timeRemainingRatio),
    expectedPoolValueFraction: timeRemainingRatio,
  };
}
