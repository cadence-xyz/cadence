const SECONDS_PER_YEAR = 365 * 24 * 60 * 60;

export type StrikeDirection = "above" | "below";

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
