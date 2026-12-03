import { useEffect, useMemo, useState } from "react";
import type { MarketAccount, PmAmmClient } from "@pm-amm/sdk";
import { PublicKey } from "@solana/web3.js";
import { USDC_SYMBOL } from "../lib/network";
import { quoteSwap } from "../lib/pm-amm-helpers";
import { BuilderPayoffChart } from "./ChronographVisuals";

export interface LadderMarket {
  address: string;
  name: string;
  yesPrice: number;
  noPrice: number;
  lEff: number;
  resolved: boolean;
  winner: "yes" | "no" | null;
  endTs: number;
  secondsLeft: number;
  lpDecay?: {
    timeRemainingRatio: number;
    liquidityDecayFactor: number;
    expectedPoolValueFraction: number;
  };
  oracle: {
    epochId?: string;
    symbol: string;
    direction?: "above" | "below";
    offsetPct?: number;
    strikeUsd: number;
    initialPriceBps?: number;
    annualVol?: number;
    volSource?: string;
  } | null;
}

interface HedgeCalculatorProps {
  spotSol: number | null;
  markets: LadderMarket[];
  client: PmAmmClient;
  canSign: boolean;
  busyAddress: string | null;
  onSelectMatch: (address: string | null) => void;
  onExecuteHedge: (
    marketAddress: string,
    side: "usdcToYes" | "usdcToNo",
    amountUsdc: number,
  ) => Promise<void>;
}

const LEVERAGES = [2, 5, 10, 20];
const BUDGETS = [5, 10, 25];

