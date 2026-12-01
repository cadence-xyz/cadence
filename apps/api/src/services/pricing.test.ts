import { describe, expect, it } from "vitest";
import {
  computeLpDecay,
  computeRealizedAnnualVol,
  estimateStrikePriceBps,
  normalCdf,
} from "./pricing.js";

describe("pricing", () => {
  it("normalCdf returns 0.5 at zero and is symmetric", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(normalCdf(1) + normalCdf(-1)).toBeCloseTo(1, 6);
    expect(normalCdf(1.96)).toBeCloseTo(0.975, 3);
  });

  it("prices ATM strikes at 5000 bps", () => {
    const bps = estimateStrikePriceBps({
      spotUsd: 150,
      strikeUsd: 150,
      direction: "above",
      durationSecs: 3600,
      annualVol: 0.8,
    });
    expect(bps).toBe(5000);
  });

  it("prices OTM downside and upside strikes strictly below 50%", () => {
    const downside = estimateStrikePriceBps({
      spotUsd: 150,
      strikeUsd: 145.5, // -3%
      direction: "below",
      durationSecs: 3600,
      annualVol: 0.8,
    });
    const upside = estimateStrikePriceBps({
      spotUsd: 150,
      strikeUsd: 154.5, // +3%
      direction: "above",
      durationSecs: 3600,
      annualVol: 0.8,
    });

    expect(downside).toBeGreaterThanOrEqual(100);
    expect(downside).toBeLessThan(1500);
    expect(upside).toBeGreaterThanOrEqual(100);
    expect(upside).toBeLessThan(1500);
  });

  it("prices 1h +/-1% SOL OTM strikes in the active 10%-15% YES band", () => {
    const downside = estimateStrikePriceBps({
      spotUsd: 100,
      strikeUsd: 99, // -1%
      direction: "below",
      durationSecs: 3600,
      annualVol: 0.8,
    });
    const upside = estimateStrikePriceBps({
      spotUsd: 100,
      strikeUsd: 101, // +1%
      direction: "above",
      durationSecs: 3600,
      annualVol: 0.8,
    });

    expect(downside).toBeGreaterThan(1000);
    expect(downside).toBeLessThan(1500);
    expect(upside).toBeGreaterThan(1000);
    expect(upside).toBeLessThan(1500);
  });

  it("clamps extreme strikes to pm-AMM [100, 9900] bps bounds", () => {
    const farOtm = estimateStrikePriceBps({
      spotUsd: 150,
      strikeUsd: 50,
      direction: "below",
      durationSecs: 300,
      annualVol: 0.5,
    });
    const deepItm = estimateStrikePriceBps({
      spotUsd: 150,
      strikeUsd: 50,
      direction: "above",
      durationSecs: 300,
      annualVol: 0.5,
    });
    expect(farOtm).toBe(100);
    expect(deepItm).toBe(9900);
  });

  it("computes dynamic pm-AMM LP decay as sqrt(1 - t/T)", () => {
    const mid = computeLpDecay(1000, 2000, 1750);
    expect(mid.timeRemainingRatio).toBeCloseTo(0.25, 6);
    expect(mid.liquidityDecayFactor).toBeCloseTo(0.5, 6);
    expect(mid.expectedPoolValueFraction).toBeCloseTo(0.25, 6);
  });

  it("computes annualized realized volatility from hourly closes", () => {
    const closes = [100, 100.8, 100.1, 101.0, 100.2, 101.3, 100.5, 101.4];
    const vol = computeRealizedAnnualVol(closes, 3600);
    expect(vol).not.toBeNull();
    expect(vol!).toBeGreaterThan(0.5);
    expect(vol!).toBeLessThan(2.0);
  });

  it("returns null realized vol when given too few or invalid closes", () => {
    expect(computeRealizedAnnualVol([100, 101], 3600)).toBeNull();
    expect(computeRealizedAnnualVol([100, 0, 101], 3600)).toBeNull();
  });
});