export function HedgeCalculator({
  spotSol,
  markets,
  client,
  canSign,
  busyAddress,
  onSelectMatch,
  onExecuteHedge,
}: HedgeCalculatorProps) {
  const [perpSide, setPerpSide] = useState<"long" | "short">("long");
  const [entryPrice, setEntryPrice] = useState<string>("");
  const [leverage, setLeverage] = useState<number>(10);
  const [budgetUsdc, setBudgetUsdc] = useState<number>(10);
  const [showExpanded, setShowExpanded] = useState<boolean>(false);
  const [onChainMarket, setOnChainMarket] = useState<MarketAccount | null>(null);

  useEffect(() => {
    if (spotSol && entryPrice === "") {
      setEntryPrice(spotSol.toFixed(2));
    }
  }, [spotSol, entryPrice]);

  const entryNum = Number(entryPrice) || spotSol || 72.5;
  const targetDirection = perpSide === "long" ? "below" : "above";

  // Estimated perp liquidation level (~90% margin exhaustion)
  const dangerPrice = useMemo(() => {
    if (entryNum <= 0) return 0;
    const move = 0.9 / leverage;
    return perpSide === "long" ? entryNum * (1 - move) : entryNum * (1 + move);
  }, [entryNum, leverage, perpSide]);

  // Match the closest active Cadence strike in the protective direction
  const matchedMarket = useMemo(() => {
    const active = markets.filter((m) => !m.resolved && m.secondsLeft > 0);
    const cadenceOnly = active.filter((m) => m.oracle !== null);
    const base = cadenceOnly.length > 0 ? cadenceOnly : active;
    if (base.length === 0) return null;

    const directional = base.filter(
      (m) => m.oracle?.direction === targetDirection,
    );
    const pool = directional.length > 0 ? directional : base;

    if (dangerPrice <= 0) return pool[0];
    return pool.reduce((best, curr) => {
      const bestDist = Math.abs(
        (best.oracle?.strikeUsd ?? entryNum) - dangerPrice,
      );
      const currDist = Math.abs(
        (curr.oracle?.strikeUsd ?? entryNum) - dangerPrice,
      );
      return currDist < bestDist ? curr : best;
    }, pool[0]);
  }, [markets, targetDirection, dangerPrice, entryNum]);

  useEffect(() => {
    onSelectMatch(matchedMarket?.address ?? null);
  }, [matchedMarket?.address, onSelectMatch]);

  useEffect(() => {
    let cancelled = false;
    if (!matchedMarket) {
      setOnChainMarket(null);
      return;
    }
    client
      .fetchMarket(new PublicKey(matchedMarket.address))
      .then((acc) => {
        if (!cancelled) setOnChainMarket(acc);
      })
      .catch(() => {
        if (!cancelled) setOnChainMarket(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, matchedMarket]);

  const quotePreview = useMemo(() => {
    if (!matchedMarket || budgetUsdc <= 0) return null;
    if (onChainMarket) {
      try {
        const rawIn = Math.round(budgetUsdc * 1_000_000);
        const q = quoteSwap(onChainMarket, "usdcToYes", rawIn);
        const sharesOut = q.out / 1_000_000;
        const multiplier = budgetUsdc > 0 ? sharesOut / budgetUsdc : 0;
        return {
          payoutUsdc: sharesOut,
          multiplier,
          feeUsdc: q.fee / 1_000_000,
        };
      } catch {
        // Market may have just expired; fall back to spot price approximation
      }
    }
    const approxPayout =
      matchedMarket.yesPrice > 0
        ? (budgetUsdc * 0.98) / matchedMarket.yesPrice
        : 0;
    return {
      payoutUsdc: approxPayout,
      multiplier: budgetUsdc > 0 ? approxPayout / budgetUsdc : 0,
      feeUsdc: budgetUsdc * 0.02,
    };
  }, [matchedMarket, onChainMarket, budgetUsdc]);

  // Reference $100 perp margin breakeven with upfront hedge premium
  const breakevenPrice = useMemo(() => {
    const moveNeeded = budgetUsdc / (100 * leverage);
    return perpSide === "long"
      ? entryNum * (1 + moveNeeded)
      : entryNum * (1 - moveNeeded);
  }, [entryNum, budgetUsdc, leverage, perpSide]);

  const effectiveStrike =
    matchedMarket?.oracle?.strikeUsd ??
    (perpSide === "long" ? entryNum * 0.98 : entryNum * 1.02);
  const effectivePayout = quotePreview?.payoutUsdc ?? budgetUsdc * 6.5;

  return (
    <section className="calc-section">
      <div className="section-label">Expiry hedge calculator</div>
      <div className="calc-card">
        <div className="calc-grid">
          <div className="calc-controls">
            <div className="control-row">
              <span className="muted-label">Perp position</span>
              <div className="segmented">
                <button
                  type="button"
                  className={perpSide === "long" ? "seg long active" : "seg"}
                  onClick={() => setPerpSide("long")}
                >
                  Long SOL
                </button>
                <button
                  type="button"
                  className={perpSide === "short" ? "seg short active" : "seg"}
                  onClick={() => setPerpSide("short")}
                >
                  Short SOL
                </button>
              </div>
            </div>

            <div className="control-row">
              <label className="muted-label" htmlFor="entry-price">
                Entry price (USD)
              </label>
              <input
                id="entry-price"
                className="mono-input"
                type="number"
                step="0.01"
                value={entryPrice}
                onChange={(e) => setEntryPrice(e.target.value)}
                placeholder="70.50"
              />
            </div>

            <div className="control-row">
              <span className="muted-label">Leverage</span>
              <div className="pill-row mono">
                {LEVERAGES.map((lev) => (
                  <button
                    key={lev}
                    type="button"
                    className={
                      leverage === lev ? "mini-btn active" : "mini-btn"
                    }
                    onClick={() => setLeverage(lev)}
                  >
                    {lev}x
                  </button>
                ))}
              </div>
            </div>

            <div className="control-row">
              <span className="muted-label">Hedge budget ({USDC_SYMBOL})</span>
              <div className="pill-row mono">
                {BUDGETS.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    className={
                      budgetUsdc === amt ? "mini-btn active" : "mini-btn"
                    }
                    onClick={() => setBudgetUsdc(amt)}
                  >
                    ${amt}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="calc-summary">
            <div className="summary-line">
              <span className="muted-label">Est. liquidation level</span>
              <span className="mono signal-red">
                {dangerPrice > 0 ? `$${dangerPrice.toFixed(2)}` : "--"}
              </span>
            </div>
            <div className="summary-line">
              <span className="muted-label">Matched strike</span>
              <span className="strong-text mono">
                {matchedMarket ? matchedMarket.name : "No active strike"}
              </span>
            </div>
            <div className="summary-line">
              <span className="muted-label">Est. payout if ITM</span>
              <span className="mono signal-green">
                {quotePreview
                  ? `$${quotePreview.payoutUsdc.toFixed(2)} (${quotePreview.multiplier.toFixed(1)}x)`
                  : "--"}
              </span>
            </div>
            <div className="summary-line">
              <span className="muted-label">pm-AMM fee (2%)</span>
              <span className="mono">
                {quotePreview ? `$${quotePreview.feeUsdc.toFixed(2)}` : "--"}
              </span>
            </div>

            <p className="fine-note">
              Settles strictly on price at expiry (not touch). You can exit
              early into the pm-AMM pool at any time.
            </p>

            <div className="calc-cta-row">
              <button
                type="button"
                className="primary-cta"
                disabled={
                  !canSign ||
                  !matchedMarket ||
                  busyAddress === matchedMarket.address
                }
                onClick={() => {
                  if (matchedMarket) {
                    onExecuteHedge(
                      matchedMarket.address,
                      "usdcToYes",
                      budgetUsdc,
                    );
                  }
                }}
              >
                {!canSign
                  ? "Connect wallet to hedge"
                  : matchedMarket
                    ? `Buy ${perpSide === "long" ? "Floor" : "Ceiling"} ($${budgetUsdc} ${USDC_SYMBOL})`
                    : "No live strike available"}
              </button>

              <button
                type="button"
                className="expand-toggle"
                onClick={() => setShowExpanded((v) => !v)}
              >
                {showExpanded ? "Hide payoff curve ↑" : "Expand payoff & risk ↓"}
              </button>
            </div>
          </div>
        </div>

        {showExpanded && (
          <div className="calc-expanded">
            <div className="expanded-metrics">
              <div className="readout-pill">
                <span className="pill-label">Upside breakeven ($100 perp)</span>
                <strong className="mono signal-periwinkle">
                  ${breakevenPrice.toFixed(2)}
                </strong>
              </div>
              <div className="readout-pill">
                <span className="pill-label">Upfront premium</span>
                <strong className="mono">
                  ${budgetUsdc.toFixed(2)} {USDC_SYMBOL}
                </strong>
              </div>
              <div className="readout-pill">
                <span className="pill-label">Max hedge loss</span>
                <strong className="mono">
                  ${budgetUsdc.toFixed(2)} {USDC_SYMBOL}
                </strong>
              </div>
              <div className="readout-pill">
                <span className="pill-label">Est. liquidation mark</span>
                <strong className="mono signal-vermilion">
                  ${dangerPrice.toFixed(2)}
                </strong>
              </div>
            </div>

            <BuilderPayoffChart
              perpSide={perpSide}
              entryPrice={entryNum}
              leverage={leverage}
              budgetUsdc={budgetUsdc}
              strikeUsd={effectiveStrike}
              payoutUsdc={effectivePayout}
              liqPrice={dangerPrice}
              breakevenPrice={breakevenPrice}
            />
          </div>
        )}
      </div>
    </section>
  );
}
